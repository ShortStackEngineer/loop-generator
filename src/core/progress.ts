import type { IterationReport, LoopOutcome } from "./engine";
import type { LoopSpec } from "./spec";

function fingerprint(turn: IterationReport) {
  return JSON.stringify(turn.evaluations.map(r => [
    r.name, r.passed, r.score, r.passed ? "" : r.feedback.replace(/\b\d+(?:\.\d+)?\s*(?:ms|seconds?)\b/g, "<time>"),
  ]));
}

export function assessProgress(turns: IterationReport[], limits: LoopSpec["limits"]):
  { outcome: LoopOutcome; reason: string } | undefined {
  const last = turns.at(-1)!;
  const errors = limits.maxDriverErrors;
  if (errors && turns.length >= errors && turns.slice(-errors).every(t => !t.agent.ok)) {
    return { outcome: "environment-error", reason: last.agent.error ?? "Repeated driver errors" };
  }
  const n = limits.maxStagnantIterations;
  if (n && turns.length >= 4) {
    const recent = turns.slice(-4).map(t => t.workspaceFingerprint && t.workspaceFingerprint + fingerprint(t));
    if (recent[0] && recent[1] && recent[0] !== recent[1] && recent[0] === recent[2] && recent[1] === recent[3]) {
      return { outcome: "oscillating", reason: "Workspace alternated between two states twice" };
    }
  }
  const key = fingerprint(last);
  for (const [threshold, requireNoEdit] of [[n, true], [limits.maxRepeatedFailures, false]] as const) {
    if (threshold && turns.length >= threshold &&
        turns.slice(-threshold).every(t => (!requireNoEdit || !t.changed) && fingerprint(t) === key)) {
      return { outcome: "stalled", reason: `Same failures for ${threshold} iterations${requireNoEdit ? " without edits" : ""}` };
    }
  }
}
