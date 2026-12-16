import { spawn } from "node:child_process";
import { Readable, Writable } from "node:stream";
import type {
  ClientApp, ClientContext, InitializeResponse, NewSessionRequest, NewSessionResponse,
  PromptRequest, PromptResponse, UsageUpdate,
} from "@agentclientprotocol/sdk";
import { z } from "zod";
import { terminateProcessTree } from "../check-validation/exec";
import { preflightFail, preflightOk } from "../core/preflight";
import { decidePermission, permissionPolicies } from "./acp-permissions";
import { buildDriverPrompt, cleanSummary, tail } from "./cli";
import { unknownOptionWarnings } from "./options";
import type { AgentDriver, AgentInvocation, AgentRunResult } from "./types";

const schema = z.object({
  command: z.string().trim().min(1),
  args: z.array(z.string()).default([]),
  env: z.record(z.string(), z.string()).optional(),
  permissions: z.enum(permissionPolicies).default("deny"),
  resume: z.boolean().default(false),
});
type Options = z.infer<typeof schema>;

async function loadSdk() {
  try {
    return await import("@agentclientprotocol/sdk");
  } catch (error) {
    throw new Error(`Install @agentclientprotocol/sdk to use ACP: ${error}`);
  }
}

// A fresh process per invocation avoids retaining sessions or credentials between runs.
async function withAgent<T>(
  opts: Options, workdir: string, signal: AbortSignal | undefined,
  configure: (app: ClientApp) => void,
  run: (agent: ClientContext, info: InitializeResponse) => Promise<T>,
): Promise<T> {
  const sdk = await loadSdk();
  signal?.throwIfAborted();
  const app = new sdk.ClientApp();
  configure(app);
  const child = spawn(opts.command, opts.args, {
    cwd: workdir, env: { ...process.env, ...opts.env }, detached: process.platform !== "win32", stdio: "pipe",
  });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", text => { stderr = tail(stderr + text); });
  const exited = new Promise<void>(resolve => child.once("close", () => resolve()));
  // The workshop also compiles this file with DOM types, whose Web Stream
  // declarations differ from Node's on async iteration. stdout emits Buffers.
  const input = Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>;
  const stream = sdk.ndJsonStream(Writable.toWeb(child.stdin), input);
  const connection = app.connect(stream);
  child.on("error", error => connection.close(error));
  const timeout = setTimeout(() => connection.close(new Error("ACP initialize timed out")), 15000);
  let grace: NodeJS.Timeout | undefined;
  const abort = () => {
    // Allow session/cancel to finish, but never depend on a cooperative peer.
    grace = setTimeout(() => connection.close(new Error("ACP aborted")), 500);
  };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    const agent = connection.agent;
    const info = await agent.request("initialize", {
      protocolVersion: sdk.PROTOCOL_VERSION, clientCapabilities: {},
    });
    clearTimeout(timeout);
    signal?.throwIfAborted();
    if (info.protocolVersion !== sdk.PROTOCOL_VERSION) throw new Error(`Unsupported ACP version ${info.protocolVersion}`);
    return await run(agent, info);
  } catch (error) {
    throw new Error(`ACP (${opts.command}): ${error instanceof Error ? error.message : error}${stderr ? "\n" + stderr : ""}`);
  } finally {
    signal?.removeEventListener("abort", abort);
    clearTimeout(timeout);
    clearTimeout(grace);
    connection.close();
    child.stdin.end();
    // Give the agent a short chance to flush its session on EOF. Kill any
    // remaining process group before loopgen evaluates the workspace.
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<void>(resolve => { timer = setTimeout(resolve, 200); });
    await Promise.race([exited, deadline]);
    clearTimeout(timer);
    await terminateProcessTree(child);
    child.stdout.destroy();
    child.stderr.destroy();
    child.stdin.destroy();
    await exited;
  }
}

