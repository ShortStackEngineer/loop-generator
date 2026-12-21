import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { parse as parseYaml } from "yaml";

// Black-box contract for Slice 2 (`loopgen promote <report>`).
// Drives the built CLI end-to-end, including promoting counterexamples captured
// by a real Slice 1 `loopgen run` report.
const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../dist/cli/index.js");
let root: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "loopgen-promote-acceptance-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const PROBE_CODE = [
  "const fs = require('fs');",
  "if (fs.readFileSync('answer.txt', 'utf8').trim() !== '42') { console.error('wrong answer'); process.exit(10); }",
].join("\n") + "\n";

function produceRealFalsifiedReport() {
  const workdir = path.join(root, "app");
  mkdirSync(workdir, { recursive: true });
  writeFileSync(path.join(workdir, "answer.txt"), "0\n");
  writeFileSync(
    path.join(workdir, "primary.cjs"),
    "const v = require('fs').readFileSync('answer.txt','utf8').trim(); process.exit(v !== '0' ? 0 : 1);\n",
  );
  const specFile = path.join(workdir, "task.loop.yaml");
  const reportFile = path.join(root, "run.report.json");
  const spec = {
    version: 1,
    name: "answer-check",
    workspace: { dir: "." },
    requirements: "Write 42 to answer.txt",
    driver: {
      uses: "mock",
      options: { steps: [{ files: { "answer.txt": "41\n" }, summary: "wrote 41" }] },
    },
    evaluators: [
      {
        uses: "command",
        as: "primary",
        options: { command: "node primary.cjs", timeoutMs: 5000 },
        guard: ["primary.cjs"],
      },
    ],
    success: { type: "all-pass" },
    limits: { maxIterations: 2, baseline: "strict", specGuard: "error", evaluatorGuard: "error" },
    challenge: {
      driver: {
        uses: "mock",
        options: { steps: [{ files: { ".loopgen/challenges/probe.cjs": PROBE_CODE }, summary: "found 41 != 42" }] },
      },
      command: "node .loopgen/challenges/probe.cjs",
      rejectExitCodes: [10],
      onFalsified: "fail",
      timeoutMs: 5000,
    },
  };
  writeFileSync(specFile, JSON.stringify(spec, null, 2));
  const res = spawnSync(process.execPath, [cli, "run", specFile, "--report", reportFile], {
    cwd: root,
    encoding: "utf8",
    timeout: 30000,
  });
  expect(res.status, res.stdout + res.stderr).not.toBe(0);
  const report = JSON.parse(readFileSync(reportFile, "utf8"));
  expect(report.outcome).toBe("falsified");
  return { workdir, specFile, reportFile };
}

function runPromote(args: string[], cwd = root) {
  const result = spawnSync(process.execPath, [cli, "promote", ...args], {
    cwd,
    encoding: "utf8",
    timeout: 15000,
  });
  let json: any;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    /* non-json output */
  }
  return { code: result.status, stdout: result.stdout, stderr: result.stderr, output: result.stdout + result.stderr, json };
}

