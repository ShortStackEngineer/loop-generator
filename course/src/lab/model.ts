/// <reference types="vite/client" />
import { preparationFiles } from "./prepare";
import { z } from "zod";
import { stringify } from "yaml";
import { strToU8, zipSync } from "fflate";
import { classifyBaseline } from "../../../src/core/baseline";
import { evaluateCriteria } from "../../../src/core/criteria";
import { buildFeedback } from "../../../src/core/feedback";
import { assessProgress } from "../../../src/core/progress";
import { allowed, effectiveSpec, integrityOutcome, policyErrors } from "../../../src/core/rules";
import { buildTurnPrompt } from "../../../src/core/turn-prompt";
import { functionTask } from "../../../src/tasks/builtin";
import {
  classifyClaim,
  classifyCounterexample,
  classifyOutcome,
} from "../../../src/check-validation/aggregate";
import type { LoopSpec } from "../../../src/core/spec";
import type { IterationReport } from "../../../src/core/engine";
import type { EvaluationResult } from "../../../src/evaluators/types";
import { evaluate, probe, type Retry } from "./probe.mjs";
import probeSource from "./probe.mjs?raw";

const implementations = import.meta.glob<{ retry: Retry }>("./implementations/*.mjs", { eager: true });
const sources = import.meta.glob<string>("./implementations/*.mjs", {
  eager: true,
  query: "?raw",
  import: "default",
});
export const faults = ["constant", "hardcoded", "permanent", "extra"] as const;
export type Fault = (typeof faults)[number];
export type Candidate = Fault | "correct";
export const names = {
  constant: "Constant delay",
  hardcoded: "Hard-coded schedule",
  permanent: "Retries permanent errors",
  extra: "One extra retry",
  correct: "Correct implementation",
};
const pathFor = (name: Candidate) => "./implementations/" + name + ".mjs";
export const source = (name: Candidate) => sources[pathFor(name)]!;
const implementation = (name: Candidate) => implementations[pathFor(name)]!.retry;
export const trace = (name: Candidate, base = 100) => probe(implementation(name), base);
export const settings = z.object({
  schedule: z.array(z.number().int().min(0).max(5000)).length(3),
  timing: z.boolean(),
  variable: z.boolean(),
  permanent: z.boolean(),
  limit: z.boolean(),
  fixtures: z
    .array(z.enum(faults))
    .max(4)
    .refine((items) => new Set(items).size === items.length),
  requirements: z.string().max(600),
  profile: z.enum(["explore", "supervised", "autonomous"]),
  guard: z.boolean(),
  scoped: z.boolean(),
  turns: z.number().int().min(1).max(8),
  stall: z.number().int().min(1).max(5),
});
export type Draft = z.infer<typeof settings>;
export const starter: Draft = {
  schedule: [100, 100, 100],
  timing: false,
  variable: false,
  permanent: false,
  limit: false,
  fixtures: [],
  requirements:
    "Retry transient errors up to three times. Double the delay after each failure, starting at the supplied base (default 100 ms). Propagate permanent errors immediately and rethrow the last error on exhaustion.",
  profile: "explore",
  guard: false,
  scoped: false,
  turns: 5,
  stall: 5,
};

/** Restore only prerequisites for a direct link. Learners still solve the current exercise. */
export function prerequisites(index: number): Partial<Draft> {
  return {
    ...(index >= 2 ? { timing: true, schedule: [100, 200, 400] } : {}),
    ...(index >= 3 ? { variable: true, permanent: true } : {}),
    ...(index >= 4 ? { fixtures: faults.slice(0, 3) } : {}),
    ...(index >= 7 ? { stall: 2, turns: 5 } : {}),
    ...(index >= 6 ? { profile: "autonomous" as const, guard: true, scoped: true } : {}),
  };
}

const command = "node acceptance/check.mjs";
const timeoutMs = 5000;
export function contract(d: Draft): LoopSpec {
  return {
    name: "retry-backoff",
    version: 1,
    task: { type: "function" },
    stack: { language: "javascript" },
    workspace: { dir: "app", snapshot: "none", ignore: [] },
    profile: d.profile,
    requirements: d.requirements.trim(),
    editable: d.scoped ? ["retry.mjs"] : undefined,
    driver: { uses: "mock", options: { steps: [{ files: { "retry.mjs": source("correct") } }] } },
    evaluators: [
      {
        uses: "command",
        as: "retry",
        guard: d.guard ? ["acceptance"] : [],
        expectedFailure: "expected delays " + d.schedule.join(","),
        options: { command, timeoutMs },
      },
    ],
    limits: {
      maxIterations: d.turns,
      maxStagnantIterations: d.stall,
      maxDurationMs: 60000,
      baseline: "strict",
      specGuard: "error",
      evaluatorGuard: "error",
    },
    checkValidation: d.fixtures.length ? { manifest: "checks.yaml" } : undefined,
    evaluation: { concurrency: 1 },
    observability: { observers: [] },
    success: { type: "all-pass" },
  };
}

