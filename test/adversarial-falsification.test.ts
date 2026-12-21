import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  LoopEngine,
  buildChallengePacket,
  challengeSpecSchema,
  classifyChallengeCommand,
  classifyWorkspaceDiff,
  createDefaultRegistries,
  isCleanWorkspaceRelativePath,
  isInsideChallengeDir,
  isolateCandidate,
  lintSpec,
  parseSpec,
  settleAdversarialChallenge,
  silentLogger,
  snapshotWorkspace,
  type AgentDriver,
  type AdversarialChallengeRound,
  type ChallengeSpec,
} from "../src/index";
import { formatReport } from "../src/cli/run";

let root: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "loopgen-adversarial-unit-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function makeChallenge(overrides: Partial<ChallengeSpec> = {}): ChallengeSpec {
  return challengeSpecSchema.parse({
    driver: { uses: "mock", options: {} },
    command: "node .loopgen/challenges/probe.cjs",
    ...overrides,
  });
}

describe("challenge schema and path helpers", () => {
  it("validates clean workspace-relative paths strictly", () => {
    expect(isCleanWorkspaceRelativePath(".loopgen/challenges")).toBe(true);
    expect(isCleanWorkspaceRelativePath("challenges")).toBe(true);
    expect(isCleanWorkspaceRelativePath("a/b/c")).toBe(true);

    expect(isCleanWorkspaceRelativePath("")).toBe(false);
    expect(isCleanWorkspaceRelativePath(".")).toBe(false);
    expect(isCleanWorkspaceRelativePath("..")).toBe(false);
    expect(isCleanWorkspaceRelativePath("../escape")).toBe(false);
    expect(isCleanWorkspaceRelativePath("a/../b")).toBe(false);
    expect(isCleanWorkspaceRelativePath("a/./b")).toBe(false);
    expect(isCleanWorkspaceRelativePath("/abs/path")).toBe(false);
    expect(isCleanWorkspaceRelativePath("a\\b")).toBe(false);
    expect(isCleanWorkspaceRelativePath("a//b")).toBe(false);
    expect(isCleanWorkspaceRelativePath("a/b/")).toBe(false);
    expect(isCleanWorkspaceRelativePath("C:foo")).toBe(false);
    expect(isCleanWorkspaceRelativePath("a\0b")).toBe(false);
  });

  it("applies defaults and rejects invalid challenge specs", () => {
    const parsed = makeChallenge();
    expect(parsed.challengeDir).toBe(".loopgen/challenges");
    expect(parsed.rejectExitCodes).toEqual([1]);
    expect(parsed.timeoutMs).toBe(30_000);
    expect(parsed.onFalsified).toBe("fail");

    expect(() => makeChallenge({ challengeDir: "../escape" })).toThrow();
    expect(() => makeChallenge({ challengeDir: "." })).toThrow();
    expect(() => makeChallenge({ rejectExitCodes: [] })).toThrow();
    expect(() => makeChallenge({ rejectExitCodes: [0] })).toThrow();
    expect(() => makeChallenge({ rejectExitCodes: [126] })).toThrow();
    expect(() => makeChallenge({ rejectExitCodes: [1.5] })).toThrow();
    expect(() => makeChallenge({ timeoutMs: 0 })).toThrow();
    expect(() => makeChallenge({ timeoutMs: -5 })).toThrow();
    expect(() => makeChallenge({ command: "" })).toThrow();
    expect(() => challengeSpecSchema.parse({ driver: { uses: "" }, command: "true" })).toThrow();
    expect(() =>
      challengeSpecSchema.parse({ driver: { uses: "mock" }, command: "true", onFalsified: "ignore" }),
    ).toThrow();
  });

  it("checks challengeDir containment without prefix false-positives", () => {
    expect(isInsideChallengeDir(".loopgen/challenges/a.js", ".loopgen/challenges")).toBe(true);
    expect(isInsideChallengeDir(".loopgen/challenges", ".loopgen/challenges/")).toBe(true);
    expect(isInsideChallengeDir(".loopgen\\challenges\\a.js", ".loopgen/challenges")).toBe(true);
    expect(isInsideChallengeDir(".loopgen/challenges-other/a.js", ".loopgen/challenges")).toBe(false);
    expect(isInsideChallengeDir("src/index.ts", ".loopgen/challenges")).toBe(false);
  });
});

