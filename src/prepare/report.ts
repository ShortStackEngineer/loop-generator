import type { Project, Proposal } from "./schema";

export interface ReviewItem {
  outcome?: string;
  claim?: string;
  reason: string;
}

/** Static review can block compilation, never certify runtime readiness. */
export function reviewScope(project: Project, proposal: Proposal): ReviewItem[] {
  const items: ReviewItem[] = proposal.questions.map(q => ({ outcome: q.outcome, reason: q.question }));
  for (const { id, description } of project.outcomes) {
    if (!proposal.claims.some(c => c.outcome === id) && !proposal.questions.some(q => q.outcome === id)) {
      items.push({ outcome: id, reason: "No claim covers " + description });
    }
  }
  const requirements = new Set(project.sources.filter(s => s.kind === "requirement").map(s => s.id));
  const cases = new Map<string, Proposal["claims"][number]["case"]["expected"]>();
  for (const c of proposal.claims) {
    if (!c.evidence.some(e => requirements.has(e.source))) {
      items.push({ claim: c.id, reason: "Observed behavior alone cannot establish the desired outcome" });
    }
    const key = JSON.stringify(c.case.input);
    const previous = cases.get(key);
    const expected = c.case.expected;
    if (previous && (previous.calls !== expected.calls || previous.result !== expected.result ||
        (previous.delays && expected.delays && previous.delays.join() !== expected.delays.join()))) {
      items.push({ claim: c.id, reason: "Conflicting expectations for the same retry input" });
      continue;
    }
    // A call-count invariant may leave timing unspecified. Retain the stronger assertion.
    if (!previous || expected.delays) cases.set(key, expected);
  }
  if (!proposal.claims.some(c => c.kind === "behavior")) {
    items.push({ reason: "No behavior check is expected to fail on the original target" });
  }
  return items;
}
