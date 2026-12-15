import type { FeedbackSummary } from "../drivers/types";
import type { EvaluationResult } from "../evaluators/types";
import type { CriteriaVerdict } from "./criteria";

const DEFAULT_MAX_FEEDBACK_CHARS = 4000;

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.floor(max * 0.25);
  const tail = max - head;
  return `${text.slice(0, head)}\n…[${text.length - max} chars omitted]…\n${text.slice(-tail)}`;
}

/**
 * What the agent changed last iteration, surfaced back to it so it stops
 * re-deriving state it already touched. `patch` is an optional, already-bounded
 * unified diff (see `diffPatch` in workspace.ts); `files` is the changed-file
 * list. Supplied when git or content-hash change detection saw edits (`patch`
 * is git-only).
 */
export interface FeedbackDiff {
  files: string[];
  patch?: string | null;
}

/**
 * Render evaluator results into a single agent-facing feedback block. Failing
 * checks are listed first (and in full) since that's what the agent must fix;
 * passing checks are summarized so the agent knows not to regress them. When a
 * diff of last iteration's changes is supplied it's appended, clearly labeled,
 * so the agent has concrete context on what it already did.
 */
export function buildFeedback(
  results: EvaluationResult[],
  verdict: CriteriaVerdict,
  opts: { maxCharsPerCheck?: number; maxChars?: number; previous?: EvaluationResult[]; diff?: FeedbackDiff } = {},
): FeedbackSummary {
  const maxPer = opts.maxCharsPerCheck ?? DEFAULT_MAX_FEEDBACK_CHARS;
  const failing = results.filter((r) => !r.passed);
  const previouslyPassed = new Set(opts.previous?.filter(r => r.passed).map(r => r.name));
  failing.sort((a, b) => Number(previouslyPassed.has(b.name)) - Number(previouslyPassed.has(a.name)));
  const passing = results.filter((r) => r.passed);

  const lines: string[] = [];
  lines.push(`Overall: ${verdict.satisfied ? "PASS" : "NOT YET"} — ${verdict.reason}`);

  if (failing.length) {
    lines.push("");
    lines.push("## Failing checks (fix these)");
    for (const r of failing) {
      lines.push("");
      lines.push(`### ${previouslyPassed.has(r.name) ? "Regression: " : ""}${r.name} [${r.type}]${r.ok ? "" : " (could not run)"}`);
      if (typeof r.score === "number") lines.push(`score: ${r.score}`);
      if (r.error) lines.push(`error: ${r.error}`);
      lines.push(truncate(r.feedback.trim() || "(no detail)", maxPer));
    }
  }

  if (opts.diff && opts.diff.files.length) {
    lines.push("");
    lines.push(`## Changes you made last iteration (${opts.diff.files.length} file(s))`);
    for (const f of opts.diff.files) lines.push(`- ${f}`);
    if (opts.diff.patch) {
      lines.push("");
      lines.push("Diff of your last changes (truncated if large):");
      lines.push("```diff");
      lines.push(opts.diff.patch);
      lines.push("```");
    }
  }

  if (passing.length) {
    lines.push("");
    lines.push("## Passing checks (keep these green)");
    for (const r of passing) {
      const score = typeof r.score === "number" ? ` (score ${r.score})` : "";
      lines.push(`- ${r.name} [${r.type}]${score}`);
    }
  }

  const maxChars = opts.maxChars ?? 16000;
  const text = lines.join("\n");
  return {
    maxChars,
    passed: verdict.satisfied,
    reason: verdict.reason,
    text: text.length <= maxChars ? text : text.slice(0, maxChars - 32) + "\n… see full run report",
    evaluations: results,
  };
}
