import { afterEach, describe, expect, it } from "vitest";
import { prepare } from "../../src/prepare/orchestrate";
import { parse } from "yaml";
import { mkdirSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { unzipSync } from "fflate";
import { LoopEngine } from "../../src/core/engine";
import { silentLogger } from "../../src/core/logger";
import { loadSpecFile } from "../../src/core/spec";
import { createDefaultRegistries } from "../../src/registry";
import {
  archive,
  check,
  faults,
  grade,
  prerequisites,
  progress,
  prompt,
  readiness,
  source,
  starter,
  tamper,
  validate,
  type Draft,
} from "../src/lab/model";

const completed: Draft = {
  ...starter,
  schedule: [100, 200, 400],
  timing: true,
  variable: true,
  permanent: true,
  limit: true,
  fixtures: [...faults],
  guard: true,
  scoped: true,
  profile: "autonomous",
  stall: 2,
};
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function unpack() {
  const dir = mkdtempSync(path.join(tmpdir(), "workshop-"));
  dirs.push(dir);
  const files = unzipSync(archive(completed));
  for (const [name, data] of Object.entries(files)) {
    const file = path.join(dir, name);
    expect(file.startsWith(dir + path.sep)).toBe(true);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, data);
  }
  return loadSpecFile(path.join(dir, "my-first-loop/task.loop.yaml"));
}

async function run(steps?: unknown[]) {
  const { spec, file, baseDir } = unpack();
  if (steps) spec.driver.options = { steps };
  const registries = createDefaultRegistries();
  const original = registries.drivers.get("mock");
  const prompts: string[] = [];
  registries.drivers.override({
    ...original,
    async run(invocation) {
      prompts.push(invocation.prompt);
      return original.run(invocation);
    },
  });
  const report = await new LoopEngine(registries, silentLogger).run(spec, { baseDir, specFile: file });
  if (report.candidateDir) dirs.push(report.candidateDir);
  return { report, prompts };
}

describe("workshop contract", () => {
  it("provides just the earlier work for a linked lesson", () => {
    expect(prerequisites(2)).not.toHaveProperty("variable");
    expect(validate({ ...starter, ...prerequisites(5) }).outcome).toBe("validated");
    expect(grade({ ...starter, ...prerequisites(6) }).passed).toBe(false);
  });
  it("exposes vacuity, escaped fixtures and a bad control", () => {
    expect(readiness(starter).baseline.status).toBe("already-satisfied");
    expect(validate({ ...completed, variable: false }).outcome).toBe("gaps");
    expect(validate({ ...completed, schedule: [1, 2, 3] }).outcome).toBe("error");
    expect(grade(starter).passed).toBe(false);
    expect(() => archive(starter)).toThrow();
  });
  it("requires the extra outage assertion and fixture independently", () => {
    expect(grade({ ...completed, limit: false }).passed).toBe(false);
    expect(grade({ ...completed, fixtures: faults.slice(0, 3) }).passed).toBe(false);
    expect(grade(completed).passed).toBe(true);
  });
  it("uses the exported spec and fixtures for a successful autonomous replay", async () => {
    const { report, prompts } = await run([
      { files: { "retry.mjs": source("hardcoded") } },
      { files: { "retry.mjs": source("correct") } },
    ]);
    expect(report.outcome).toBe("success");
    expect(report.baseline?.status).toBe(readiness(completed).baseline.status);
    expect(report.baseline?.evaluations[0]?.feedback).toBe(check(completed, "constant").feedback);
    expect(report.checkValidation?.outcome).toBe(validate(completed).outcome);
    expect(report.checkValidation?.counterexamples.map((c) => c.status)).toEqual(
      validate(completed).cases.map((c) => c.status),
    );
    expect(report.replay?.[0]?.passed).toBe(true);
    const normalize = (s: string) => s.replace(/Time left: \d+ ms/, "Time left: frozen");
    expect(prompts.map(normalize)).toEqual([0, 1].map((i) => normalize(prompt(completed, i))));
  });
  it("stops an edit to protected checks before evaluation", async () => {
    const { report } = await run([{ files: { "acceptance/check.mjs": "process.exit(0)" } }]);
    expect(report.outcome).toBe(tamper(completed));
    expect(report.iterations[0]?.evaluations).toEqual([]);
  });
  it.each([true, false])("matches real progress detection, cycle=%s", async (cycle) => {
    const steps = cycle
      ? Array.from({ length: 4 }, (_, i) => ({
          files: { "retry.mjs": source(i % 2 ? "constant" : "hardcoded") },
        }))
      : [];
    const { report } = await run(steps);
    const simulation = progress(completed, cycle);
    expect(report.outcome).toBe(simulation.outcome);
    expect(report.iterations.length).toBe(simulation.turns.length);
  });
});

it("prepares the downloaded example and matches the browser's escaped and caught fault", async () => {
  const { baseDir } = unpack();
  const home = path.join(baseDir, "prepare");
  const read = (name: string) => readFileSync(path.join(home, name), "utf8");
  const practice = JSON.parse(read("practice.json"));
  expect(practice.before).toMatchObject({ status: "needs-review", fault: "escaped" });
  expect(practice.after).toMatchObject({ status: "ready", fault: "caught" });
  expect(practice.broken).toMatchObject({ status: "error", code: 127 });
  const data = parse(read("prepare.yaml"));
  const result = await prepare({
    ...data, issue: read("issue.md"), outputDir: path.join(baseDir, "prepared"),
    sourceDir: path.join(home, data.sourceDir), controlDir: path.join(home, data.controlDir),
    runnerFile: path.join(home, data.runnerFile),
  });
  expect(result.status, result.reason).toBe(practice.after.status);
  expect(result.rounds[0]?.decision.gaps).toEqual(["unwanted-wait"]);
  expect(result.validation?.attempts[0]?.report?.checkValidation?.counterexamples
    .find(c => c.id === "unwanted-wait")?.status).toBe(practice.after.fault);
});