describe("workspace isolation, snapshots, and diff classification", () => {
  it("isolates candidate and strips pre-existing challengeDir", () => {
    const src = path.join(root, "ws");
    mkdirSync(path.join(src, "custom-challenges"), { recursive: true });
    writeFileSync(path.join(src, "app.cjs"), "module.exports = 1;\n");
    writeFileSync(path.join(src, "custom-challenges/stale.cjs"), "process.exit(1);\n");

    const isolated = isolateCandidate(src, "custom-challenges");
    try {
      expect(existsSync(path.join(isolated, "app.cjs"))).toBe(true);
      expect(existsSync(path.join(isolated, "custom-challenges/stale.cjs"))).toBe(false);
      // Source workspace remains untouched.
      expect(existsSync(path.join(src, "custom-challenges/stale.cjs"))).toBe(true);
    } finally {
      rmSync(isolated, { recursive: true, force: true });
    }
  });

  it("rejects symlinks during isolation and snapshots special files", () => {
    const src = path.join(root, "sym-ws");
    mkdirSync(src, { recursive: true });
    writeFileSync(path.join(src, "real.txt"), "ok");
    symlinkSync(path.join(src, "real.txt"), path.join(src, "link.txt"));

    expect(() => isolateCandidate(src, ".loopgen/challenges")).toThrow(/link|special/i);

    const snap = snapshotWorkspace(src);
    expect(snap.files.has("real.txt")).toBe(true);
    expect(snap.special).toEqual(["link.txt"]);
    expect(snap.overflow).toBe(false);
    expect(snapshotWorkspace(path.join(root, "does-not-exist")).files.size).toBe(0);
  });

  it("classifies produced files, scope violations, deletions, and unsafe links", () => {
    const before = {
      files: new Map([
        ["src/a.js", "h1"],
        ["src/b.js", "h2"],
        ["ch/old.js", "h3"],
      ]),
      special: ["old-link"],
      overflow: false,
    };
    const after = {
      files: new Map([
        ["src/a.js", "h1-mod"],
        // src/b.js deleted -> scope violation
        // ch/old.js deleted -> inside challengeDir, not a violation
        ["ch/probe.js", "h4"],
      ]),
      special: ["new-link"],
      overflow: false,
    };

    const diff = classifyWorkspaceDiff(before, after, "ch");
    expect(diff.produced).toEqual(["ch/probe.js"]);
    expect(diff.scopeViolations).toEqual(["src/a.js", "src/b.js"]);
    expect(diff.unsafe).toEqual(["new-link", "old-link"]);
  });
});

describe("classifyChallengeCommand", () => {
  it("classifies survival, rejection, unexpected exit, timeout, abort, signal, and spawn errors", () => {
    expect(
      classifyChallengeCommand({ code: 0, rejectExitCodes: [10], output: "ok", command: "node p.cjs" }),
    ).toMatchObject({ status: "survived", exitCode: 0 });

    const falsified = classifyChallengeCommand({
      code: 10,
      rejectExitCodes: [10],
      output: "bad value",
      command: "node p.cjs",
    });
    expect(falsified.status).toBe("falsified");
    expect(falsified.exitCode).toBe(10);
    expect(falsified.feedback).toContain("command: node p.cjs");
    expect(falsified.feedback).toContain("exit: 10");
    expect(falsified.feedback).toContain("rejected with exit 10");
    expect(falsified.feedback).toContain("bad value");

    const unexpected = classifyChallengeCommand({ code: 2, rejectExitCodes: [10], output: "" });
    expect(unexpected).toMatchObject({ status: "error", exitCode: 2 });
    expect(unexpected.feedback).toContain("unexpected exit 2");
    expect(unexpected.feedback).toContain("(no output)");
    expect(unexpected.feedback).not.toContain("command:");

    const undefCode = classifyChallengeCommand({ code: undefined, rejectExitCodes: [10] });
    expect(undefCode).toMatchObject({ status: "error", exitCode: null });
    expect(undefCode.feedback).toContain("unexpected exit null");
    expect(undefCode.feedback).toContain("exit: null");

    const timedOut = classifyChallengeCommand({ code: 10, timedOut: true, rejectExitCodes: [10] });
    expect(timedOut).toMatchObject({ status: "error", exitCode: 10 });
    expect(timedOut.feedback).toContain("timed out");

    const aborted = classifyChallengeCommand({ code: 10, aborted: true, rejectExitCodes: [10] });
    expect(aborted).toMatchObject({ status: "error", exitCode: 10 });
    expect(aborted.feedback).toContain("aborted");

    const sig = classifyChallengeCommand({ code: null, signal: "SIGKILL", rejectExitCodes: [10] });
    expect(sig).toMatchObject({ status: "error", exitCode: null });
    expect(sig.feedback).toContain("killed by SIGKILL");

    const spawnErr = classifyChallengeCommand({ spawnError: "ENOENT", rejectExitCodes: [10] });
    expect(spawnErr).toMatchObject({ status: "error", exitCode: null });
    expect(spawnErr.feedback).toContain("spawn error: ENOENT");
  });
});

