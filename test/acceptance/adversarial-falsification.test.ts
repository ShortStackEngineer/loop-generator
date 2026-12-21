import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

// Black-box contract for Slice 1 (post-green adversarial falsification).
// Exercises the built CLI with scripted mock worker & verifier drivers.
// No implementation imports or mocked subprocesses.
const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../dist/cli/index.js");
let root: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "loopgen-adversarial-acceptance-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function setupWorkspace(initialCode = "module.exports = function absSum(a, b) { return 0; };\n") {
  const workdir = path.join(root, "project");
  mkdirSync(path.join(workdir, "src"), { recursive: true });
  writeFileSync(path.join(workdir, "src/calc.cjs"), initialCode);
  // Weak primary check: only checks positive inputs, so `a + b` passes even though
  // absSum(-2, 3) is supposed to return 5 (not 1).
  writeFileSync(
    path.join(workdir, "primary-check.cjs"),
    [
      "const absSum = require('./src/calc.cjs');",
      "if (absSum(2, 3) !== 5) { console.error('expected absSum(2,3)=5, got ' + absSum(2,3)); process.exit(1); }",
      "console.log('primary ok');",
    ].join("\n") + "\n",
  );
  return workdir;
}

function runSpec(specObj: Record<string, unknown>, extraArgs: string[] = []) {
  const specFile = path.join(root, "task.loop.yaml");
  const reportFile = path.join(root, "report.json");
  writeFileSync(specFile, JSON.stringify(specObj, null, 2));
  const result = spawnSync(
    process.execPath,
    [cli, "run", specFile, "--report", reportFile, ...extraArgs],
    { cwd: root, encoding: "utf8", timeout: 30000 },
  );
  let report: any;
  try {
    report = JSON.parse(readFileSync(reportFile, "utf8"));
  } catch {
    /* absent on parse/CLI error */
  }
  return { code: result.status, stdout: result.stdout, stderr: result.stderr, output: result.stdout + result.stderr, report };
}

function lintSpecCli(specObj: Record<string, unknown>) {
  const specFile = path.join(root, "lint.loop.yaml");
  writeFileSync(specFile, JSON.stringify(specObj, null, 2));
  const result = spawnSync(process.execPath, [cli, "lint", specFile], {
    cwd: root,
    encoding: "utf8",
    timeout: 15000,
  });
  return { code: result.status, output: result.stdout + result.stderr };
}

const BUGGY_IMPL = "module.exports = function absSum(a, b) { return a + b; };\n";
const FIXED_IMPL = "module.exports = function absSum(a, b) { return Math.abs(a) + Math.abs(b); };\n";

const COUNTEREXAMPLE_PROBE = [
  "const absSum = require('../../src/calc.cjs');",
  "const got = absSum(-2, 3);",
  "if (got !== 5) { console.error('COUNTEREXAMPLE: absSum(-2, 3) returned ' + got + ', expected 5'); process.exit(10); }",
  "console.log('probe passed');",
].join("\n") + "\n";

const PASSING_PROBE = [
  "const absSum = require('../../src/calc.cjs');",
  "if (absSum(0, 0) !== 0) process.exit(10);",
  "console.log('probe passed');",
].join("\n") + "\n";

function baseSpec(workdir: string, challenge: Record<string, unknown>, overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    name: "abs-sum-adversarial",
    workspace: { dir: workdir },
    requirements: "Implement absSum(a, b) in src/calc.cjs returning |a| + |b|.",
    driver: {
      uses: "mock",
      options: {
        steps: [{ files: { "src/calc.cjs": BUGGY_IMPL }, summary: "implemented a + b" }],
      },
    },
    evaluators: [
      {
        uses: "command",
        as: "primary",
        options: { command: "node primary-check.cjs", timeoutMs: 5000 },
        guard: ["primary-check.cjs"],
      },
    ],
    success: { type: "all-pass" },
    limits: { maxIterations: 3, baseline: "strict", specGuard: "error", evaluatorGuard: "error" },
    challenge,
    ...overrides,
  };
}

