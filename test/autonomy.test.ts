import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { LoopEngine } from "../src/core/engine";
import { silentLogger } from "../src/core/logger";
import { loadSpecFile, parseSpec } from "../src/core/spec";
import { createDefaultRegistries } from "../src/registry";
import { verifySpec } from "../src/generate";
import { buildFeedback } from "../src/core/feedback";
import { augmentPromptWithStructuredFeedback } from "../src/drivers/structured-feedback";

let dir: string;
const engine = new LoopEngine(createDefaultRegistries(), silentLogger);
beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), "loopgen-autonomy-")); });
afterEach(() => rmSync(dir, {recursive: true, force: true}));

function spec(command: string, steps: unknown[] = [], limits = {}) {
  return parseSpec({
    name: "probe", driver: {uses: "mock", options: {steps}}, requirements: "Write the correct result",
    evaluators: [{uses: "command", as: "target", options: {command}}], limits,
  });
}
describe("readiness", () => {
  it("evaluates the actual success rule even with an unrelated failure", async () => {
    const s = spec("true");
    s.evaluators.push({uses: "command", as: "other", options: {command: "false"}});
    s.success = {type: "pass", evaluators: ["target"]};
    const result = await verifySpec(s, {workdir: dir});
    expect(result.ok).toBe(false);
    expect(result.red.status).toBe("already-satisfied");
  });

  it("rejects a timeout and a diagnostic mismatch without spending a turn", async () => {
    const s = spec("sleep 1");
    s.evaluators[0]!.options.timeoutMs = 20;
    expect((await verifySpec(s, {workdir: dir})).red.status).toBe("broken");
    s.evaluators[0]!.options = {command: "echo different; exit 1"};
    s.evaluators[0]!.expectedFailure = "target diagnostic";
    const r = await engine.run(s, {baseDir: dir});
    expect(r.outcome).toBe("invalid-baseline");
    expect(r.baseline?.status).toBe("inconclusive");
    expect(r.iterations).toEqual([]);
  });

  it("separates evaluator writes from a no-op turn", async () => {
    const r = await engine.run(spec("test -e state || (touch state; exit 1)"), {baseDir: dir});
    expect(r.outcome).toBe("verification-inconclusive");
    expect(r.changedFiles).toEqual([]);
    expect(r.evaluatorChanges).toEqual(["state"]);
    expect(r.iterations[0]?.changed).toBe(false);
  });

  it("stops before executing a check after spec deletion", async () => {
    const specFile = path.join(dir, "task.yaml");
    writeFileSync(specFile, "original");
    const r = await engine.run(spec("touch ran", [{deleteFiles: ["task.yaml"]}], {baseline: false}), {baseDir: dir, specFile});
    expect(r.outcome).toBe("spec-tampered");
    expect(existsSync(path.join(dir, "ran"))).toBe(false);
  });

  it("reports absent guard coverage", async () => {
    const s = spec("false");
    s.evaluators[0]!.guard = ["missing"];
    const r = await engine.run(s, {baseDir: dir, verifyOnly: true});
    expect(r.integrity?.unguarded).toEqual(["target"]);
    expect(r.integrity?.warnings.join(" ")).toContain("missing");
    expect(existsSync(path.join(dir, ".loopgen"))).toBe(false);
  });
});

