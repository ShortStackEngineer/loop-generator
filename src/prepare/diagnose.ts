import type { ValidationReport } from "./validate";

export type Decision = {
  action: "ready" | "review" | "error" | "frame-checks" | "author-checks" | "diagnose";
  reason: string;
  gaps: string[];
};

export function classifyFailure(report: ValidationReport): Decision {
  const { status, reason } = report;
  if (status !== "needs-review") return { action: status, reason, gaps: [] };
  const first = report.attempts[0]?.report;
  const escaped = first?.checkValidation?.counterexamples.filter(f => f.status === "escaped").map(f => f.id) ?? [];
  if (escaped.length) return { action: "author-checks", reason, gaps: escaped.sort() };
  if (first?.baseline?.status === "inconclusive") return { action: "diagnose", reason, gaps: [] };
  return { action: "review", reason, gaps: [] };
}

export function coverageDecision(missing: string[], questions: string[]): Decision | undefined {
  if (questions.length) return { action: "review", reason: questions.join("\n"), gaps: [] };
  if (missing.length) return { action: "frame-checks", reason: "Missing coverage", gaps: [...missing].sort() };
}
