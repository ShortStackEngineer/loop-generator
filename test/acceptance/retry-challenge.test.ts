import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import type { LoopReport } from "../../src/core/engine";

it("graduates the verifier's discovery into a validated autonomous regression", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const temp = mkdtempSync(path.join(tmpdir(), "retry-challenge-"));
  const cwd = path.join(temp, "project");
  const cli = path.join(root, "dist/cli/index.js");
  const spec = "task.loop.yaml";
  const candidates: string[] = [];
  function execute(args: string[], dir = cwd, ok = true) {
    const result = spawnSync(process.execPath, args, { cwd: dir, encoding: "utf8" });
    const output = result.stdout + result.stderr;
    expect(result.error).toBeUndefined();
    expect(result.status === 0, output).toBe(ok);
    return output;
  }
  function run(report: string) {
    execute([cli, "run", spec, "--report", report]);
    const result: LoopReport = JSON.parse(readFileSync(path.join(cwd, report), "utf8"));
    if (result.candidateDir) candidates.push(result.candidateDir);
    return result;
  }
  try {
    execute([path.join(root, "examples/retry-challenge/setup.mjs"), cwd], temp);
    execute([cli, "verify", spec]);
    const before = run("run.json");
    expect(before.challenge?.rounds.map(r => [r.status, r.exitCode])).toEqual([
      ["falsified", 10], ["survived", 0],
    ]);
    expect(before.challenge?.rounds[0]?.feedback).toContain("Expected error 4, caught 1");
    expect(before.iterations[0]?.evaluations[0]?.passed).toBe(true);
    const promote = [cli, "promote", "run.json", "--round", "0", "--name", "last", "--to", "app/test", "--spec", spec];
    execute([...promote, "--dry-run"]);
    execute(promote);
    expect(execute([cli, "verify", spec], cwd, false)).toContain("Unvalidated checks: promoted-last-r0");
    execute(["bind.mjs"]);
    execute([cli, "verify", spec]);
    const after = run("strengthened.json");
    expect(after.checkValidation?.counterexamples).toContainEqual(expect.objectContaining({ id: "first", status: "caught" }));
    expect(after.iterations[0]?.evaluations.map(e => [e.name, e.passed])).toEqual([
      ["retry", true], ["promoted-last-r0", false],
    ]);
    expect(after.challenge?.rounds).toMatchObject([{ iteration: 1, status: "survived", exitCode: 0 }]);
    expect(after.success).toBe(true);
  } finally {
    for (const dir of [temp, ...candidates]) rmSync(dir, { recursive: true, force: true });
  }
});