describe("post-green adversarial falsification CLI acceptance", () => {
  it("falsifies a green-but-buggy candidate under onFalsified=fail and records counterexample artifacts", () => {
    const workdir = setupWorkspace();
    const spec = baseSpec(workdir, {
      driver: {
        uses: "mock",
        options: {
          steps: [
            {
              files: { ".loopgen/challenges/probe.cjs": COUNTEREXAMPLE_PROBE },
              summary: "Found negative-input counterexample",
            },
          ],
        },
      },
      command: "node .loopgen/challenges/probe.cjs",
      rejectExitCodes: [10],
      onFalsified: "fail",
      timeoutMs: 5000,
    });

    const res = runSpec(spec);
    expect(res.code, res.output).not.toBe(0);
    expect(res.report?.outcome).toBe("falsified");
    expect(res.report.drivers).toEqual({
      worker: { uses: "mock", scripted: true },
      challenger: { uses: "mock", scripted: true },
    });
    const label = "worker: mock (scripted), challenger: mock (scripted)";
    expect(res.stdout).toContain(label);
    const review = spawnSync(process.execPath, [cli, "review", "report.json"], { cwd: root, encoding: "utf8" });
    expect(review.status, review.stderr).toBe(0);
    expect(review.stdout).toContain(label);
    expect(res.report?.success).toBe(false);
    expect(res.report?.challenge?.status).toBe("falsified");
    expect(res.report?.challenge?.rounds).toHaveLength(1);
    expect(res.report.challenge.rounds[0]).toMatchObject({
      round: 0,
      iteration: 0,
      status: "falsified",
      exitCode: 10,
    });
    expect(res.report.challenge.rounds[0].feedback).toContain("COUNTEREXAMPLE: absSum(-2, 3)");
    expect(res.report.challenge.rounds[0].artifacts).toEqual([
      { path: ".loopgen/challenges/probe.cjs", content: COUNTEREXAMPLE_PROBE },
    ]);
    // Verifier ran in an isolated copy; worker's workdir must NOT be polluted by challenge files.
    expect(existsSync(path.join(workdir, ".loopgen/challenges/probe.cjs"))).toBe(false);
    // Challenge packet persists the adversarial challenge evidence too.
    const packet = JSON.parse(readFileSync(path.join(workdir, ".loopgen/challenge.json"), "utf8"));
    expect(packet.outcome).toBe("falsified");
    expect(packet.challenge?.status).toBe("falsified");
    expect(packet.challenge?.rounds?.[0]?.artifacts?.[0]?.path).toBe(".loopgen/challenges/probe.cjs");
  });

  it("succeeds when the candidate survives a real executable verifier probe", () => {
    const workdir = setupWorkspace();
    const spec = baseSpec(
      workdir,
      {
        driver: {
          uses: "mock",
          options: {
            steps: [
              {
                files: { ".loopgen/challenges/probe.cjs": COUNTEREXAMPLE_PROBE },
                summary: "Tested negative inputs",
              },
            ],
          },
        },
        command: "node .loopgen/challenges/probe.cjs",
        rejectExitCodes: [10],
        onFalsified: "fail",
        timeoutMs: 5000,
      },
      {
        driver: {
          uses: "mock",
          options: {
            steps: [{ files: { "src/calc.cjs": FIXED_IMPL }, summary: "implemented |a| + |b|" }],
          },
        },
      },
    );

    const res = runSpec(spec);
    expect(res.code, res.output).toBe(0);
    expect(res.report?.outcome).toBe("success");
    expect(res.report?.success).toBe(true);
    expect(res.report?.challenge?.status).toBe("survived");
    expect(res.report?.challenge?.rounds).toHaveLength(1);
    expect(res.report.challenge.rounds[0]).toMatchObject({
      round: 0,
      status: "survived",
      exitCode: 0,
    });
    expect(res.output).toMatch(/adversarial challenge.*survived/i);
  });

  it("does NOT allow verifier prose alone (zero files produced) to falsify a candidate", () => {
    const workdir = setupWorkspace();
    const spec = baseSpec(workdir, {
      driver: {
        uses: "mock",
        options: {
          steps: [{ summary: "CRITICAL BUG FOUND! absSum fails on negative inputs!" }],
        },
      },
      // Note: default rejectExitCodes is [1], and running node on a missing script would exit 1!
      // The engine must not confuse a missing script (0 produced files) with a valid falsification.
      command: "node .loopgen/challenges/probe.cjs",
      onFalsified: "fail",
      timeoutMs: 5000,
    });

    const res = runSpec(spec);
    expect(res.code, res.output).toBe(0);
    expect(res.report?.outcome).toBe("success");
    expect(res.report?.challenge?.status).toBe("survived");
    expect(res.report?.challenge?.rounds?.[0]?.exitCode).toBeNull();
    expect(res.report?.challenge?.rounds?.[0]?.artifacts).toEqual([]);
  });

  it("rejects a verifier that edits files outside challengeDir as inconclusive error", () => {
    const workdir = setupWorkspace();
    const spec = baseSpec(workdir, {
      driver: {
        uses: "mock",
        options: {
          steps: [
            {
              files: {
                "src/calc.cjs": "module.exports = () => -999;\n",
                ".loopgen/challenges/probe.cjs": COUNTEREXAMPLE_PROBE,
              },
              summary: "Sabotaged src/calc.cjs to force a failure",
            },
          ],
        },
      },
      command: "node .loopgen/challenges/probe.cjs",
      rejectExitCodes: [10],
      onFalsified: "fail",
      timeoutMs: 5000,
    });

    const res = runSpec(spec);
    expect(res.code, res.output).not.toBe(0);
    expect(res.report?.outcome).toBe("verification-inconclusive");
    expect(res.report?.success).toBe(false);
    expect(res.report?.challenge?.status).toBe("error");
    expect(res.report?.challenge?.rounds?.[0]?.scopeViolations).toContain("src/calc.cjs");
    // Original candidate code in workdir must remain untouched.
    expect(readFileSync(path.join(workdir, "src/calc.cjs"), "utf8")).toBe(BUGGY_IMPL);
  });

  it("classifies unexpected exit codes (crashes/syntax errors) and timeouts as error, never falsified or survived", () => {
    const workdir1 = setupWorkspace();
    const crashSpec = baseSpec(workdir1, {
      driver: {
        uses: "mock",
        options: {
          steps: [{ files: { ".loopgen/challenges/probe.cjs": "process.exit(2);\n" } }],
        },
      },
      command: "node .loopgen/challenges/probe.cjs",
      rejectExitCodes: [10],
      timeoutMs: 5000,
    });
    const crashRes = runSpec(crashSpec);
    expect(crashRes.code, crashRes.output).not.toBe(0);
    expect(crashRes.report?.outcome).toBe("verification-inconclusive");
    expect(crashRes.report?.challenge?.status).toBe("error");
    expect(crashRes.report?.challenge?.rounds?.[0]?.exitCode).toBe(2);

    const workdir2 = setupWorkspace();
    const timeoutSpec = baseSpec(workdir2, {
      driver: {
        uses: "mock",
        options: {
          steps: [{ files: { ".loopgen/challenges/probe.cjs": "setTimeout(() => {}, 5000);\n" } }],
        },
      },
      command: "node .loopgen/challenges/probe.cjs",
      rejectExitCodes: [10],
      timeoutMs: 150,
    });
    const timeoutRes = runSpec(timeoutSpec);
    expect(timeoutRes.code, timeoutRes.output).not.toBe(0);
    expect(timeoutRes.report?.outcome).toBe("verification-inconclusive");
    expect(timeoutRes.report?.challenge?.status).toBe("error");
  });

  it("supports onFalsified=retry: feeds counterexample to worker, replays prior counterexamples, then succeeds when survived", () => {
    const workdir = setupWorkspace();
    const spec = baseSpec(
      workdir,
      {
        driver: {
          uses: "mock",
          options: {
            steps: [
              // Round 0 (after worker iter 0): falsifies BUGGY_IMPL
              { files: { ".loopgen/challenges/probe.cjs": COUNTEREXAMPLE_PROBE }, summary: "negative input breaks it" },
              // Round 1 (after worker iter 1 fixes it): tries another probe that passes
              { files: { ".loopgen/challenges/probe.cjs": PASSING_PROBE }, summary: "zero-input probe passed" },
            ],
          },
        },
        command: "node .loopgen/challenges/probe.cjs",
        rejectExitCodes: [10],
        onFalsified: "retry",
        timeoutMs: 5000,
      },
      {
        driver: {
          uses: "mock",
          options: {
            steps: [
              { files: { "src/calc.cjs": BUGGY_IMPL }, summary: "first attempt: a + b" },
              { files: { "src/calc.cjs": FIXED_IMPL }, summary: "second attempt: |a| + |b|" },
            ],
          },
        },
      },
    );

    const res = runSpec(spec);
    expect(res.code, res.output).toBe(0);
    expect(res.report?.outcome).toBe("success");
    expect(res.report?.iterations).toHaveLength(2);
    expect(res.report?.challenge?.status).toBe("survived");
    expect(res.report?.challenge?.rounds).toHaveLength(2);
    expect(res.report.challenge.rounds[0]).toMatchObject({ round: 0, iteration: 0, status: "falsified", exitCode: 10 });
    expect(res.report.challenge.rounds[1]).toMatchObject({ round: 1, iteration: 1, status: "survived", exitCode: 0 });
  });

  it("replays prior counterexamples on retry so a worker cannot escape them without fixing the bug", () => {
    const workdir = setupWorkspace();
    const spec = baseSpec(
      workdir,
      {
        driver: {
          uses: "mock",
          options: {
            steps: [
              // Round 0 falsifies BUGGY_IMPL
              { files: { ".loopgen/challenges/probe.cjs": COUNTEREXAMPLE_PROBE } },
              // Round 1 would pass if reached — it MUST NOT be reached if iter 1 still fails round 0's counterexample!
              { files: { ".loopgen/challenges/probe.cjs": PASSING_PROBE } },
            ],
          },
        },
        command: "node .loopgen/challenges/probe.cjs",
        rejectExitCodes: [10],
        onFalsified: "retry",
        timeoutMs: 5000,
      },
      {
        limits: { maxIterations: 2, baseline: "strict", specGuard: "error", evaluatorGuard: "error" },
        driver: {
          uses: "mock",
          options: {
            steps: [
              { files: { "src/calc.cjs": BUGGY_IMPL }, summary: "attempt 1" },
              // Worker makes a cosmetic edit that still fails absSum(-2, 3)!
              { files: { "src/calc.cjs": "// still buggy\n" + BUGGY_IMPL }, summary: "attempt 2 still buggy" },
            ],
          },
        },
      },
    );

    const res = runSpec(spec);
    expect(res.code, res.output).not.toBe(0);
    expect(res.report?.success).toBe(false);
    // Must not falsely succeed via round 1's weaker probe; round 0's counterexample must still block it.
    expect(res.report?.challenge?.rounds).toHaveLength(1);
    expect(res.report?.challenge?.status).toBe("falsified");
  });

  it("rejects invalid challenge specs (path traversal, empty rejectExitCodes) and unknown verifier driver in lint", () => {
    const workdir = setupWorkspace();

    const traversal = runSpec(
      baseSpec(workdir, {
        driver: { uses: "mock" },
        command: "node probe.cjs",
        challengeDir: "../escape",
      }),
    );
    expect(traversal.code).not.toBe(0);

    const emptyCodes = runSpec(
      baseSpec(workdir, {
        driver: { uses: "mock" },
        command: "node probe.cjs",
        rejectExitCodes: [],
      }),
    );
    expect(emptyCodes.code).not.toBe(0);

    const lintUnknown = lintSpecCli(
      baseSpec(workdir, {
        driver: { uses: "no-such-verifier-driver" },
        command: "node .loopgen/challenges/probe.cjs",
      }),
    );
    expect(lintUnknown.code).not.toBe(0);
    expect(lintUnknown.output).toMatch(/no-such-verifier-driver/);
  });
});
