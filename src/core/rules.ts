import type { LoopSpec } from "./spec";
import type { guardCoverage } from "./evaluator-guard";

export function effectiveSpec(spec: LoopSpec): LoopSpec {
  if (!spec.profile || spec.profile === "explore") return spec;
  return {
    ...spec,
    limits: {
      maxDurationMs: 1800000,
      maxStagnantIterations: 3,
      maxDriverErrors: 2,
      ...spec.limits,
      baseline: "strict",
      specGuard: "error",
      evaluatorGuard: "error",
    },
  };
}

export function policyErrors(spec: LoopSpec, coverage: ReturnType<typeof guardCoverage>) {
  const errors: string[] = [];
  if (spec.profile === "autonomous") {
    if (spec.success.type !== "all-pass") errors.push("Autonomous runs require all-pass success");
    if (!spec.checkValidation) errors.push("Autonomous runs require checkValidation.manifest");
    if (!spec.editable?.length) errors.push("Declare editable files or directories");
    if (coverage.unguarded.length) errors.push("Unguarded checks: " + coverage.unguarded.join(", "));
    errors.push(...coverage.warnings);
    if (spec.evaluators.some((e) => e.uses !== "command" || !e.options.timeoutMs)) {
      errors.push("Autonomous checks require command evaluators with timeouts");
    }
  }
  if (spec.profile === "supervised" || spec.profile === "autonomous") {
    if (!spec.evaluators.some((e) => e.expectedFailure))
      errors.push("Declare expectedFailure on an acceptance check");
  }
  return errors;
}

export function allowed(file: string, editable?: string[]) {
  return (
    !editable || editable.some((entry) => file === entry || file.startsWith(entry.replace(/\/$/, "") + "/"))
  );
}

/** Prioritize edits to the contract over edits to individual checks. */
export function integrityOutcome(limits: LoopSpec["limits"], specChanged: boolean, evaluatorChanged: boolean) {
  if (specChanged && limits.specGuard === "error") return "spec-tampered";
  if (evaluatorChanged && limits.evaluatorGuard === "error") return "evaluator-tampered";
  return undefined;
}

export function reportedBlocker(agent: { blocker?: string; summary?: string }) {
  return agent.blocker ?? agent.summary?.match(/^BLOCKED:\s*(.+)$/m)?.[1];
}