export function check(d: Draft, name: Candidate): EvaluationResult {
  const failures = evaluate(implementation(name), d);
  const code = failures.length ? 10 : 0;
  return {
    name: "retry",
    type: "command",
    ok: true,
    passed: !failures.length,
    durationMs: 0,
    details: { command, exitCode: code, timedOut: false, durationMs: 0 },
    feedback: "`" + command + "` → exit " + code + (code ? " ✗\n\noutput:\n" + failures.join("\n") : " ✓"),
  };
}

export function validate(d: Draft) {
  const test = (name: Candidate) => {
    const r = check(d, name);
    return {
      check: "retry",
      status: r.passed ? ("passed" as const) : ("rejected" as const),
      exitCode: r.passed ? 0 : 10,
      feedback: r.feedback,
    };
  };
  const cases = d.fixtures.map((id) => {
    const checks = [test(id)];
    return { id, claim: "backoff", checks, status: classifyCounterexample(checks, ["retry"]) };
  });
  const claim = { id: "backoff", description: d.requirements, ...classifyClaim("backoff", cases) };
  const control = [test("correct")];
  return { control, cases, outcome: classifyOutcome(control, cases, [claim]) };
}

export const protectedFiles = ["acceptance/check.mjs", "acceptance/probe.mjs"];
export function readiness(d: Draft) {
  const spec = effectiveSpec(contract(d));
  const errors = policyErrors(spec, {
    files: d.guard ? protectedFiles : [],
    unguarded: d.guard ? [] : ["retry"],
    warnings: [],
  });
  const baseline = classifyBaseline(spec, [check(d, "constant")]);
  return { spec, errors, baseline };
}

export function prompt(d: Draft, turn: number) {
  const { spec, baseline } = readiness(d);
  const results = [check(d, "hardcoded")];
  return buildTurnPrompt({
    spec,
    taskType: functionTask,
    initial: functionTask.buildInitialPrompt(spec),
    iteration: turn,
    maxIterations: d.turns,
    totalUsage: {},
    elapsedMs: 0,
    guardedRels: d.guard ? protectedFiles : [],
    baseline: { ...baseline, evaluations: [check(d, "constant")] },
    feedback: buildFeedback(results, evaluateCriteria(spec.success, results), {
      diff: { files: ["retry.mjs"] },
    }),
  });
}

export function progress(d: Draft, cycle: boolean) {
  const turns: IterationReport[] = [];
  for (let i = 0; i < d.turns; i++) {
    const name = cycle && i % 2 === 0 ? "hardcoded" : "constant";
    const evaluations = [check(d, name)];
    const verdict = evaluateCriteria(contract(d).success, evaluations);
    turns.push({
      iteration: i,
      workspaceFingerprint: name,
      changed: cycle,
      agent: { ok: true },
      durationMs: 0,
      warnings: [],
      ...verdict,
      evaluations,
    });
    if (verdict.satisfied) return { turns, outcome: "success" };
    const stop = assessProgress(turns, contract(d).limits);
    if (stop) return { turns, outcome: stop.outcome };
  }
  return { turns, outcome: "max-iterations" };
}

export function tamper(d: Draft) {
  const spec = effectiveSpec(contract(d));
  return (
    integrityOutcome(spec.limits, false, d.guard) ??
    (allowed("acceptance/check.mjs", spec.editable) ? "success" : "needs-review")
  );
}

