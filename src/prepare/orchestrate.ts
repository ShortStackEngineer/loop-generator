import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { readBoundedFile, treeHashes } from "../check-validation/inventory";
import type { EngineRegistries } from "../core/engine";
import { createDefaultRegistries } from "../registry";
import { authorSchema, checkCases, checkFrame, createAuthor, ReviewRequired, usageSummary, type RoleCall } from "./author";
import { materialize, retainFaults } from "./challenge";
import { classifyFailure, coverageDecision, type Decision } from "./diagnose";
import type { Cases, Fault, Frame } from "./prompts";
import { projectSchema, text, validateProject } from "./schema";
import { assertUnused, outputPath, type ValidationFiles } from "./stage";
import { evidenceSummary, relocateProvenance, unapprovedExclusions, validateProposal, type ValidationReport } from "./validate";

export const preparationSchema = z.strictObject({
  project: projectSchema,
  author: authorSchema,
  issue: text,
  sourceDir: text,
  controlDir: text.optional(),
  runnerFile: text,
  outputDir: text,
});

export type PreparationInput = z.input<typeof preparationSchema>;
export interface PreparationOptions {
  registries?: EngineRegistries;
  signal?: AbortSignal;
}
interface Round {
  round: number;
  decision: Decision;
  claims: string[];
  faults: string[];
  observations?: { outcome?: string; escaped: string[] }[];
}
export interface PreparationReport {
  version: 1;
  status: ValidationReport["status"];
  reason: string;
  durationMs: number;
  usage: ReturnType<typeof usageSummary>;
  calls: RoleCall[];
  rounds: Round[];
  validation?: ValidationReport;
}

function read(file: string) {
  const result = readBoundedFile(file);
  if (!result.ok) throw new Error(result.reason);
  return result;
}