describe("bounded delegation", () => {
  it("distinguishes progress, stalls and cycles", async () => {
    const run = (values: string[]) => engine.run(spec("false", values.map(v => ({files: {x: v}})),
      {maxStagnantIterations: 2, maxIterations: 4}), {baseDir: dir});
    expect((await run(["a","b","c","d"])).outcome).toBe("max-iterations");
    expect((await run(["x"])).outcome).toBe("stalled");
    expect((await run(["a","b","a","b"])).outcome).toBe("oscillating");
  });
  it("reports blockers and out-of-scope changes", async () => {
    const r = await engine.run(spec("false", [{summary: "BLOCKED: Which format?"}]), {baseDir: dir});
    expect(r.outcome).toBe("blocked");
    expect(r.handoff?.next).toBe("Which format?");
    const s = spec("test -e other", [{files: {other: "x"}}]);
    s.editable = ["src"];
    expect((await engine.run(s, {baseDir: dir})).outcome).toBe("needs-review");
  });
  it("prioritizes regressions and bounds the combined feedback", () => {
    const first = {name: "old", type: "test", passed: false, ok: true, feedback: "x".repeat(5000), durationMs: 0};
    const next = {...first, name: "new", feedback: "recent"};
    const fb = buildFeedback([first, next], {satisfied: false, reason: "failed"},
      {previous: [{...next, passed: true}], maxChars: 512});
    expect(fb.text).toContain("Regression: new");
    expect(augmentPromptWithStructuredFeedback(fb.text, fb).length).toBeLessThanOrEqual(512);
    expect(fb.evaluations[0]?.feedback).toHaveLength(5000);
  });
  it("catches the calendar race after the primary check passes and replays the fix", async () => {
    const {spec: s, baseDir, file} = loadSpecFile("examples/calendar/calendar.loop.yaml");
    const r = await engine.run(s, {baseDir, specFile: file});
    try {
      expect(r.outcome).toBe("success");
      expect(r.iterations).toMatchObject([
        {satisfied: false, evaluations: [{name: "calendar", passed: true}]},
        {satisfied: true, evaluations: [{name: "calendar", passed: true}]},
      ]);
      expect(r.challenge?.rounds).toMatchObject([
        {status: "falsified", exitCode: 10, feedback: expect.stringContaining('got [["Mon",[12]],["Mon",[11,12]]]')},
        {status: "survived", exitCode: 0},
      ]);
      expect(r.replay?.[0]?.passed).toBe(true);
      expect(r.changedFiles).toEqual(["calendar.cjs"]);
    } finally {
      if (r.candidateDir) rmSync(r.candidateDir, {recursive: true, force: true});
    }
  });
  it("verifies and replays a scoped patch without modifying the source", async () => {
    const {spec: s, baseDir, file} = loadSpecFile("examples/retry/retry.loop.yaml");
    const source = path.join(baseDir, "app/retry.cjs");
    const before = readFileSync(source, "utf8");
    const r = await engine.run(s, {baseDir, specFile: file});
    try {
      expect(r.outcome).toBe("success");
      expect(r.replay?.[0]?.passed).toBe(true);
      expect(r.changedFiles).toEqual(["retry.cjs"]);
      expect(readFileSync(source, "utf8")).toBe(before);
      expect(readFileSync(path.join(r.candidateDir!, "retry.cjs"), "utf8")).not.toBe(before);
    } finally {
      if (r.candidateDir) rmSync(r.candidateDir, {recursive: true, force: true});
    }
  });
});

it("honors a duration signal during baseline", async () => {
  const s = spec("sleep 1", [], {maxDurationMs: 60});
  s.evaluators[0]!.options.timeoutMs = 5000;
  const r = await engine.run(s, {baseDir: dir});
  expect(r.outcome).toBe("budget-exceeded");
  expect(r.iterations).toHaveLength(0);
});

it("requires supervised regression checks to start green", async () => {
  const s = spec("echo missing; exit 1");
  s.profile = "supervised";
  s.evaluators[0]!.expectedFailure = "missing";
  s.evaluators.push({uses: "command", as: "regression", options: {command: "false"}});
  const r = await engine.run(s, {baseDir: dir, baseline: false});
  expect(r.outcome).toBe("invalid-baseline");
  expect(r.reason).toContain("regression");
});

it("declines autonomous runs without scope, fixtures and protected inputs", async () => {
  const s = spec("false");
  s.profile = "autonomous";
  const r = await engine.run(s, {baseDir: dir, verifyOnly: true});
  expect(r.outcome).toBe("preflight-failed");
  expect(r.reason).toContain("editable");
  expect(r.reason).toContain("manifest");
  expect(r.reason).toContain("Unguarded");
});

it("stops on repeated driver errors", async () => {
  const registries = createDefaultRegistries();
  registries.drivers.override({name: "mock", async run() { throw Error("offline"); }});
  const r = await new LoopEngine(registries, silentLogger).run(spec("false", [], {maxDriverErrors: 2}), {baseDir: dir});
  expect(r.outcome).toBe("environment-error");
  expect(r.reason).toBe("offline");
  expect(r.iterations).toHaveLength(2);
});