describe("settleAdversarialChallenge", () => {
  function setupDir(): string {
    const ws = path.join(root, "candidate");
    mkdirSync(ws, { recursive: true });
    writeFileSync(path.join(ws, "val.txt"), "bad");
    return ws;
  }

  it("handles pre-aborted signals, throwing drivers, failed drivers, and verifier symlinks", async () => {
    const ws = setupDir();
    const challenge = makeChallenge({ rejectExitCodes: [10], prompt: "Check edge cases." });
    const ac = new AbortController();
    ac.abort();

    const aborted = await settleAdversarialChallenge({
      challenge,
      driver: { name: "noop", async run() { return { ok: true }; } },
      workdir: ws,
      runId: "r1",
      iteration: 0,
      iterationsRemaining: true,
      rounds: [],
      signal: ac.signal,
      log: silentLogger,
      requirements: "val must be good",
    });
    expect(aborted.action).toBe("error");
    expect(aborted.rounds[0]?.feedback).toContain("aborted");

    const throwing: AgentDriver = {
      name: "throw",
      async run() {
        throw new Error("boom driver");
      },
    };
    const threw = await settleAdversarialChallenge({
      challenge,
      driver: throwing,
      workdir: ws,
      runId: "r2",
      iteration: 0,
      iterationsRemaining: true,
      rounds: [],
      log: silentLogger,
      requirements: "val must be good",
    });
    expect(threw.action).toBe("error");
    expect(threw.rounds[0]?.feedback).toContain("boom driver");

    const linkDriver: AgentDriver = {
      name: "link",
      async run(inv) {
        expect(inv.prompt).toContain("Check edge cases.");
        mkdirSync(path.join(inv.workdir, ".loopgen/challenges"), { recursive: true });
        symlinkSync(path.join(inv.workdir, "val.txt"), path.join(inv.workdir, ".loopgen/challenges/link.txt"));
        return { ok: true, usage: { costUsd: 0.05 } };
      },
    };
    const linked = await settleAdversarialChallenge({
      challenge,
      driver: linkDriver,
      workdir: ws,
      runId: "r3",
      iteration: 0,
      iterationsRemaining: true,
      rounds: [],
      log: silentLogger,
      requirements: "val must be good",
    });
    expect(linked.action).toBe("error");
    expect(linked.usage?.costUsd).toBe(0.05);
    expect(linked.rounds[0]?.feedback).toContain("unsafe files");
  });

  it("captures artifacts before probe execution so a self-deleting probe still records its artifact", async () => {
    const ws = setupDir();
    const probeSource = "require('fs').unlinkSync(__filename); console.error('caught'); process.exit(10);\n";
    const challenge = makeChallenge({ rejectExitCodes: [10], onFalsified: "fail" });
    const driver: AgentDriver = {
      name: "self-delete",
      async run(inv) {
        mkdirSync(path.join(inv.workdir, ".loopgen/challenges"), { recursive: true });
        writeFileSync(path.join(inv.workdir, ".loopgen/challenges/probe.cjs"), probeSource);
        return { ok: true };
      },
    };

    const res = await settleAdversarialChallenge({
      challenge,
      driver,
      workdir: ws,
      runId: "r4",
      iteration: 0,
      iterationsRemaining: true,
      rounds: [],
      log: silentLogger,
      requirements: "val must be good",
    });
    expect(res.action).toBe("falsified");
    expect(res.rounds[0]?.artifacts).toEqual([{ path: ".loopgen/challenges/probe.cjs", content: probeSource }]);
  });

  it("replays prior counterexamples on retry and returns continue or falsified when they still fail", async () => {
    const ws = setupDir();
    const challenge = makeChallenge({ rejectExitCodes: [10], onFalsified: "retry" });
    const priorRound: AdversarialChallengeRound = {
      round: 0,
      iteration: 0,
      status: "falsified",
      exitCode: 10,
      artifacts: [
        {
          path: ".loopgen/challenges/probe.cjs",
          content: "if (require('fs').readFileSync('val.txt','utf8') !== 'good') process.exit(10);\n",
        },
      ],
      feedback: "rejected",
      command: "node .loopgen/challenges/probe.cjs",
      rejectExitCodes: [10],
      timeoutMs: 5000,
    };
    let verifierCalled = 0;
    const driver: AgentDriver = {
      name: "spy",
      async run() {
        verifierCalled += 1;
        return { ok: true };
      },
    };

    const stillBadContinue = await settleAdversarialChallenge({
      challenge,
      driver,
      workdir: ws,
      runId: "r5",
      iteration: 1,
      iterationsRemaining: true,
      rounds: [priorRound],
      log: silentLogger,
      requirements: "val must be good",
    });
    expect(stillBadContinue.action).toBe("continue");
    expect(verifierCalled).toBe(0);
    expect(stillBadContinue.note).toContain("Prior counterexample from round 0 still rejects");

    const stillBadLast = await settleAdversarialChallenge({
      challenge,
      driver,
      workdir: ws,
      runId: "r6",
      iteration: 1,
      iterationsRemaining: false,
      rounds: [priorRound],
      log: silentLogger,
      requirements: "val must be good",
    });
    expect(stillBadLast.action).toBe("falsified");
    expect(verifierCalled).toBe(0);

    // Once fixed, prior counterexample passes and the new verifier round runs.
    writeFileSync(path.join(ws, "val.txt"), "good");
    const fixed = await settleAdversarialChallenge({
      challenge,
      driver,
      workdir: ws,
      runId: "r7",
      iteration: 1,
      iterationsRemaining: false,
      rounds: [priorRound],
      log: silentLogger,
      requirements: "val must be good",
    });
    expect(fixed.action).toBe("survived");
    expect(verifierCalled).toBe(1);
    expect(fixed.rounds).toHaveLength(2);
  });

  it("handles replay error (unsafe artifact path) without crashing", async () => {
    const ws = setupDir();
    const challenge = makeChallenge({ rejectExitCodes: [10], onFalsified: "retry" });
    const badRound: AdversarialChallengeRound = {
      round: 0,
      iteration: 0,
      status: "falsified",
      exitCode: 10,
      artifacts: [{ path: "../escape.cjs", content: "process.exit(0);" }],
      feedback: "rejected",
      command: "node probe.cjs",
      rejectExitCodes: [10],
      timeoutMs: 5000,
    };

    const res = await settleAdversarialChallenge({
      challenge,
      driver: { name: "noop", async run() { return { ok: true }; } },
      workdir: ws,
      runId: "r8",
      iteration: 1,
      iterationsRemaining: true,
      rounds: [badRound],
      log: silentLogger,
      requirements: "val must be good",
    });
    expect(res.action).toBe("error");
    expect(res.status).toBe("error");
    expect(res.reason).toContain("adversarial replay inconclusive:");
    expect(res.note).toContain("could not be replayed");
  });

  it("asserts exact settlement fields across survived, falsified, scope-violation, probe-crash, and symlink-candidate paths", async () => {
    const ws = setupDir();

    // 1. isolateCandidate rejects escaping challengeDir and cleans up temp copy.
    expect(() => isolateCandidate(ws, "../outside")).toThrow(/escapes the isolated workspace/);

    // 2. Verifier produces a passing probe (exit 0) -> survived with empty artifacts, no prompt extras.
    let capturedPrompt = "";
    const passingChallenge = makeChallenge({ rejectExitCodes: [10], timeoutMs: 4321 });
    const passRes = await settleAdversarialChallenge({
      challenge: passingChallenge,
      driver: {
        name: "pass-probe",
        async run(inv) {
          capturedPrompt = inv.prompt;
          mkdirSync(path.join(inv.workdir, ".loopgen/challenges"), { recursive: true });
          writeFileSync(path.join(inv.workdir, ".loopgen/challenges/probe.cjs"), "console.log('all good'); process.exit(0);\n");
          return { ok: true };
        },
      },
      workdir: ws,
      runId: "r9",
      iteration: 0,
      iterationsRemaining: false,
      rounds: [],
      log: silentLogger,
      requirements: "val must be good",
    });
    expect(capturedPrompt).toContain(".loopgen/challenges");
    expect(capturedPrompt).toContain("node .loopgen/challenges/probe.cjs");
    expect(capturedPrompt).not.toContain("Additional instructions:");
    expect(passRes.action).toBe("survived");
    expect(passRes.status).toBe("survived");
    expect(passRes.reason).toBe("adversarial challenge survived");
    expect(passRes.rounds[0]).toMatchObject({
      round: 0,
      iteration: 0,
      status: "survived",
      exitCode: 0,
      artifacts: [],
      command: "node .loopgen/challenges/probe.cjs",
      rejectExitCodes: [10],
      timeoutMs: 4321,
    });
    expect(passRes.rounds[0]?.feedback).toContain("exit 0");
    expect(passRes.rounds[0]?.feedback).toContain("all good");

    // 3. Verifier fails AND touches outside challengeDir -> error with scopeViolations + driver failure detail.
    const scopeFailRes = await settleAdversarialChallenge({
      challenge: passingChallenge,
      driver: {
        name: "scope-fail",
        async run(inv) {
          writeFileSync(path.join(inv.workdir, "val.txt"), "tampered");
          return { ok: false, stopReason: "error", error: "verifier crashed after tampering" };
        },
      },
      workdir: ws,
      runId: "r10",
      iteration: 0,
      iterationsRemaining: true,
      rounds: [],
      log: silentLogger,
      requirements: "val must be good",
    });
    expect(scopeFailRes.action).toBe("error");
    expect(scopeFailRes.status).toBe("error");
    expect(scopeFailRes.reason).toContain("adversarial challenge inconclusive:");
    expect(scopeFailRes.rounds[0]?.scopeViolations).toEqual(["val.txt"]);
    expect(scopeFailRes.rounds[0]?.feedback).toContain("scope violations: val.txt");
    expect(scopeFailRes.rounds[0]?.feedback).toContain("verifier driver failed: verifier crashed after tampering");

    // 4. Verifier driver fails with no error message (fallback to stopReason) and long error clipped >240 chars.
    const longErr = "E".repeat(300);
    const longFailRes = await settleAdversarialChallenge({
      challenge: passingChallenge,
      driver: {
        name: "long-fail",
        async run() {
          return { ok: false, stopReason: "error", error: longErr };
        },
      },
      workdir: ws,
      runId: "r11",
      iteration: 0,
      iterationsRemaining: true,
      rounds: [],
      log: silentLogger,
      requirements: "val must be good",
    });
    expect(longFailRes.action).toBe("error");
    expect(longFailRes.status).toBe("error");
    expect(longFailRes.reason).toContain("…");
    expect(longFailRes.reason.length).toBeLessThan(300);

    // 5. Verifier probe crashes with unexpected exit code (exit 2) -> error, empty artifacts.
    const crashRes = await settleAdversarialChallenge({
      challenge: passingChallenge,
      driver: {
        name: "crash-probe",
        async run(inv) {
          mkdirSync(path.join(inv.workdir, ".loopgen/challenges"), { recursive: true });
          writeFileSync(path.join(inv.workdir, ".loopgen/challenges/probe.cjs"), "process.exit(2);\n");
          return { ok: true };
        },
      },
      workdir: ws,
      runId: "r12",
      iteration: 0,
      iterationsRemaining: true,
      rounds: [],
      log: silentLogger,
      requirements: "val must be good",
    });
    expect(crashRes.action).toBe("error");
    expect(crashRes.status).toBe("error");
    expect(crashRes.rounds[0]).toMatchObject({ status: "error", exitCode: 2, artifacts: [] });
    expect(crashRes.rounds[0]?.feedback).toContain("unexpected exit 2");
    expect(crashRes.rounds[0]?.feedback).toContain("(no output)");

    // 6. Prior counterexample replay exits with unexpected code (2) -> "did not pass cleanly (error)".
    const crashPrior: AdversarialChallengeRound = {
      round: 0,
      iteration: 0,
      status: "falsified",
      exitCode: 10,
      artifacts: [{ path: ".loopgen/challenges/probe.cjs", content: "process.exit(2);\n" }],
      feedback: "rejected",
      command: "node .loopgen/challenges/probe.cjs",
      rejectExitCodes: [10],
      timeoutMs: 5000,
    };
    const replayCrash = await settleAdversarialChallenge({
      challenge: makeChallenge({ rejectExitCodes: [10], onFalsified: "retry" }),
      driver: { name: "noop", async run() { return { ok: true }; } },
      workdir: ws,
      runId: "r13",
      iteration: 1,
      iterationsRemaining: false,
      rounds: [crashPrior],
      log: silentLogger,
      requirements: "val must be good",
    });
    expect(replayCrash.action).toBe("error");
    expect(replayCrash.status).toBe("error");
    expect(replayCrash.reason).toContain("adversarial replay inconclusive:");
    expect(replayCrash.note).toContain("did not pass cleanly (error)");

    // 7. Falsified on last iteration returns exact falsified status/reason with exit code.
    const falsifiedLast = await settleAdversarialChallenge({
      challenge: makeChallenge({ rejectExitCodes: [10], onFalsified: "fail" }),
      driver: {
        name: "fail-probe",
        async run(inv) {
          mkdirSync(path.join(inv.workdir, ".loopgen/challenges"), { recursive: true });
          writeFileSync(path.join(inv.workdir, ".loopgen/challenges/probe.cjs"), "process.exit(10);\n");
          return { ok: true };
        },
      },
      workdir: ws,
      runId: "r14",
      iteration: 0,
      iterationsRemaining: false,
      rounds: [],
      log: silentLogger,
      requirements: "val must be good",
    });
    expect(falsifiedLast.action).toBe("falsified");
    expect(falsifiedLast.status).toBe("falsified");
    expect(falsifiedLast.reason).toBe("adversarial challenge falsified the candidate (exit 10)");

    // 8. Candidate containing a symlink causes isolateCandidate error handled cleanly by executeRound.
    const symDir = path.join(root, "sym-candidate");
    mkdirSync(symDir, { recursive: true });
    writeFileSync(path.join(symDir, "a.txt"), "1");
    symlinkSync(path.join(symDir, "a.txt"), path.join(symDir, "b.txt"));
    const symRes = await settleAdversarialChallenge({
      challenge: passingChallenge,
      driver: { name: "noop", async run() { return { ok: true }; } },
      workdir: symDir,
      runId: "r15",
      iteration: 0,
      iterationsRemaining: true,
      rounds: [],
      log: silentLogger,
      requirements: "val must be good",
    });
    expect(symRes.action).toBe("error");
    expect(symRes.status).toBe("error");
    expect(symRes.rounds[0]?.feedback).toContain("adversarial round failed:");
  });
});

