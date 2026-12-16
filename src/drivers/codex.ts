import path from "node:path";
import { z } from "zod";
import { preflightFail, preflightOk } from "../core/preflight";
import {
  asString, buildDriverPrompt, cleanSummary, isObject, lastMeaningfulLine,
  numberOr, parseJsonl, probeVersion, spawnCollect, tail,
} from "./cli";
import { unknownOptionWarnings } from "./options";
import type { AgentDriver, AgentInvocation, AgentRunResult, AgentUsage } from "./types";

const optionsSchema = z.object({
  model: z.string().trim().min(1).optional(),
  reasoningEffort: z.enum(["none", "minimal", "low", "medium", "high", "xhigh"]).optional(),
  resume: z.boolean().default(false),
  env: z.record(z.string(), z.string()).optional(),
});

function binary() {
  const command = process.env.CODEX_BIN || "codex";
  return { command, argsPrefix: [], resolved: command };
}

export const codexDriver: AgentDriver = {
  name: "codex",
  description: "Invoke OpenAI Codex CLI in headless mode (codex exec --json).",

  async preflight({ options }) {
    const parsed = optionsSchema.safeParse(options);
    if (!parsed.success) {
      return preflightFail(parsed.error.issues.map(i => `codex options.${i.path.join(".")}: ${i.message}`));
    }
    const bin = binary();
    const probe = await probeVersion(bin, ["--version"], { timeoutMs: 8000 });
    if (!probe.ok) {
      return preflightFail([`Cannot run ${bin.command} --version: ${probe.error}. Install with npm install -g @openai/codex and run codex login.`]);
    }
    return preflightOk(
      [`binary: ${bin.command}`, `model: ${parsed.data.model ?? "(CLI default)"}`],
      unknownOptionWarnings("codex", options, Object.keys(optionsSchema.shape)),
    );
  },

  async run(inv): Promise<AgentRunResult> {
    if (inv.signal?.aborted) return { ok: false, stopReason: "aborted", error: "aborted" };
    const opts = optionsSchema.parse(inv.options);
    // Set workspace and sandbox before the resume subcommand to override saved defaults.
    const args = ["exec", "--json", "--sandbox", "workspace-write", "-C", inv.workdir, "--skip-git-repo-check"];
    if (opts.model) args.push("--model", opts.model);
    if (opts.reasoningEffort) args.push("-c", `model_reasoning_effort="${opts.reasoningEffort}"`);
    if (opts.resume && inv.resumeSessionId) args.push("resume", "--", inv.resumeSessionId);
    args.push("-");
    const res = await spawnCollect(binary(), args, {
      cwd: inv.workdir,
      env: { ...process.env, ...opts.env },
      stdin: buildDriverPrompt(inv),
      signal: inv.signal,
    });
    if (res.killed || inv.signal?.aborted) return { ok: false, stopReason: "aborted", error: "aborted" };
    return parseResult(inv, res);
  },
};

function parseResult(inv: AgentInvocation, res: Awaited<ReturnType<typeof spawnCollect>>): AgentRunResult {
  let sessionId: string | undefined;
  let summary: string | undefined;
  let diagnostic: string | undefined;
  let failed = false;
  let completed = false;
  let usage: AgentUsage | undefined;
  const files = new Set<string>();
  // One exec request is one Codex turn, including all intermediate tool calls.
  for (const event of parseJsonl(res.stdout)) {
    const item = event.item;
    switch (event.type) {
      case "thread.started":
        sessionId = asString(event.thread_id);
        break;
      case "turn.started":
        inv.emit?.({ kind: "turn-start", turn: 1 });
        break;
      case "item.completed":
        if (!isObject(item)) break;
        if (item.type === "agent_message") {
          const text = asString(item.text);
          if (text) {
            summary = cleanSummary(text);
            inv.emit?.({ kind: "model-message", text, turn: 1 });
          }
        } else if (item.type === "file_change" && item.status === "completed" && Array.isArray(item.changes)) {
          for (const change of item.changes) {
            if (!isObject(change) || !asString(change.path)) continue;
            const rel = path.relative(inv.workdir, path.resolve(inv.workdir, String(change.path)));
            if (rel && rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel)) files.add(rel);
          }
        }
        break;
      case "error":
        // Codex may recover from transient stream errors before turn.completed.
        diagnostic = asString(event.message);
        break;
      case "turn.failed":
        failed = true;
        if (isObject(event.error)) diagnostic = asString(event.error.message) ?? diagnostic;
        inv.emit?.({ kind: "turn-end", turn: 1 });
        break;
      case "turn.completed":
        completed = true;
        if (isObject(event.usage)) {
          usage = {
            inputTokens: numberOr(event.usage.input_tokens),
            outputTokens: numberOr(event.usage.output_tokens),
            turns: 1,
          };
          inv.emit?.({ kind: "usage", usage });
        }
        inv.emit?.({ kind: "turn-end", turn: 1 });
        break;
    }
  }

  const details = {
    sessionId, usage, changedFiles: files.size ? [...files] : undefined,
    raw: { stdout: tail(res.stdout, 4000), stderr: tail(res.stderr), exitCode: res.exitCode },
  };
  if (res.spawnError || res.exitCode !== 0 || failed || !completed) {
    const error = (!completed && diagnostic) || lastMeaningfulLine(res.stderr) || res.spawnError ||
      `Codex did not complete the turn (exit ${res.exitCode}).`;
    inv.emit?.({ kind: "error", message: error });
    return { ...details, ok: false, stopReason: "error", error };
  }
  return { ...details, ok: true, stopReason: "completed", summary };
}