/** Run preparation roles in fresh sessions. All executable inputs must be trusted. */
export async function prepare(input: PreparationInput, options: PreparationOptions = {}): Promise<PreparationReport> {
  const start = Date.now();
  const calls: RoleCall[] = [];
  const rounds: Round[] = [];
  const report = (status: PreparationReport["status"], reason: string): PreparationReport => ({
    version: 1, status, reason, usage: usageSummary(calls), durationMs: Date.now() - start, calls, rounds,
  });
  let temp: string | undefined;
  try {
    const { project, author, issue, ...paths } = preparationSchema.parse(input);
    validateProject(project);
    const files: ValidationFiles = { ...paths, faults: {} };
    const output = outputPath(files);
    const deadline = AbortSignal.timeout(author.maxDurationMs);
    const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
    signal.throwIfAborted();
    const registries = options.registries ?? createDefaultRegistries();
    const root = mkdtempSync(path.join(path.dirname(output), ".author-"));
    temp = root;
    const invoke = createAuthor(author, registries, root, signal, calls);
    const inventory = () => ({
      source: treeHashes(paths.sourceDir), control: paths.controlDir && treeHashes(paths.controlDir),
      runner: read(paths.runnerFile).hash,
    });
    const original = inventory();
    function unchanged() {
      signal.throwIfAborted();
      if (!isDeepStrictEqual(original, inventory())) throw new Error("Preparation inputs changed between roles");
    }
    const target = read(path.join(paths.sourceDir, "retry.cjs")).buffer.toString("utf8");
    const control = paths.controlDir && read(path.join(paths.controlDir, "retry.cjs")).buffer.toString("utf8");
    const evidence = { issue, outcomes: project.outcomes, sources: project.sources, target };
    const seen = new Set<string>();
    let frame: Frame | undefined;
    let cases: Cases = [];
    let faults: Fault[] = [];
    let validation: ValidationReport | undefined;
    let resultDir: string | undefined;
    let feedback: Decision | undefined;

    function publish(status: PreparationReport["status"], reason: string) {
      unchanged();
      const destination = resultDir ?? path.join(root, "review");
      if (!resultDir) mkdirSync(destination);
      const result = report(status, reason);
      if (validation) {
        for (const attempt of validation.attempts) relocateProvenance(attempt, destination, output);
        result.validation = validation;
      } else {
        writeFileSync(path.join(destination, "evidence.json"), JSON.stringify(evidenceSummary(project), null, 2));
        if (frame) writeFileSync(path.join(destination, "claims.json"), JSON.stringify(frame, null, 2));
        if (cases.length) writeFileSync(path.join(destination, "cases.json"), JSON.stringify(cases, null, 2));
      }
      const history = path.join(destination, "rounds");
      mkdirSync(history);
      for (const entry of rounds) {
        writeFileSync(path.join(history, entry.round + ".json"), JSON.stringify(entry, null, 2));
      }
      // The verifier already sealed the executable artifacts. Add only the run receipt.
      writeFileSync(path.join(destination, "readiness.json"), JSON.stringify(result, null, 2));
      assertUnused(output);
      renameSync(destination, output);
      return result;
    }

    try {
      const investigation = await invoke("investigate", 0, evidence);
      for (const observation of investigation.observations) {
        const source = project.sources.find(s => s.id === observation.source);
        if (!source?.content.includes(observation.excerpt)) throw new Error("Unmatched investigation citation");
      }
      const questions = [...investigation.contradictions, ...investigation.questions.map(q => q.question)];
      if (questions.length) return publish("needs-review", questions.join("\n"));

      for (let round = 0; round <= author.maxRefinements; round++) {
        unchanged();
        resultDir = undefined;
        validation = undefined;
        if (!frame || feedback?.action === "frame-checks") {
          const next = await invoke("frame-checks", round, { ...evidence, investigation, previous: frame, feedback });
          checkFrame(project, next, frame);
          frame = next;
          const exclusions = unapprovedExclusions(project, frame.exclusions);
          if (exclusions.length) return publish("needs-review", "Unreviewed exclusions: " + exclusions.join(", "));
        }
        const missing = project.outcomes.filter(o => !frame!.claims.some(c => c.outcome === o.id));
        let decision = coverageDecision(missing.map(o => o.id), frame.questions.map(q => q.question));
        if (!decision) {
          const next = await invoke("author-checks", round, { ...evidence, frame, cases, faults, feedback });
          checkCases(frame, next.cases, cases);
          cases = next.cases;
          if (!control) return publish("needs-review", "Supply a known-good control");
          const challenge = await invoke("challenge", round, { ...evidence, frame, cases, control, faults });
          faults = retainFaults(faults, challenge.faults, frame, author.maxFixtures);
          const uncovered = frame.claims.filter(c => !faults.some(f => f.claim === c.id));
          decision = coverageDecision(challenge.missing.map(m => m.outcome + " " + m.reason), []);
          if (!decision && uncovered.length) return publish("needs-review", "No supported fault for " + uncovered.map(c => c.id).join(", "));
          if (!decision) {
            unchanged();
            const { proposal, edits } = materialize(frame, cases, faults, control);
            resultDir = path.join(root, "round-" + round);
            validation = await validateProposal(project, proposal, { ...files, outputDir: resultDir, faults: edits }, { registries, signal });
            decision = classifyFailure(validation);
          }
        }
        rounds.push({
          round, decision, claims: frame.claims.map(c => c.id), faults: faults.map(f => f.id),
          observations: validation?.attempts.map(({ report }) => ({
            outcome: report?.outcome,
            escaped: report?.checkValidation?.counterexamples.filter(f => f.status === "escaped").map(f => f.id) ?? [],
          })),
        });
        if (decision.action === "error") return report("error", decision.reason);
        if (decision.action === "ready") return publish("ready", decision.reason);
        if (decision.action === "review") return publish("needs-review", decision.reason);
        if (decision.action === "diagnose") {
          const diagnosis = await invoke("diagnose", round, { ...evidence, decision, cases });
          return publish("needs-review", diagnosis.explanation + " " + diagnosis.question);
        }
        const fingerprint = JSON.stringify([decision.action, decision.gaps]);
        if (seen.has(fingerprint)) return publish("needs-review", "Repeated gaps: " + decision.gaps.join(", "));
        if (round === author.maxRefinements) return publish("needs-review", "Refinement limit reached: " + decision.reason);
        seen.add(fingerprint);
        feedback = decision;
      }
      throw new Error("Unexpected preparation state");
    } catch (cause) {
      if (cause instanceof ReviewRequired) return publish("needs-review", cause.message);
      throw cause;
    }
  } catch (cause) {
    return report("error",
      cause instanceof Error ? cause.message : String(cause));
  } finally {
    if (temp) rmSync(temp, { recursive: true, force: true });
  }
}
