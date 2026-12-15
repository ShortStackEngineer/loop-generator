import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { unzipSync } from "fflate";
import { expect, it } from "vitest";
import { LoopEngine } from "../../src/core/engine";
import { silentLogger } from "../../src/core/logger";
import { loadSpecFile } from "../../src/core/spec";
import { createDefaultRegistries } from "../../src/registry";
import { promoteFromReportFile } from "../../src/promote";
import { challengeArchive, observe, sources } from "../src/lab/challenge";

it("distinguishes survival, rejection and a mismatched rejection code", () => {
  expect(observe("first", false)).toMatchObject({ status: "passed", delays: [100, 200, 400] });
  expect(observe("first", true, 1)).toMatchObject({ status: "error", code: 10 });
  expect(observe("first", true)).toMatchObject({ status: "rejected", attempt: 1 });
  expect(observe("fixed", true)).toMatchObject({ status: "passed", attempt: 4 });
});

it("matches both ZIP projects to actual challenge rounds, CLI promotion logic and fixture evidence", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "lesson-nine-"));
  const candidates: string[] = [];
  const specPath = (name: string) => path.join(root, name, "task.loop.yaml");
  async function run(name: string) {
    const { file, spec, baseDir } = loadSpecFile(specPath(name));
    const report = await new LoopEngine(createDefaultRegistries(), silentLogger).run(spec, { baseDir, specFile: file });
    if (report.candidateDir) candidates.push(report.candidateDir);
    expect(report.outcome, report.reason).toBe("success");
    return report;
  }
  try {
    for (const [name, data] of Object.entries(unzipSync(challengeArchive()))) {
      const dest = path.join(root, name);
      expect(dest.startsWith(root + path.sep)).toBe(true);
      mkdirSync(path.dirname(dest), { recursive: true });
      writeFileSync(dest, data);
    }
    const discovery = await run("discovery");
    const rejected = observe("first", true);
    expect(discovery.challenge?.rounds).toMatchObject([
      { status: "falsified", exitCode: rejected.code, feedback: expect.stringContaining(rejected.failures[0]!),
        artifacts: [{ content: sources["probe.mjs"] }] },
      { status: "survived", exitCode: observe("fixed", true).code },
    ]);
    const json = path.join(root, "run.json");
    writeFileSync(json, JSON.stringify(discovery));
    promoteFromReportFile(json, {
      round: 0, name: "last", cwd: path.join(root, "discovery"), to: "app/test", specFile: "task.loop.yaml",
    });
    expect(loadSpecFile(specPath("strengthened")).spec).toEqual(loadSpecFile(specPath("discovery")).spec);
    const after = await run("strengthened");
    expect(after.checkValidation?.counterexamples).toContainEqual(expect.objectContaining({ id: "first", status: "caught" }));
    expect(after.iterations[0]?.evaluations.map(e => e.passed)).toEqual([true, false]);
    expect(after.challenge?.rounds).toMatchObject([{ iteration: 1, status: "survived" }]);
  } finally {
    for (const dir of [root, ...candidates]) rmSync(dir, { recursive: true, force: true });
  }
}, 20000);