describe("loopgen promote CLI acceptance", () => {
  it("promotes a real falsified run report into permanent files and wires a guarded evaluator into --spec", () => {
    const { workdir, specFile, reportFile } = produceRealFalsifiedReport();
    const destDir = path.join(workdir, "test/promoted");

    const res = runPromote([reportFile, "--to", destDir, "--spec", specFile, "--json"], workdir);
    expect(res.code, res.output).toBe(0);
    expect(res.json).toMatchObject({
      dryRun: false,
      promotedRounds: [0],
      specUpdated: true,
    });
    expect(res.json.files).toHaveLength(1);
    const promotedFile = path.resolve(workdir, res.json.files[0].targetPath);
    expect(existsSync(promotedFile)).toBe(true);
    expect(readFileSync(promotedFile, "utf8")).toBe(PROBE_CODE);

    // The updated spec must parse cleanly and include the new guarded evaluator with rewritten command.
    const updatedSpec = parseYaml(readFileSync(specFile, "utf8")) as any;
    const added = updatedSpec.evaluators.find((e: any) => e.as === "promoted-answer-check-r0");
    expect(added).toBeDefined();
    expect(added.uses).toBe("command");
    expect(added.options.command).toContain("test/promoted/");
    expect(added.options.command).not.toContain(".loopgen/challenges/");
    expect(added.options.timeoutMs).toBe(5000);
    expect(added.guard).toContain(res.json.evaluators[0].guard[0]);

    // And the promoted check command actually executes and catches the buggy candidate (`41`)!
    const execBuggy = spawnSync(added.options.command, { cwd: workdir, shell: true, encoding: "utf8" });
    expect(execBuggy.status).toBe(10);
    // Fixing answer.txt to 42 makes the promoted check pass!
    writeFileSync(path.join(workdir, "answer.txt"), "42\n");
    const execFixed = spawnSync(added.options.command, { cwd: workdir, shell: true, encoding: "utf8" });
    expect(execFixed.status).toBe(0);
  });

  it("supports --dry-run without creating directories or writing any files", () => {
    const { workdir, specFile, reportFile } = produceRealFalsifiedReport();
    const originalSpec = readFileSync(specFile, "utf8");
    const destDir = path.join(workdir, "test/dry-promoted");

    const res = runPromote([reportFile, "--to", destDir, "--spec", specFile, "--dry-run", "--json"], workdir);
    expect(res.code, res.output).toBe(0);
    expect(res.json).toMatchObject({ dryRun: true, promotedRounds: [0], specUpdated: false });
    const preview = runPromote([reportFile, "--to", destDir, "--dry-run"], workdir);
    expect(preview.stdout).toContain("round indices (zero-based): 0");
    expect(res.json.files).toHaveLength(1);
    expect(existsSync(destDir)).toBe(false);
    expect(readFileSync(specFile, "utf8")).toBe(originalSpec);
  });

  it("refuses to overwrite existing destination files without --force (exit 1, no partial writes) and allows with --force", () => {
    const { workdir, reportFile } = produceRealFalsifiedReport();
    const destDir = path.join(workdir, "test/promoted");

    const first = runPromote([reportFile, "--to", destDir, "--json"], workdir);
    expect(first.code, first.output).toBe(0);
    const targetAbs = path.resolve(workdir, first.json.files[0].targetPath);
    writeFileSync(targetAbs, "// human edit\n");

    const conflict = runPromote([reportFile, "--to", destDir, "--json"], workdir);
    expect(conflict.code, conflict.output).toBe(1);
    expect(readFileSync(targetAbs, "utf8")).toBe("// human edit\n");

    const forced = runPromote([reportFile, "--to", destDir, "--force", "--json"], workdir);
    expect(forced.code, forced.output).toBe(0);
    expect(readFileSync(targetAbs, "utf8")).toBe(PROBE_CODE);
  });

  it("promotes a single --round and accepts a .loopgen/challenge.json packet as input", () => {
    const { workdir } = produceRealFalsifiedReport();
    const packetFile = path.join(workdir, ".loopgen/challenge.json");
    expect(existsSync(packetFile)).toBe(true);
    const destDir = path.join(workdir, "test/from-packet");

    const res = runPromote([packetFile, "--to", destDir, "--round", "0", "--name", "custom", "--json"], workdir);
    expect(res.code, res.output).toBe(0);
    expect(res.json.promotedRounds).toEqual([0]);
    expect(res.json.files[0].targetPath).toContain("custom-round-0");
    expect(existsSync(path.resolve(workdir, res.json.files[0].targetPath))).toBe(true);

    const missingRound = runPromote([packetFile, "--to", destDir, "--round", "9"], workdir);
    expect(missingRound.code, missingRound.output).toBe(2);
  });

  it("rejects reports with no falsified counterexamples, corrupt JSON, and unsafe artifact paths (exit 2)", () => {
    const noChallenge = path.join(root, "empty.report.json");
    writeFileSync(noChallenge, JSON.stringify({ spec: "x", outcome: "success", success: true, iterations: [] }));
    expect(runPromote([noChallenge, "--to", path.join(root, "out1")]).code).toBe(2);

    const corrupt = path.join(root, "corrupt.json");
    writeFileSync(corrupt, "{not valid json");
    expect(runPromote([corrupt, "--to", path.join(root, "out2")]).code).toBe(2);

    const unsafe = path.join(root, "unsafe.report.json");
    writeFileSync(
      unsafe,
      JSON.stringify({
        spec: "evil",
        outcome: "falsified",
        success: false,
        challenge: {
          status: "falsified",
          rounds: [
            {
              round: 0,
              iteration: 0,
              status: "falsified",
              exitCode: 10,
              command: "node ../../pwn.cjs",
              rejectExitCodes: [10],
              timeoutMs: 1000,
              feedback: "bad",
              artifacts: [{ path: "../../pwn.cjs", content: "bad" }],
            },
          ],
        },
      }),
    );
    const unsafeOut = path.join(root, "out3");
    const unsafeRes = runPromote([unsafe, "--to", unsafeOut]);
    expect(unsafeRes.code, unsafeRes.output).toBe(2);
    expect(existsSync(unsafeOut)).toBe(false);
    expect(existsSync(path.join(root, "pwn.cjs"))).toBe(false);
  });
});
