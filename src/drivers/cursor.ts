import { z } from "zod";
import { preflightFail, preflightOk } from "../core/preflight";
import {
  asString, buildDriverPrompt, cleanSummary, parseJsonObjects,
  spawnCollect, tail, type ResolvedBin,
} from "./cli";
import { extractError, extractFinalText, extractSessionId, extractUsage, lastMeaningfulLine } from "./grok";
import { unknownOptionWarnings } from "./options";
import type { AgentDriver, AgentRunResult } from "./types";

const schema = z.object({
  cli: z.enum(["auto", "agent", "cursor-agent", "cursor", "grok"]).default("auto"),
  model: z.string().trim().min(1).optional(),
  force: z.boolean().default(false),
  trust: z.boolean().default(false),
  sandbox: z.enum(["enabled", "disabled"]).optional(),
  approveMcps: z.boolean().default(false),
  resume: z.boolean().default(false),
  env: z.record(z.string(), z.string()).optional(),
});
type Options = z.infer<typeof schema>;
type CursorBin = ResolvedBin & { unified: boolean; acceptEdits: boolean };

// Both generations can be installed under "agent" or "cursor-agent". Inspect
// capabilities before sending any task, and never retry a prompt on another CLI.
async function resolveCursor(opts: Options, workdir: string, signal?: AbortSignal): Promise<CursorBin> {
  const candidates = opts.cli !== "auto" ? [opts.cli]
    : process.env.CURSOR_AGENT_BIN ? ["agent"]
    : process.env.CURSOR_BIN ? ["cursor"]
    : ["agent", "cursor-agent", "cursor"];
  for (const name of candidates) {
    signal?.throwIfAborted();
    const command = (name === "cursor" ? process.env.CURSOR_BIN
      : name === "grok" ? process.env.GROK_BIN : process.env.CURSOR_AGENT_BIN) || name;
    const argsPrefix = name === "cursor" ? ["agent"] : [];
    const bin = { command, argsPrefix, resolved: [command, ...argsPrefix].join(" ") };
    const timeout = AbortSignal.timeout(5000);
    const probe = await spawnCollect(bin, ["--help"], {
      cwd: workdir, env: { ...process.env, ...opts.env },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (probe.exitCode !== 0 || probe.spawnError || probe.killed) continue;
    const help = probe.stdout + probe.stderr;
    if (!help.includes("--output-format") || !/(?:^|\s)-p(?:,|\s|$)/m.test(help)) continue;
    const unified = help.includes("--cwd") && help.includes("--always-approve");
    const legacy = help.includes("--workspace") && help.includes("--force");
    if (unified || legacy) {
      return { ...bin, unified, acceptEdits: help.includes("--permission-mode") && help.includes("acceptEdits") };
    }
  }
  throw new Error(`No compatible Cursor CLI found (${candidates.join(", ")}). Install Cursor Agent or select cli: grok for Grok Build.`);
}

export const cursorDriver: AgentDriver = {
  name: "cursor",
  description: "Run Cursor Agent with legacy Cursor or Grok Build CLI flags.",

  async preflight({ options, workdir }) {
    const parsed = schema.safeParse(options);
    if (!parsed.success) return preflightFail([`cursor options: ${parsed.error.message}`]);
    try {
      const opts = parsed.data;
      const bin = await resolveCursor(opts, workdir);
      const warnings = unknownOptionWarnings("cursor", options, Object.keys(schema.shape));
      if (bin.unified && (opts.trust || opts.approveMcps)) {
        warnings.push("Grok Build ignores the legacy Cursor trust and approveMcps options.");
      }
      if (!bin.unified && !opts.force) {
        warnings.push("Legacy Cursor may require explicit approval to edit files in print mode.");
      }
      if (opts.force) warnings.push("force enables automatic command approval. Use only with trusted code.");
      return preflightOk([`binary: ${bin.resolved} (${bin.unified ? "Grok Build" : "legacy Cursor"})`], warnings);
    } catch (error) {
      return preflightFail([String(error)]);
    }
  },

  async run(inv): Promise<AgentRunResult> {
    const aborted = { ok: false, stopReason: "aborted", error: "aborted" } as const;
    if (inv.signal?.aborted) return aborted;
    const opts = schema.parse(inv.options);
    let bin: CursorBin;
    try {
      bin = await resolveCursor(opts, inv.workdir, inv.signal);
    } catch (error) {
      return inv.signal?.aborted ? aborted : { ok: false, stopReason: "error", error: String(error) };
    }
    if (inv.signal?.aborted) return aborted;
    const args = [bin.unified ? "--cwd" : "--workspace", inv.workdir, "--output-format", "json"];
    if (bin.unified) {
      if (opts.force) args.push("--always-approve");
      else if (bin.acceptEdits) args.push("--permission-mode", "acceptEdits");
    } else {
      if (opts.force) args.push("--force");
      if (opts.trust) args.push("--trust");
      if (opts.approveMcps) args.push("--approve-mcps");
    }
    if (opts.model) args.push("--model", opts.model);
    if (opts.sandbox) args.push("--sandbox", opts.sandbox);
    if (opts.resume && inv.resumeSessionId) args.push("--resume", inv.resumeSessionId);
    args.push("-p", buildDriverPrompt(inv));
    const { stdout, stderr, exitCode, killed, spawnError } = await spawnCollect(bin, args, {
      cwd: inv.workdir, env: { ...process.env, ...opts.env }, signal: inv.signal,
    });
    if (killed || inv.signal?.aborted) return aborted;
    const events = parseJsonObjects(stdout);
    // Legacy Cursor can emit JSONL. An intermediate message alone is not a result.
    const result = events.findLast(event => event.type === "result") ?? events.at(-1);
    const terminal = result && (result.type === "result" || (bin.unified && !result.type));
    const summary = terminal ? extractFinalText([result]) : undefined;
    const sessionId = extractSessionId(events);
    const usage = extractUsage(events);
    const details = { sessionId, usage, raw: { stdout: tail(stdout, 4000), stderr: tail(stderr), exitCode } };
    const subtype = asString(result?.subtype);
    const failed = result?.is_error || result?.error || result?.type === "error" || subtype?.startsWith("error");
    const diagnostic = extractError(events) || (failed && asString(result?.result)) || lastMeaningfulLine(stderr);
    const maxTurns = subtype === "error_max_turns" ||
      ((failed || exitCode !== 0) && /max turns? reached|maximum (number of )?turns/i.test(diagnostic));
    if (spawnError || exitCode === null || (!maxTurns && (failed || exitCode !== 0 || !summary))) {
      const error = spawnError || diagnostic || `Cursor CLI returned no successful result (exit ${exitCode}).`;
      inv.emit?.({ kind: "error", message: error });
      return { ...details, ok: false, stopReason: "error", error };
    }
    if (summary) inv.emit?.({ kind: "model-message", text: summary });
    return {
      ...details, ok: true, stopReason: maxTurns ? "max_turns" : "completed",
      summary: summary ? cleanSummary(summary) : "Agent reached its turn limit.",
    };
  },
};
