import { stringify } from "yaml";
import { bindManifestChecks } from "../check-validation/bind";
import { parseChecksManifest, type ChecksManifest } from "../check-validation/manifest";
import { effectiveSpec } from "../core/rules";
import { loopSpecSchema, type LoopSpec } from "../core/spec";
import { generateSpec, specToYaml } from "../generate";
import { projectSchema, proposalSchema, runnerFiles, validateReferences } from "./schema";
import { reviewScope } from "./report";

export function assertBindings(manifest: ChecksManifest, spec: LoopSpec) {
  const { errors, unmapped } = bindManifestChecks(manifest, spec.evaluators);
  if (unmapped.length) errors.push("Unmapped evaluators: " + unmapped.join(", "));
  if (errors.length) throw new Error(errors.join("\n"));
}

/** Compile data only. No fixture writes, driver preflight or command execution. */
export function compileProposal(settings: unknown, input: unknown) {
  const project = projectSchema.parse(settings);
  const proposal = proposalSchema.parse(input);
  validateReferences(project, proposal);
  const review = reviewScope(project, proposal);
  if (review.length) return { status: "needs-review" as const, proposal, review };

  const guard = [...runnerFiles, ...project.protectedInputs];
  const records = proposal.claims.map(c => ({
    claim: c,
    command: "node check.cjs " + c.id,
    diagnostic: `[${c.id}] retry expectation failed`,
    timeoutMs: project.timeoutMs,
  }));
  const goal = project.outcomes.map(o => o.description).join("\n");
  const manifest = parseChecksManifest({
    version: 1, name: project.name, goal,
    assumptions: proposal.assumptions, gaps: proposal.exclusions,
    claims: proposal.claims.map(({ id, description }) => ({ id, description, checks: [id] })),
    checks: records.map(({ claim, command, timeoutMs }) => ({
      id: claim.id, command, timeoutMs, rejectExitCodes: [10],
    })),
    control: { dir: "fixtures/control" },
    counterexamples: proposal.claims.flatMap(c => c.faults.map(f => ({
      id: f.id, claim: c.id, dir: "fixtures/faults/" + f.id,
    }))),
  });
  const base = generateSpec({
    name: project.name, taskType: "function", language: "javascript", workspaceDir: "workspace",
    requirements: [goal, ...proposal.claims.map(c => `[${c.id}] ${c.description}`)].join("\n"),
    driver: project.driver.uses,
    evaluators: records.map(({ claim, command, timeoutMs, diagnostic }) => ({
      uses: "command", as: claim.id, options: { command, timeoutMs }, guard,
      ...(claim.kind === "behavior" ? { expectedFailure: diagnostic } : {}),
    })),
  });
  // Use only operator-supplied driver options, including for drivers with generation defaults.
  const spec = effectiveSpec(loopSpecSchema.parse({
    ...base, driver: project.driver, profile: "autonomous", editable: project.editable,
    workspace: { ...base.workspace, snapshot: "none" },
    checkValidation: { manifest: "checks.yaml" },
    limits: { ...base.limits, iterationTimeoutMs: 300_000 },
  }));
  assertBindings(manifest, spec);
  const cases = records.map(({ claim, diagnostic }) => ({ id: claim.id, ...claim.case, diagnostic }));
  return {
    status: "compiled" as const, proposal, manifest, spec, cases,
    specYaml: specToYaml(spec), checksYaml: stringify(manifest), casesJson: JSON.stringify(cases, null, 2),
  };
}

export type CompiledProposal = Extract<ReturnType<typeof compileProposal>, { status: "compiled" }>;
