import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { parse } from "yaml";
import { treeHashes } from "../src/check-validation/inventory";
import { loadSpecFile } from "../src/core/spec";
import { validateProposal } from "../src/prepare/validate";
import { proposalSchema } from "../src/prepare/schema";
import { verifySpecFile } from "../src/verify";

const read = (file: string) => readFileSync(file, "utf8");
const runner = read("test/fixtures/prepare/retry-runner.cjs");
const proposal = proposalSchema.parse(parse(read("test/fixtures/prepare/retry-proposal.yaml")));
const good = read("examples/retry/fixtures/good/retry.cjs");
const constant = read("examples/retry/app/retry.cjs");
const permanent = (code: string) => code.replace("!error.transient || ", "");
const settings = {
  version: 1, name: "retry", driver: { uses: "mock" },
  outcomes: proposal.claims.map(({ outcome, description }) => ({ id: outcome, description })),
  sources: [{ id: "policy", kind: "requirement", content: loadSpecFile("examples/retry/retry.loop.yaml").spec.requirements }],
  editable: ["retry.cjs"], approvedExclusions: proposal.exclusions,
};
let dir: string;
let sourceDir: string;
let controlDir: string;
let outputDir: string;
let runnerFile: string;
const spec = () => path.join(outputDir, "task.loop.yaml");
const source = () => path.join(sourceDir, "retry.cjs");
const files = () => ({
  sourceDir, controlDir, runnerFile, outputDir,
  faults: {
    "constant-delay": { "retry.cjs": constant },
    "retry-permanent": { "retry.cjs": permanent(good) },
    "fourth-retry": { "retry.cjs": good.replace("i >= 3", "i >= 4") },
  },
});

