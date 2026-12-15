import { evaluateCriteria, type SuccessCriteria } from "./criteria";
import type { LoopSpec } from "./spec";
import type { EvaluationResult } from "../evaluators/types";

export type BaselineStatus = "ready" | "already-satisfied" | "broken" | "inconclusive";

export function executionFailed(r: EvaluationResult): boolean {
  const code = r.details?.exitCode;
  return !r.ok || r.details?.timedOut === true ||
    (r.type === "command" && !r.passed && (code === 126 || code === 127 || code === null));
}

function unresolved(rule: SuccessCriteria, results: EvaluationResult[]): boolean {
  switch (rule.type) {
    case "pass": return rule.evaluators.some(name => !results.some(r => r.name === name));
    case "score": return !Number.isFinite(results.find(r => r.name === rule.evaluator)?.score);
    case "all": case "any": return rule.of.some(c => unresolved(c, results));
    case "not": return unresolved(rule.of, results);
    case "all-pass": return !results.length;
  }
}

export function classifyBaseline(spec: LoopSpec, results: EvaluationResult[]) {
  const verdict = evaluateCriteria(spec.success, results);
  function result(status: BaselineStatus, reason = verdict.reason) {
    return { ...verdict, status, reason };
  }
  const broken = results.filter(executionFailed);
  if (broken.length) return result("broken", "Could not evaluate " + broken.map(r => r.name).join(", "));
  if (!results.length || unresolved(spec.success, results)) return result("inconclusive", "Missing evaluator or score");
  if (verdict.satisfied) return result("already-satisfied");
  for (const [index, ev] of spec.evaluators.entries()) {
    const evaluation = results[index];
    const output = evaluation?.feedback.split("\noutput:\n").at(-1);
    if (ev.expectedFailure && (evaluation?.passed || !output?.includes(ev.expectedFailure))) {
      return result("inconclusive", "Expected baseline failure absent for " + (ev.as ?? ev.uses));
    }
  }
  if (spec.profile === "autonomous" || spec.profile === "supervised") {
    const unexpected = results.filter((r, i) => !r.passed && !spec.evaluators[i]?.expectedFailure);
    if (unexpected.length) return result("inconclusive", "Unexpected failures: " + unexpected.map(r => r.name).join(", "));
  }
  return result("ready");
}
