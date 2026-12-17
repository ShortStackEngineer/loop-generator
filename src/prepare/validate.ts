import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { CheckRunResult } from "../check-validation/runner";
import { verifySpecFile, type VerificationResult, type VerifyFileOptions } from "../verify";
import { compileProposal, type CompiledProposal } from "./compile";
import { projectSchema, type Project } from "./schema";
import { assertUnused, digest, outputPath, stageDraft, type ValidationFiles } from "./stage";

export function evidenceSummary(project: Project) {
  return project.sources.map(({ id, kind, content }) => ({ id, kind, hash: digest(content) }));
}

export function unapprovedExclusions(project: Project, exclusions: string[]) {
  return exclusions.filter(g => !project.approvedExclusions.includes(g));
}

interface Verdict {
  status: "ready" | "needs-review" | "error";
  reason: string;
}

export interface ValidationReport extends Verdict {
  version: 1;
  attempts: VerificationResult[];
  gaps: string[];
  sourceDigest?: string;
  hashes?: Record<string, string>;
}

function review(reason: string): Verdict {
  return { status: "needs-review", reason };
}

function error(reason: string): Verdict {
  return { status: "error", reason };
}

// Both command evaluators and fixture checks prefix feedback with the command.
// Only an exact output line can witness the intended rejection.
function matches(feedback: string, diagnostic: string) {
  const output = feedback.split("\noutput:\n")[1];
  return output?.split(/\r?\n/).includes(diagnostic);
}

function assess(draft: CompiledProposal, result: VerificationResult): Verdict {
  const report = result.report;
  if (!report) return error(result.findings.map(f => f.message).join("\n"));
  const validation = report.checkValidation;
  if (validation?.outcome === "gaps" && report.outcome === "preflight-failed") return review(report.reason);
  if (validation?.outcome !== "validated" || !report.baseline || report.evaluatorChanges?.length) {
    return error(report.reason);
  }
  for (const fault of validation.counterexamples) {
    const diagnostic = draft.cases.find(c => c.id === fault.claim)!.diagnostic;
    const check = fault.checks.find(c => c.check === fault.claim);
    if (check?.status !== "rejected" || check.exitCode !== 10 || !matches(check.feedback, diagnostic)) {
      return review(`Fault ${fault.id} did not produce ${diagnostic}`);
    }
  }
  for (const evaluation of report.baseline.evaluations) {
    if (!evaluation.passed && (!evaluation.ok || evaluation.details?.timedOut || evaluation.details?.exitCode !== 10)) {
      return error("Broken baseline check: " + evaluation.name);
    }
  }
  for (const evaluator of draft.spec.evaluators) {
    const check = report.baseline.evaluations.find(e => e.name === evaluator.as);
    if (!check) return error("Missing baseline check: " + evaluator.as);
    if (evaluator.expectedFailure) {
      if (check.passed || !matches(check.feedback, evaluator.expectedFailure)) {
        return review("Baseline did not reproduce " + evaluator.expectedFailure);
      }
    } else if (!check.passed) return review("Unexpected regression: " + check.name);
  }
  if (!result.ready) return error(report.reason);
  return { status: "ready", reason: "All fixture and baseline checks reproduced twice" };
}

// Normalize only the random suffixes created by the fixture and candidate copiers.
// Keep the original stack traces in the report.
function stableFeedback(text: string) {
  return text.replace(/([/\\]loopgen-(?:checks|candidate)-)[a-zA-Z0-9]{6}(?=[/\\])/g, "$1<copy>");
}

function observation(check: CheckRunResult) {
  return { ...check, feedback: stableFeedback(check.feedback) };
}

// Ignore run IDs, copy locations, and timing. Compare each observation, even
// when two different failures would lead to the same overall verdict.
function observations({ report }: VerificationResult) {
  return {
    outcome: report?.outcome,
    control: report?.checkValidation?.control.map(observation),
    faults: report?.checkValidation?.counterexamples.map(f => ({ ...f, checks: f.checks.map(observation) })),
    baseline: report?.baseline?.evaluations.map(e => [e.name, e.passed, e.details?.exitCode, stableFeedback(e.feedback)]),
  };
}

// The fixture gate records absolute paths. Its files move together at publication.
export function relocateProvenance(result: VerificationResult, stage: string, output: string) {
  const inputs = result.report?.checkValidationInputs;
  if (!inputs) return;
  const relocate = (file: string) => path.join(output, path.relative(stage, file));
  inputs.manifest = relocate(inputs.manifest);
  inputs.hashes = Object.fromEntries(Object.entries(inputs.hashes).map(([file, hash]) => [relocate(file), hash]));
}

/** Executes trusted code with host permissions. No implementation driver turns. */
export async function validateProposal(settings: unknown, input: unknown, files: ValidationFiles,
                                       options: VerifyFileOptions = {}): Promise<ValidationReport> {
  const evidence: Omit<ValidationReport, keyof Verdict> = { version: 1, attempts: [], gaps: [] };
  let stage: string | undefined;
  try {
    const project = projectSchema.parse(settings);
    const draft = compileProposal(project, input);
    const output = outputPath(files);
    const parent = path.dirname(output);
    stage = mkdtempSync(path.join(parent, ".prepare-"));
    const stagingDir = stage;
    const write = (name: string, data: unknown) =>
      writeFileSync(path.join(stagingDir, name), JSON.stringify(data, null, 2), { flag: "wx" });
    write("claims.json", draft.proposal);
    write("evidence.json", evidenceSummary(project));
    evidence.gaps = draft.proposal.exclusions;
    const unresolved = unapprovedExclusions(project, evidence.gaps);
    let verdict: Verdict;
    options.signal?.throwIfAborted();
    if (draft.status === "needs-review") {
      verdict = review(draft.review.map(r => r.reason).join("\n"));
    } else if (unresolved.length) {
      verdict = review("Unreviewed exclusions: " + unresolved.join(", "));
    } else if (!files.controlDir) {
      verdict = review("Supply a known-good control");
    } else {
      const snapshot = stageDraft(stage, { ...files, controlDir: files.controlDir }, project, draft);
      evidence.sourceDigest = snapshot.sourceDigest;
      const verify = async () => {
        const result = await verifySpecFile(path.join(stagingDir, "task.loop.yaml"), options);
        evidence.attempts.push(result);
        options.signal?.throwIfAborted();
        snapshot.assertUnchanged();
        return result;
      };
      const first = await verify();
      const second = await verify();
      const violation = evidence.attempts.find(({ report }) =>
        report?.outcome === "evaluator-tampered" || report?.outcome === "spec-tampered");
      if (violation?.report) verdict = error(violation.report.reason);
      else if (!isDeepStrictEqual(observations(first), observations(second))) {
        verdict = error("Inconsistent verification results across fresh copies");
      } else verdict = assess(draft, first);
      for (const attempt of evidence.attempts) relocateProvenance(attempt, stage, output);
      if (verdict.status === "ready") evidence.hashes = snapshot.hashes;
      else rmSync(path.join(stage, "task.loop.yaml"));
    }
    const report = { ...evidence, ...verdict };
    write("readiness.json", report);
    assertUnused(output);
    renameSync(stage, output);
    stage = undefined;
    return report;
  } catch (cause) {
    return { ...evidence, ...error(cause instanceof Error ? cause.message : String(cause)) };
  } finally {
    if (stage) rmSync(stage, { recursive: true, force: true });
  }
}