// Run just the behavior case for single-check fault tests.
function single() {
  return validateProposal({ ...settings, outcomes: settings.outcomes.slice(0, 1) },
    { ...proposal, claims: proposal.claims.slice(0, 1) },
    { ...files(), faults: { "constant-delay": { "retry.cjs": constant } } });
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "prepare-validation-"));
  sourceDir = path.join(dir, "source");
  controlDir = path.join(dir, "control");
  outputDir = path.join(dir, "prepared");
  runnerFile = path.join(dir, "runner.cjs");
  mkdirSync(sourceDir);
  mkdirSync(controlDir);
  writeFileSync(source(), constant);
  writeFileSync(path.join(controlDir, "retry.cjs"), good);
  writeFileSync(runnerFile, runner);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("preparation validation", () => {
  it("publishes a replayable snapshot only after two independent complete passes", async () => {
    const before = treeHashes(sourceDir);
    const result = await validateProposal(settings, proposal, files());
    expect(result.status, result.reason).toBe("ready");
    expect(result.gaps).toEqual(proposal.exclusions);
    expect(result.attempts).toHaveLength(2);
    for (const attempt of result.attempts) {
      expect(attempt.report?.iterations).toEqual([]);
      expect(attempt.report?.checkValidation?.counterexamples.map(c => c.status)).toEqual(["caught", "caught", "caught"]);
      expect(attempt.report?.baseline?.evaluations.map(c => c.details?.exitCode)).toEqual([10, 0, 0]);
      const inputs = attempt.report!.checkValidationInputs!;
      expect(read(inputs.manifest)).toEqual(read(path.join(outputDir, "checks.yaml")));
      for (const file of Object.keys(inputs.hashes)) expect(existsSync(file)).toBe(true);
    }
    expect(result.attempts[0]?.report?.runId).not.toEqual(result.attempts[1]?.report?.runId);
    const { ["readiness.json"]: receipt, ...hashes } = treeHashes(outputDir);
    expect(receipt).toBeTruthy();
    expect(hashes).toEqual(result.hashes);
    expect(JSON.parse(read(path.join(outputDir, "readiness.json"))).sourceDigest).toEqual(result.sourceDigest);
    expect((await verifySpecFile(spec())).ready).toBe(true);
    expect(treeHashes(sourceDir)).toEqual(before);
    expect(read(path.join(controlDir, "retry.cjs"))).toBe(good);
    expect((await single()).reason).toMatch(/already exists/);
  });

  it("retains the escaped fault and both reports when an assertion is missing", async () => {
    writeFileSync(runnerFile, 'if (process.argv[2] === "permanent") process.exit(0);\n' + runner);
    const result = await validateProposal(settings, proposal, files());
    expect(result).toMatchObject({ status: "needs-review", reason: expect.stringContaining("retry-permanent") });
    expect(result.attempts).toHaveLength(2);
    expect(existsSync(spec())).toBe(false);
  });

  it("rejects a mapped exit 10 with the wrong fault diagnostic", async () => {
    writeFileSync(runnerFile, runner.replace("console.error(diagnostic)", 'console.error("unrelated failure")'));
    const result = await single();
    expect(result.attempts[0]?.report?.checkValidation?.outcome).toBe("validated");
    expect(result).toMatchObject({ status: "needs-review", reason: expect.stringContaining("Fault constant-delay") });
    expect(existsSync(spec())).toBe(false);
  });

  it("rejects a baseline crash that prints the expected diagnostic", async () => {
    writeFileSync(source(), 'console.error("[backoff] retry expectation failed"); process.exit(1)');
    const result = await single();
    expect(result.attempts[0]?.ready).toBe(true);
    expect(result).toMatchObject({ status: "error", reason: "Broken baseline check: backoff" });
    expect(existsSync(spec())).toBe(false);
  });

  it("keeps the runner failure when fresh copies put different paths in the stack trace", async () => {
    writeFileSync(runnerFile, 'throw new Error("runner crashed")');
    const result = await single();
    expect(result.status).toBe("error");
    expect(result.reason).toContain('control check "backoff" error');
    for (const attempt of result.attempts) {
      expect(attempt.report?.checkValidation?.control[0]?.feedback).toContain("runner crashed");
    }
  });

  it("keeps the baseline crash when only the candidate directory changes", async () => {
    writeFileSync(source(), 'throw new Error("target crashed")');
    expect(await single()).toMatchObject({ status: "error", reason: "Broken baseline check: backoff" });
  });

  it("prioritizes a protected-file violation over a missing diagnostic", async () => {
    writeFileSync(source(), 'require("node:fs").writeFileSync("check.cjs", ""); process.exit(10)');
    const result = await single();
    expect(result.attempts[0]?.report?.outcome).toBe("evaluator-tampered");
    expect(result.status).toBe("error");
    expect(result.reason).toBe(result.attempts[0]?.report?.reason);
    expect(existsSync(spec())).toBe(false);
  });

  it("requires a diagnostic line, not a substring in unrelated output", async () => {
    writeFileSync(source(), 'console.error("not [backoff] retry expectation failed"); process.exit(10)');
    expect(await single()).toMatchObject({ status: "needs-review", reason: expect.stringContaining("did not reproduce") });
    expect(existsSync(spec())).toBe(false);
  });

  it("refuses an already-fixed target", async () => {
    writeFileSync(source(), good);
    expect((await single()).status).toBe("needs-review");
    expect(existsSync(spec())).toBe(false);
  });

  it("refuses a regression in an invariant", async () => {
    writeFileSync(source(), permanent(constant));
    const result = await validateProposal(settings, proposal, files());
    expect(result).toMatchObject({ status: "needs-review", reason: "Unexpected regression: permanent" });
    expect(existsSync(spec())).toBe(false);
  });

  it("records a flaky control that fails on its second fresh copy", async () => {
    const marker = JSON.stringify(path.join(dir, "seen"));
    writeFileSync(path.join(controlDir, "retry.cjs"), `
      const fs = require("node:fs");
      if (fs.existsSync(${marker})) process.exit(10);
      fs.writeFileSync(${marker}, "seen");
      ${good}`);
    const result = await single();
    expect(result.attempts.map(a => a.ready)).toEqual([true, false]);
    expect(result).toMatchObject({ status: "error", reason: expect.stringContaining("Inconsistent") });
    expect(existsSync(spec())).toBe(false);
  });

  it.each([{}, { "retry.cjs": good }, { "check.cjs": "fake" }, { "../retry.cjs": "fake" }])(
    "rejects empty, identical and unauthorized fault edits %j", async edit => {
      const data = files();
      const result = await validateProposal(settings, proposal, {
        ...data, faults: { ...data.faults, "constant-delay": edit as Record<string, string> },
      });
      expect(result).toMatchObject({ status: "error", attempts: [] });
      expect(existsSync(spec())).toBe(false);
    });

  it("rejects a control that already contains a different test", async () => {
    writeFileSync(path.join(controlDir, "check.cjs"), "process.exit(0)");
    expect(await single()).toMatchObject({ status: "error", attempts: [], reason: expect.stringContaining("check.cjs") });
    expect(existsSync(spec())).toBe(false);
  });

  it("requires identical supporting files", async () => {
    writeFileSync(path.join(controlDir, "config.json"), "1");
    writeFileSync(path.join(sourceDir, "config.json"), "2");
    const result = await validateProposal({ ...settings, protectedInputs: ["config.json"] }, proposal, files());
    expect(result).toMatchObject({ status: "error", attempts: [], reason: expect.stringContaining("config.json") });
  });

  it("blocks exclusions that the operator has not approved", async () => {
    const result = await validateProposal({ ...settings, approvedExclusions: [] }, proposal, files());
    expect(result).toMatchObject({ status: "needs-review", gaps: proposal.exclusions, attempts: [] });
    expect(existsSync(spec())).toBe(false);
  });

  it("blocks an unanswered requirement even with approved exclusions", async () => {
    const result = await validateProposal(settings, {
      ...proposal, questions: [{ outcome: "delays", question: "Does the policy require jitter?" }],
    }, files());
    expect(result).toMatchObject({ status: "needs-review", attempts: [], reason: expect.stringContaining("jitter") });
    expect(existsSync(spec())).toBe(false);
  });

  it("does not start verification after cancellation", async () => {
    const result = await validateProposal(settings, proposal, files(), { signal: AbortSignal.abort() });
    expect(result).toMatchObject({ status: "error", attempts: [] });
    expect(existsSync(outputDir)).toBe(false);
  });

  it("requires exactly the declared set of faults", async () => {
    const missing = await validateProposal(settings, proposal, { ...files(), faults: {} });
    expect(missing).toMatchObject({ status: "error", reason: expect.stringContaining("Missing fault"), attempts: [] });
    const extra = await validateProposal(settings, proposal, { ...files(), faults: { ...files().faults, other: {} } });
    expect(extra).toMatchObject({ status: "error", reason: expect.stringContaining("Unexpected fault"), attempts: [] });
  });

  it("keeps claims for review without a control", async () => {
    const result = await validateProposal(settings, proposal, { ...files(), controlDir: undefined });
    expect(result).toMatchObject({ status: "needs-review", attempts: [] });
    expect(JSON.parse(read(path.join(outputDir, "claims.json")))).toEqual(proposal);
    expect(existsSync(spec())).toBe(false);
  });

  it("rejects links and overlapping output paths", async () => {
    outputDir = path.join(sourceDir, "prepared");
    expect((await single()).reason).toMatch(/Overlapping/);
    outputDir = path.join(dir, "other");
    symlinkSync(source(), path.join(controlDir, "link"));
    expect((await single()).reason).toMatch(/symlink/);
    expect(existsSync(spec())).toBe(false);
  });

  it("discards the stage if the original changes during verification", async () => {
    writeFileSync(runnerFile, `require("node:fs").writeFileSync(${JSON.stringify(source())}, "changed");\n` + runner);
    expect(await single()).toMatchObject({ status: "error", reason: expect.stringContaining("inputs changed") });
    expect(readdirSync(dir).some(name => name.startsWith(".prepare-"))).toBe(false);
    expect(existsSync(spec())).toBe(false);
  });

  it("discards the stage if a command rewrites the staged contract", async () => {
    writeFileSync(runnerFile, `
      const fs = require("node:fs");
      const parent = ${JSON.stringify(dir)};
      const stage = fs.readdirSync(parent).find(name => name.startsWith(".prepare-"));
      fs.writeFileSync(require("node:path").join(parent, stage, "task.loop.yaml"), "tampered");
    ` + runner);
    const result = await single();
    expect(result).toMatchObject({ status: "error", reason: expect.stringContaining("inputs changed") });
    expect(result.attempts).toHaveLength(1);
    expect(existsSync(outputDir)).toBe(false);
  });
});