export function grade(d: Draft) {
  const { errors, baseline } = readiness(d);
  const validation = validate(d);
  const idle = progress(d, false);
  const flip = progress(d, true);
  const missed = faults.filter((f) => !d.fixtures.includes(f));
  const checks = [
    { label: "Known-good control", pass: check(d, "correct").passed, hint: "Double each delay from 100 ms." },
    ...faults.map((f) => ({
      label: names[f],
      pass: !check(d, f).passed,
      hint: {
        constant: "Assert the waits, not just the attempt count.",
        hardcoded: "Vary the starting delay.",
        permanent: "Try a non-transient error.",
        extra: "Simulate a lasting outage.",
      }[f],
    })),
    {
      label: "Fixture validation",
      pass: !missed.length && validation.outcome === "validated",
      hint: missed.length
        ? "Add fixtures for " + missed.map((f) => names[f]).join(", ")
        : "Check the control and escaped cases.",
    },
    {
      label: "Starting failure",
      pass: d.timing && baseline.status === "ready",
      hint: d.timing ? baseline.reason : "Enable the exact delay assertion.",
    },
    {
      label: "Protected acceptance files",
      pass: tamper(d) === "evaluator-tampered" && d.scoped && d.profile === "autonomous" && !errors.length,
      hint: "Choose autonomous, protect acceptance/ and limit edits to retry.mjs.",
    },
    {
      label: "Idle agent",
      pass: idle.outcome === "stalled" && idle.turns.length === 2,
      hint: "Stop after two identical turns without edits.",
    },
    {
      label: "Alternating patches",
      pass: flip.outcome === "oscillating",
      hint: "Allow four turns to reveal the A-B-A-B cycle.",
    },
    { label: "Task description", pass: !!d.requirements.trim(), hint: "Give the agent a goal." },
  ];
  return { checks, passed: checks.every((c) => c.pass) };
}

export function project(d: Draft) {
  if (!grade(d).passed) throw Error("Complete the contract before exporting");
  const { timing, schedule, variable, permanent, limit } = d;
  const files: Record<string, string> = {
    ...preparationFiles(),
    "task.loop.yaml": stringify(contract(d)),
    "checks.yaml": stringify({
      version: 1,
      name: "retry-contract",
      goal: d.requirements,
      claims: [{ id: "backoff", description: d.requirements, checks: ["retry"] }],
      checks: [{ id: "retry", command, timeoutMs, rejectExitCodes: [10] }],
      gaps: ["Tests use a fake clock. Real network timing is unverified."],
      control: { dir: "fixtures/good" },
      counterexamples: d.fixtures.map((id) => ({ id, claim: "backoff", dir: "fixtures/" + id })),
    }),
    "README.md": `# Retry workshop

The separate prepare/ folder contains a scripted CLI exercise and a browser
practice report. Run these commands from my-first-loop with a CLI that lists
prepare under --help. Inspect prepared/readiness.json before trying a fix.

    loopgen prepare prepare/issue.md --config prepare/prepare.yaml --out prepared
    loopgen verify prepared/task.loop.yaml --json
    loopgen run prepared/task.loop.yaml --report prepared/run.json
    loopgen review prepared/run.json

Your workshop draft below uses retry.mjs and a variable starting delay.
The scripted preparation example uses retry.cjs with a fixed starting delay.

With Node 20+ and the matching loopgen CLI installed, run these commands here.

    loopgen verify task.loop.yaml
    loopgen run task.loop.yaml --report run.loop.report.json
    loopgen review run.loop.report.json

The scripted mock writes a known solution in a temporary project copy. Review
the candidate path in the report. Your app directory stays unchanged.
Replace the mock driver and its steps to try another agent. Only run trusted
commands. A project copy does not sandbox host access.

Edit acceptance files in app/ and all fixtures together. Exit 10 identifies an
assertion failure. Other unexpected exit codes invalidate fixture evidence.
`,
  };
  for (const name of ["app", "correct", ...d.fixtures] as const) {
    const dir = name === "app" ? name : "fixtures/" + (name === "correct" ? "good" : name);
    files[dir + "/retry.mjs"] = source(name === "app" ? "constant" : name);
    files[dir + "/acceptance/probe.mjs"] = probeSource;
    files[dir + "/acceptance/check.mjs"] = `import { retry } from "../retry.mjs";
import { evaluate } from "./probe.mjs";
const failures = evaluate(retry, ${JSON.stringify({ timing, schedule, variable, permanent, limit })});
if (failures.length) {
  console.error(failures.join("\\n"));
  process.exitCode = 10;
}
`;
  }
  return files;
}

export function archive(d: Draft) {
  return zipSync(
    Object.fromEntries(
      Object.entries(project(d)).map(([file, text]) => ["my-first-loop/" + file, strToU8(text)]),
    ),
  );
}
