import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

// Black-box CLI contract for challenge isolation and timeout hardening.
const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../dist/cli/index.js");
let root: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "loopgen-challenge-hardening-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function runSpec(specObj: Record<string, unknown>) {
  const specFile = path.join(root, "task.loop.yaml");
  const reportFile = path.join(root, "report.json");
  writeFileSync(specFile, JSON.stringify(specObj, null, 2));
  const result = spawnSync(process.execPath, [cli, "run", specFile, "--report", reportFile], {
    cwd: root,
    encoding: "utf8",
    timeout: 30000,
  });
  let report: any;
  try {
    report = JSON.parse(readFileSync(reportFile, "utf8"));
  } catch {
    /* absent on invalid spec */
  }
  return { code: result.status, output: result.stdout + result.stderr, report };
}

describe("challenge isolation and timeout hardening CLI acceptance", () => {
  it("evaluates partial changes and continues to iteration 2 when iterationTimeoutMs aborts the driver in supervised mode", () => {
    const workdir = path.join(root, "timeout-proj");
    mkdirSync(workdir, { recursive: true });
    writeFileSync(path.join(workdir, "answer.txt"), "0\n");
    writeFileSync(
      path.join(workdir, "check.cjs"),
      [
        "const v = require('fs').readFileSync('answer.txt', 'utf8').trim();",
        "if (v !== '42') { console.error('EXPECTED_42 got ' + v); process.exit(1); }",
      ].join("\n") + "\n",
    );

    const spec = {
      version: 1,
      name: "driver-timeout-recovery",
      profile: "supervised",
      workspace: { dir: workdir },
      requirements: "Write 42 to answer.txt",
      driver: {
        uses: "mock",
        options: {
          steps: [
            // Iteration 0: writes partial progress then hangs past iterationTimeoutMs (250ms).
            {
              files: { "answer.txt": "21\n" },
              run: "node -e \"setTimeout(() => {}, 5000)\"",
              summary: "partial work",
            },
            // Iteration 1: completes the work cleanly.
            {
              files: { "answer.txt": "42\n" },
              summary: "finished 42",
            },
          ],
        },
      },
      evaluators: [
        {
          uses: "command",
          as: "check",
          expectedFailure: "EXPECTED_42",
          options: { command: "node check.cjs", timeoutMs: 5000 },
          guard: ["check.cjs"],
        },
      ],
      success: { type: "all-pass" },
      limits: {
        maxIterations: 2,
        iterationTimeoutMs: 250,
        maxDriverErrors: 2,
        baseline: "strict",
        specGuard: "error",
        evaluatorGuard: "error",
      },
    };

    const res = runSpec(spec);
    expect(res.code, res.output).toBe(0);
    expect(res.report?.outcome).toBe("success");
    expect(res.report?.iterations).toHaveLength(2);
    // Iteration 0's evaluator must have ACTUALLY RUN (ok: true, passed: false) rather than aborted before start!
    expect(res.report.iterations[0].evaluations[0]).toMatchObject({ ok: true, passed: false });
    expect(res.report.iterations[0].warnings.some((w: string) => /timed out/i.test(w))).toBe(true);
    expect(res.report.iterations[1].evaluations[0]).toMatchObject({ ok: true, passed: true });
  });

  it("allows challenge.ignore to skip symlinked tool directories while keeping default symlink rejection intact", () => {
    const workdir = path.join(root, "symlink-proj");
    mkdirSync(path.join(workdir, ".agents/skills"), { recursive: true });
    mkdirSync(path.join(workdir, ".claude"), { recursive: true });
    writeFileSync(path.join(workdir, ".agents/skills/README.md"), "skill");
    symlinkSync(path.join(workdir, ".agents/skills"), path.join(workdir, ".claude/skills"));
    writeFileSync(path.join(workdir, "answer.txt"), "0\n");
    writeFileSync(
      path.join(workdir, "primary.cjs"),
      "process.exit(require('fs').readFileSync('answer.txt','utf8').trim() !== '0' ? 0 : 1);\n",
    );

    const makeSpec = (ignore?: string[]) => ({
      version: 1,
      name: "symlink-ignore",
      workspace: { dir: workdir },
      requirements: "Write 42 to answer.txt",
      driver: {
        uses: "mock",
        options: { steps: [{ files: { "answer.txt": "41\n" } }] },
      },
      evaluators: [
        { uses: "command", as: "primary", options: { command: "node primary.cjs", timeoutMs: 5000 }, guard: ["primary.cjs"] },
      ],
      limits: { maxIterations: 2, baseline: "strict" },
      challenge: {
        driver: {
          uses: "mock",
          options: {
            steps: [
              {
                files: {
                  ".loopgen/challenges/probe.cjs":
                    "if (require('fs').readFileSync('answer.txt','utf8').trim() !== '42') process.exit(10);\n",
                },
              },
            ],
          },
        },
        command: "node .loopgen/challenges/probe.cjs",
        rejectExitCodes: [10],
        onFalsified: "fail",
        timeoutMs: 5000,
        ...(ignore ? { ignore } : {}),
      },
    });

    // Without ignore: strict default still rejects symlink as verification-inconclusive.
    const withoutIgnore = runSpec(makeSpec());
    expect(withoutIgnore.report?.outcome).toBe("verification-inconclusive");

    // Reset workspace and run WITH ignore: [".claude"] -> cleanly falsifies!
    writeFileSync(path.join(workdir, "answer.txt"), "0\n");
    const withIgnore = runSpec(makeSpec([".claude"]));
    expect(withIgnore.code, withIgnore.output).not.toBe(0);
    expect(withIgnore.report?.outcome).toBe("falsified");
    expect(withIgnore.report?.challenge?.rounds?.[0]).toMatchObject({ status: "falsified", exitCode: 10 });
  });

  it("supports challenge.nodeModules='symlink' so ESM probes can import workspace packages without false unsafe-file errors", () => {
    const workdir = path.join(root, "esm-proj");
    mkdirSync(path.join(workdir, "node_modules/fake-pkg"), { recursive: true });
    writeFileSync(
      path.join(workdir, "node_modules/fake-pkg/package.json"),
      JSON.stringify({ name: "fake-pkg", type: "module", main: "index.mjs" }),
    );
    writeFileSync(path.join(workdir, "node_modules/fake-pkg/index.mjs"), "export const EXPECTED = '42';\n");
    writeFileSync(path.join(workdir, "answer.txt"), "0\n");
    writeFileSync(
      path.join(workdir, "primary.cjs"),
      "process.exit(require('fs').readFileSync('answer.txt','utf8').trim() !== '0' ? 0 : 1);\n",
    );

    const probeMjs = [
      "import { readFileSync } from 'node:fs';",
      "import { EXPECTED } from 'fake-pkg';",
      "if (readFileSync('answer.txt', 'utf8').trim() !== EXPECTED) { console.error('mismatch'); process.exit(10); }",
    ].join("\n") + "\n";

    // 1. Buggy candidate -> ESM probe resolves fake-pkg and falsifies cleanly!
    const falsifySpec = {
      version: 1,
      name: "esm-challenge-falsify",
      workspace: { dir: workdir },
      requirements: "Write 42 to answer.txt",
      driver: {
        uses: "mock",
        options: {
          steps: [
            { files: { "answer.txt": "41\n" } },
            { files: { "answer.txt": "42\n" } },
          ],
        },
      },
      evaluators: [
        { uses: "command", as: "primary", options: { command: "node primary.cjs", timeoutMs: 5000 }, guard: ["primary.cjs"] },
      ],
      limits: { maxIterations: 2, baseline: "strict" },
      challenge: {
        driver: {
          uses: "mock",
          options: {
            steps: [
              { files: { ".loopgen/challenges/probe.mjs": probeMjs } },
              { files: { ".loopgen/challenges/probe.mjs": probeMjs } },
            ],
          },
        },
        command: "node .loopgen/challenges/probe.mjs",
        rejectExitCodes: [10],
        onFalsified: "retry",
        nodeModules: "symlink",
        timeoutMs: 5000,
      },
    };

    const res = runSpec(falsifySpec);
    expect(res.code, res.output).toBe(0);
    expect(res.report?.outcome).toBe("success");
    expect(res.report?.challenge?.status).toBe("survived");
    expect(res.report?.challenge?.rounds).toHaveLength(2);
    expect(res.report.challenge.rounds[0]).toMatchObject({ status: "falsified", exitCode: 10 });
    expect(res.report.challenge.rounds[1]).toMatchObject({ status: "survived", exitCode: 0 });
  });

  it("rejects invalid challenge.ignore paths and invalid challenge.nodeModules values", () => {
    const workdir = path.join(root, "invalid-proj");
    mkdirSync(workdir, { recursive: true });
    writeFileSync(path.join(workdir, "a.txt"), "0");
    const base = {
      version: 1,
      name: "bad-challenge-opts",
      workspace: { dir: workdir },
      requirements: "x",
      driver: { uses: "mock", options: {} },
      evaluators: [{ uses: "command", as: "c", options: { command: "node -e \"process.exit(1)\"" } }],
    };

    const badIgnore = runSpec({
      ...base,
      challenge: { driver: { uses: "mock" }, command: "node p.cjs", ignore: ["../escape"] },
    });
    expect(badIgnore.code).not.toBe(0);
    expect(badIgnore.report).toBeUndefined();
    expect(badIgnore.output).toMatch(/Invalid loop spec/i);

    const badNodeModules = runSpec({
      ...base,
      challenge: { driver: { uses: "mock" }, command: "node p.cjs", nodeModules: "copy-everything" },
    });
    expect(badNodeModules.code).not.toBe(0);
    expect(badNodeModules.report).toBeUndefined();
    expect(badNodeModules.output).toMatch(/Invalid loop spec/i);
  });
});
