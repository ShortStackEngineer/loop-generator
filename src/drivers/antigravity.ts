import { z } from "zod";
import { preflightFail, preflightOk } from "../core/preflight";
import {
  asString, buildDriverPrompt, cleanSummary, isObject, lastMeaningfulLine,
  numberOr, parseJsonObjects, probeVersion, spawnCollect, tail,
} from "./cli";
import { unknownOptionWarnings } from "./options";
import type { AgentDriver, AgentRunResult } from "./types";

const schema = z.object({
  model: z.string().trim().min(1).optional(),
  effort: z.enum(["low", "medium", "high", "xhigh", "max"]).optional(),
  mode: z.enum(["accept-edits", "auto", "plan"]).default("accept-edits"),
  sandbox: z.boolean().default(false),
  resume: z.boolean().default(false),
  env: z.record(z.string(), z.string()).optional(),
});

function binary() {
  const command = process.env.AGY_BIN || "agy";
  return { command, argsPrefix: [], resolved: command };
}

export const antigravityDriver: AgentDriver = {
  name: "antigravity",
  description: "Invoke Google Antigravity CLI in print mode (agy -p).",

  async preflight({ options }) {
    const parsed = schema.safeParse(options);
    if (!parsed.success) return preflightFail([`antigravity options: ${parsed.error.message}`]);
    const bin = binary();
    const probe = await probeVersion(bin, ["--version"], { timeoutMs: 8000 });
    if (!probe.ok) {
      return preflightFail([`Cannot run ${bin.command} --version: ${probe.error}. Install the Antigravity CLI and sign in with agy.`]);
    }
    const warnings = unknownOptionWarnings("antigravity", options, Object.keys(schema.shape));
    if (parsed.data.mode === "plan") warnings.push("Plan mode may leave the workspace unchanged.");
    return preflightOk([`binary: ${bin.command}`, `mode: ${parsed.data.mode}`], warnings);
  },

  async run(inv): Promise<AgentRunResult> {
    const aborted = { ok: false, stopReason: "aborted", error: "aborted" } as const;
    if (inv.signal?.aborted) return aborted;
    const opts = schema.parse(inv.options);
    // Keep generated feedback literal even if a prompt starts with a slash command.
    const args = ["--output-format", "json", "--disable-slash-commands", "--mode", opts.mode];
    if (opts.model) args.push("--model", opts.model);
    if (opts.effort) args.push("--effort", opts.effort);
    if (opts.sandbox) args.push("--sandbox");
    if (opts.resume && inv.resumeSessionId) args.push("--conversation", inv.resumeSessionId);
    args.push("-p", buildDriverPrompt(inv));
    const { stdout, stderr, exitCode, killed, spawnError } = await spawnCollect(binary(), args, {
      cwd: inv.workdir, env: { ...process.env, ...opts.env }, signal: inv.signal,
    });
    if (killed || inv.signal?.aborted) return aborted;

    const result = parseJsonObjects(stdout).at(-1);
    const status = asString(result?.status);
    const response = asString(result?.response);
    const tokens = isObject(result?.usage) ? result.usage : undefined;
    // Thinking and cache reads are already included in the CLI's token totals.
    const usage = tokens || result?.num_turns != null ? {
      inputTokens: numberOr(tokens?.input_tokens),
      outputTokens: numberOr(tokens?.output_tokens),
      turns: numberOr(result?.num_turns),
    } : undefined;
    const details = {
      sessionId: asString(result?.conversation_id), usage,
      raw: { status, stdout: tail(stdout, 4000), stderr: tail(stderr), exitCode },
    };
    if (usage) inv.emit?.({ kind: "usage", usage });
    if (status === "CANCELED" || status === "INTERRUPTED") return { ...details, ...aborted };
    if (status === "WAITING") {
      const blocker = asString(result?.error) ?? response ?? "Antigravity is waiting for input or permission.";
      return { ...details, ok: false, stopReason: "error", blocker, error: blocker };
    }
    if (spawnError || exitCode !== 0 || status !== "SUCCESS" || !response) {
      const error = spawnError || asString(result?.error) || lastMeaningfulLine(stderr) ||
        `Antigravity returned no successful response (status ${status ?? "missing"}, exit ${exitCode}).`;
      inv.emit?.({ kind: "error", message: error });
      return { ...details, ok: false, stopReason: "error", error };
    }
    inv.emit?.({ kind: "model-message", text: response });
    return { ...details, ok: true, stopReason: "completed", summary: cleanSummary(response) };
  },
};