describe("LoopEngine, lint, challenge packet, and CLI formatting integration", () => {
  it("flags unknown challenge driver in lint and fails preflight even when skipPreflight is true", async () => {
    const ws = path.join(root, "eng-ws");
    mkdirSync(ws, { recursive: true });
    writeFileSync(path.join(ws, "a.txt"), "0");
    const spec = parseSpec({
      version: 1,
      name: "unknown-verifier",
      workspace: { dir: ws },
      requirements: "set a.txt to 1",
      driver: { uses: "mock", options: {} },
      evaluators: [{ uses: "command", as: "c", options: { command: "node -e \"process.exit(1)\"" } }],
      challenge: { driver: { uses: "missing-verifier" }, command: "node probe.cjs" },
    });

    const findings = lintSpec(spec, {
      workdir: ws,
      known: {
        drivers: new Set(["mock"]),
        evaluators: new Set(["command"]),
      },
    });
    expect(findings.some((f) => f.ruleId === "SPEC-CHALLENGE-DRIVER-UNKNOWN")).toBe(true);

    const engine = new LoopEngine(createDefaultRegistries(), silentLogger);
    const report = await engine.run(spec, { skipPreflight: true });
    expect(report.outcome).toBe("preflight-failed");
    expect(report.reason).toContain("missing-verifier");
  });

  it("stops with preflight-failed when challenge driver preflight fails", async () => {
    const ws = path.join(root, "pf-ws");
    mkdirSync(ws, { recursive: true });
    const registries = createDefaultRegistries();
    registries.drivers.register({
      name: "failing-verifier",
      async preflight() {
        return { ok: false, errors: ["verifier key missing"], warnings: [], notes: [] };
      },
      async run() {
        return { ok: true };
      },
    });
    const spec = parseSpec({
      version: 1,
      name: "pf-fail",
      workspace: { dir: ws },
      requirements: "req",
      driver: { uses: "mock", options: {} },
      evaluators: [{ uses: "command", as: "c", options: { command: "node -e \"process.exit(1)\"" } }],
      challenge: { driver: { uses: "failing-verifier" }, command: "node probe.cjs" },
    });

    const report = await new LoopEngine(registries, silentLogger).run(spec);
    expect(report.outcome).toBe("preflight-failed");
    expect(report.reason).toContain("verifier key missing");
    expect(report.drivers).toStrictEqual({
      worker: { uses: "mock", scripted: true },
      challenger: { uses: "failing-verifier", scripted: false },
    });
  });

  it("counts verifier usage against maxCostUsd and bounds retry feedback to maxFeedbackChars", async () => {
    const ws = path.join(root, "budget-ws");
    mkdirSync(ws, { recursive: true });
    writeFileSync(path.join(ws, "out.txt"), "0");
    const registries = createDefaultRegistries();
    let seenPrompt = "";
    registries.drivers.register({
      name: "costly-worker",
      async run(inv) {
        seenPrompt = inv.prompt;
        writeFileSync(path.join(inv.workdir, "out.txt"), "1");
        return { ok: true, stopReason: "completed", usage: { costUsd: 0.4 } };
      },
    });
    registries.drivers.register({
      name: "costly-verifier",
      async run(inv) {
        mkdirSync(path.join(inv.workdir, ".loopgen/challenges"), { recursive: true });
        writeFileSync(
          path.join(inv.workdir, ".loopgen/challenges/probe.cjs"),
          `console.error(${JSON.stringify("COUNTEREXAMPLE:" + "x".repeat(1200))}); process.exit(10);\n`,
        );
        return { ok: true, stopReason: "completed", usage: { costUsd: 0.7 } };
      },
    });

    // Budget exceeded by verifier usage on continue -> stops with budget-exceeded.
    const budgetSpec = parseSpec({
      version: 1,
      name: "verifier-budget",
      workspace: { dir: ws },
      requirements: "write 1",
      driver: { uses: "costly-worker", options: {} },
      evaluators: [
        {
          uses: "command",
          as: "check",
          options: { command: "node -e \"process.exit(require('fs').readFileSync('out.txt','utf8')==='1'?0:1)\"" },
        },
      ],
      limits: { maxIterations: 3, maxCostUsd: 1.0, baseline: "strict" },
      challenge: {
        driver: { uses: "costly-verifier" },
        command: "node .loopgen/challenges/probe.cjs",
        rejectExitCodes: [10],
        onFalsified: "retry",
      },
    });
    const budgetReport = await new LoopEngine(registries, silentLogger).run(budgetSpec);
    expect(budgetReport.outcome).toBe("budget-exceeded");
    expect(budgetReport.totalUsage.costUsd).toBeCloseTo(1.1);
    expect(budgetReport.challenge?.status).toBe("falsified");

    // Packet + formatReport include adversarial challenge summary (singular & plural).
    const packet = buildChallengePacket(budgetReport);
    expect(packet.challenge?.status).toBe("falsified");
    expect(formatReport(budgetReport)).toContain("adversarial challenge: falsified (1 round)");
    expect(
      formatReport({
        ...budgetReport,
        challenge: { status: "survived", rounds: [...budgetReport.challenge!.rounds, ...budgetReport.challenge!.rounds] },
      }),
    ).toContain("adversarial challenge: survived (2 rounds)");

    // Bounded feedback on retry keeps counterexample note within maxFeedbackChars.
    writeFileSync(path.join(ws, "out.txt"), "0");
    const boundedSpec = parseSpec({
      version: 1,
      name: "bounded-retry",
      workspace: { dir: ws },
      requirements: "write 1",
      driver: { uses: "costly-worker", options: {} },
      evaluators: [
        {
          uses: "command",
          as: "check",
          options: { command: "node -e \"process.exit(require('fs').readFileSync('out.txt','utf8')==='1'?0:1)\"" },
        },
      ],
      limits: { maxIterations: 2, maxFeedbackChars: 512, baseline: "strict" },
      challenge: {
        driver: { uses: "costly-verifier" },
        command: "node .loopgen/challenges/probe.cjs",
        rejectExitCodes: [10],
        onFalsified: "retry",
      },
    });
    await new LoopEngine(registries, silentLogger).run(boundedSpec);
    expect(seenPrompt).toContain("Adversarial counterexample from round 0");
    expect(seenPrompt).toContain("see full run report");
  });

  it("stops with verification-inconclusive (never falsified) when replaying a prior counterexample exits with an unexpected code", async () => {
    const ws = path.join(root, "replay-err-ws");
    mkdirSync(ws, { recursive: true });
    writeFileSync(path.join(ws, "mode.txt"), "init");
    const registries = createDefaultRegistries();
    registries.drivers.register({
      name: "two-step-worker",
      async run(inv) {
        // Iter 0: probe exits 10 (falsified). Iter 1: probe exits 2 (unexpected crash on replay).
        writeFileSync(path.join(inv.workdir, "mode.txt"), inv.iteration === 0 ? "reject" : "crash");
        return { ok: true, stopReason: "completed" };
      },
    });
    registries.drivers.register({
      name: "mode-verifier",
      async run(inv) {
        mkdirSync(path.join(inv.workdir, ".loopgen/challenges"), { recursive: true });
        writeFileSync(
          path.join(inv.workdir, ".loopgen/challenges/probe.cjs"),
          "const m = require('fs').readFileSync('mode.txt','utf8'); process.exit(m === 'reject' ? 10 : m === 'crash' ? 2 : 0);\n",
        );
        return { ok: true, stopReason: "completed" };
      },
    });
    const spec = parseSpec({
      version: 1,
      name: "replay-error-propagation",
      workspace: { dir: ws },
      requirements: "fix mode",
      driver: { uses: "two-step-worker", options: {} },
      evaluators: [
        {
          uses: "command",
          as: "primary",
          options: { command: "node -e \"process.exit(require('fs').readFileSync('mode.txt','utf8')==='init'?1:0)\"" },
        },
      ],
      limits: { maxIterations: 2, baseline: "strict" },
      challenge: {
        driver: { uses: "mode-verifier" },
        command: "node .loopgen/challenges/probe.cjs",
        rejectExitCodes: [10],
        onFalsified: "retry",
      },
    });

    const report = await new LoopEngine(registries, silentLogger).run(spec);
    expect(report.outcome).toBe("verification-inconclusive");
    expect(report.success).toBe(false);
    expect(report.challenge?.status).toBe("error");
    expect(report.reason).toContain("adversarial replay inconclusive");
  });
});