async function prompt(inv: AgentInvocation, opts: Options): Promise<AgentRunResult> {
  let active: string | undefined;
  let message = "";
  let usageUpdate: UsageUpdate | undefined;
  function configure(app: ClientApp) {
    app.onRequest("session/request_permission", ({ params }) => {
      if (!active || inv.signal?.aborted || params.sessionId !== active) return { outcome: { outcome: "cancelled" } };
      const decision = decidePermission(params, opts.permissions, inv.workdir);
      const outcome = decision.outcome;
      const selected = outcome.outcome === "selected" && params.options.find(o => o.optionId === outcome.optionId);
      if (!selected || selected.kind !== "allow_once") {
        inv.log.warn(`ACP denied ${params.toolCall.kind ?? "unknown"} request under ${opts.permissions} policy`);
      }
      return decision;
    });
    app.onNotification("session/update", ({ params }) => {
      // session/load replays history. Only observe the current prompt.
      if (params.sessionId !== active) return;
      const update = params.update;
      switch (update.sessionUpdate) {
        case "agent_message_chunk":
          if (update.content.type === "text") {
            if (message.length < 4096) message += update.content.text.slice(0, 4096 - message.length);
            inv.emit?.({ kind: "model-message", text: update.content.text, turn: 1 });
          }
          break;
        case "tool_call":
          inv.emit?.({ kind: "tool-call", name: update.title, id: update.toolCallId, turn: 1 });
          // An agent may send a completed call in one notification.
        case "tool_call_update":
          if (update.status === "completed" || update.status === "failed") {
            inv.emit?.({ kind: "tool-result", id: update.toolCallId, ok: update.status === "completed", turn: 1 });
          }
          break;
        case "usage_update":
          usageUpdate = update;
          break;
      }
    });
  }

  return withAgent<AgentRunResult>(opts, inv.workdir, inv.signal, configure, async (agent, info) => {
    const workspace = { cwd: inv.workdir, mcpServers: [] };
    const setup = { cancellationSignal: AbortSignal.timeout(30000), stopWaitingOnCancel: true };
    const previous = opts.resume && inv.resumeSessionId;
    if (previous) {
      if (!info.agentCapabilities?.loadSession) throw new Error("Agent does not support session/load");
      await agent.request("session/load", { ...workspace, sessionId: previous }, setup);
      active = previous;
    } else {
      active = (await agent.request<NewSessionResponse, NewSessionRequest>("session/new", workspace, setup)).sessionId;
    }
    inv.signal?.throwIfAborted();
    if (!active) throw new Error("ACP agent returned no session ID");
    const sessionId = active;
    const cancel = () => { void agent.notify("session/cancel", { sessionId }).catch(() => {}); };
    inv.signal?.addEventListener("abort", cancel, { once: true });
    inv.emit?.({ kind: "turn-start", turn: 1 });
    try {
      const { stopReason } = await agent.request<PromptResponse, PromptRequest>("session/prompt", {
        sessionId, prompt: [{ type: "text", text: buildDriverPrompt(inv) }],
      });
      // Context size is not input usage. Cumulative cost is only attributable on a new session.
      const cost = usageUpdate?.cost;
      const usage = !previous && cost?.currency === "USD" ? { turns: 1, costUsd: cost.amount } : { turns: 1 };
      inv.emit?.({ kind: "usage", usage });
      const details = { sessionId, summary: cleanSummary(message), usage, raw: { stopReason, usageUpdate } };
      switch (stopReason) {
        case "end_turn": return { ...details, ok: true, stopReason: "completed" };
        case "max_turn_requests":
        case "max_tokens": return { ...details, ok: true, stopReason: "max_turns" };
        case "cancelled": return { ...details, ok: false, stopReason: "aborted", error: "aborted" };
        case "refusal": return { ...details, ok: false, stopReason: "error", error: "ACP agent refused the request" };
        default: throw new Error(`Unknown ACP stop reason: ${stopReason}`);
      }
    } finally {
      inv.signal?.removeEventListener("abort", cancel);
      inv.emit?.({ kind: "turn-end", turn: 1 });
    }
  });
}

export const acpDriver: AgentDriver = {
  name: "acp",
  description: "Run an Agent Client Protocol v1 agent over stdio.",
  async preflight({ workdir, options }) {
    try {
      const opts = schema.parse(options);
      return await withAgent(opts, workdir, undefined, () => {}, async (_, info) => {
        if (opts.resume && !info.agentCapabilities?.loadSession) {
          return preflightFail(["ACP agent does not support session/load. Disable resume."]);
        }
        const warnings = unknownOptionWarnings("acp", options, Object.keys(schema.shape));
        if (opts.permissions === "allow-all") warnings.push("ACP will approve all requested one-time permissions.");
        return preflightOk([`ACP v1: ${info.agentInfo?.name ?? opts.command}`, `permissions: ${opts.permissions}`], warnings);
      });
    } catch (error) {
      return preflightFail([String(error)]);
    }
  },
  async run(inv) {
    const aborted = { ok: false, stopReason: "aborted", error: "aborted" } as const;
    if (inv.signal?.aborted) return aborted;
    try {
      const result = await prompt(inv, schema.parse(inv.options));
      return inv.signal?.aborted ? aborted : result;
    } catch (error) {
      if (inv.signal?.aborted) return aborted;
      const message = String(error);
      inv.emit?.({ kind: "error", message });
      return { ok: false, stopReason: "error", error: message };
    }
  },
};
