import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  LoopEngine,
  challengeSpecSchema,
  createDefaultRegistries,
  isolateCandidate,
  parseSpec,
  settleAdversarialChallenge,
  silentLogger,
  snapshotWorkspace,
  type AgentDriver,
  type AdversarialChallengeRound,
} from "../src/index";

const TIMEOUT_WARNING = "agent timed out after iterationTimeoutMs; evaluating partial workspace changes";

let root: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "loopgen-challenge-hardening-unit-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function engine(): LoopEngine {
  return new LoopEngine(createDefaultRegistries(), silentLogger);
}

describe("challenge.ignore and challenge.nodeModules schema", () => {
  const base = {
    driver: { uses: "mock" },
    command: "node .loopgen/challenges/probe.cjs",
  };

  it("defaults ignore to [] and nodeModules to omit", () => {
    const parsed = challengeSpecSchema.parse(base);
    expect(parsed.ignore).toEqual([]);
    expect(parsed.nodeModules).toBe("omit");

    const spec = parseSpec({
      name: "defaults",
      requirements: "x",
      driver: { uses: "mock" },
      challenge: base,
    });
    expect(spec.challenge?.ignore).toEqual([]);
    expect(spec.challenge?.nodeModules).toBe("omit");
  });

  it("accepts clean ignore paths and nodeModules symlink", () => {
    const parsed = challengeSpecSchema.parse({
      ...base,
      ignore: [".claude", ".grok/skills"],
      nodeModules: "symlink",
    });
    expect(parsed.ignore).toEqual([".claude", ".grok/skills"]);
    expect(parsed.nodeModules).toBe("symlink");
  });

  it("rejects unsafe ignore entries and unknown nodeModules values", () => {
    const badIgnore = ["../escape", ".", "", "/tmp/x", "a/../b", "a//b", "a/b/", "a\\b"];
    for (const entry of badIgnore) {
      expect(() => challengeSpecSchema.parse({ ...base, ignore: [entry] })).toThrow();
      expect(() =>
        parseSpec({
          name: "bad-ignore",
          requirements: "x",
          driver: { uses: "mock" },
          challenge: { ...base, ignore: [entry] },
        }),
      ).toThrow(/Invalid loop spec/i);
    }

    for (const nodeModules of ["copy-everything", "copy", ""]) {
      expect(() => challengeSpecSchema.parse({ ...base, nodeModules })).toThrow();
      expect(() =>
        parseSpec({
          name: "bad-nm",
          requirements: "x",
          driver: { uses: "mock" },
          challenge: { ...base, nodeModules },
        }),
      ).toThrow(/Invalid loop spec/i);
    }
  });
});

describe("isolateCandidate ignore and nodeModules", () => {
  function workspace(name: string): string {
    const dir = path.join(root, name);
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  it("skips ignored symlink directories before lstat and still rejects other links", () => {
    const src = workspace("links");
    mkdirSync(path.join(src, ".agents/skills"), { recursive: true });
    mkdirSync(path.join(src, ".claude"), { recursive: true });
    writeFileSync(path.join(src, ".agents/skills/README.md"), "skill");
    writeFileSync(path.join(src, "app.txt"), "keep");
    symlinkSync(path.join(src, ".agents/skills"), path.join(src, ".claude/skills"));
    mkdirSync(path.join(src, "probes"), { recursive: true });
    writeFileSync(path.join(src, "probes/stale.txt"), "old");

    expect(() => isolateCandidate(src, "probes")).toThrow(/link|special/i);

    const isolated = isolateCandidate(src, "probes", { ignore: [".claude"] });
    try {
      expect(readFileSync(path.join(isolated, "app.txt"), "utf8")).toBe("keep");
      expect(readFileSync(path.join(isolated, ".agents/skills/README.md"), "utf8")).toBe("skill");
      expect(existsSync(path.join(isolated, "probes/stale.txt"))).toBe(false);
      expect(() => lstatSync(path.join(isolated, ".claude"))).toThrow(/ENOENT/);
      expect(existsSync(path.join(src, ".claude/skills"))).toBe(true);
    } finally {
      rmSync(isolated, { recursive: true, force: true });
    }
  });

  it("does not treat an ignore entry as a prefix of a longer name", () => {
    const src = workspace("prefix");
    mkdirSync(path.join(src, "foo"), { recursive: true });
    mkdirSync(path.join(src, "foobar"), { recursive: true });
    writeFileSync(path.join(src, "foobar/real.txt"), "yes");
    symlinkSync(path.join(src, "foobar/real.txt"), path.join(src, "foo/link.txt"));

    const isolated = isolateCandidate(src, ".loopgen/challenges", { ignore: ["foo"] });
    try {
      expect(readFileSync(path.join(isolated, "foobar/real.txt"), "utf8")).toBe("yes");
      expect(() => lstatSync(path.join(isolated, "foo"))).toThrow(/ENOENT/);
    } finally {
      rmSync(isolated, { recursive: true, force: true });
    }

    // `foo-link` must not be treated as inside `foo`.
    symlinkSync(path.join(src, "foobar/real.txt"), path.join(src, "foo-link"));
    expect(() => isolateCandidate(src, ".loopgen/challenges", { ignore: ["foo"] })).toThrow(/link|special/i);
  });

  it("omits node_modules by default and symlinks it only when asked", () => {
    const src = workspace("nm");
    mkdirSync(path.join(src, "node_modules/fixture-pkg"), { recursive: true });
    writeFileSync(
      path.join(src, "node_modules/fixture-pkg/package.json"),
      JSON.stringify({ name: "fixture-pkg", type: "module", exports: "./index.mjs" }),
    );
    writeFileSync(path.join(src, "node_modules/fixture-pkg/index.mjs"), "export const EXPECTED = '42';\n");
    writeFileSync(path.join(src, "answer.txt"), "41\n");

    const omitted = isolateCandidate(src, ".loopgen/challenges");
    try {
      expect(existsSync(path.join(omitted, "answer.txt"))).toBe(true);
      expect(existsSync(path.join(omitted, "node_modules"))).toBe(false);
    } finally {
      rmSync(omitted, { recursive: true, force: true });
    }

    const explicitOmit = isolateCandidate(src, ".loopgen/challenges", { nodeModules: "omit" });
    try {
      expect(existsSync(path.join(explicitOmit, "node_modules"))).toBe(false);
    } finally {
      rmSync(explicitOmit, { recursive: true, force: true });
    }

    const linked = isolateCandidate(src, ".loopgen/challenges", { nodeModules: "symlink" });
    try {
      const link = path.join(linked, "node_modules");
      expect(lstatSync(link).isSymbolicLink()).toBe(true);
      expect(readlinkSync(link)).toBe(path.resolve(src, "node_modules"));
      expect(readFileSync(path.join(link, "fixture-pkg/index.mjs"), "utf8")).toContain("EXPECTED");

      const visible = snapshotWorkspace(linked);
      expect(visible.special).toContain("node_modules");
      const hidden = snapshotWorkspace(linked, { ignoreTopLevel: ["node_modules"] });
      expect(hidden.special).not.toContain("node_modules");
      expect([...hidden.files.keys()].some((rel) => rel === "node_modules" || rel.startsWith("node_modules/"))).toBe(
        false,
      );
      expect(hidden.files.has("answer.txt")).toBe(true);
    } finally {
      rmSync(linked, { recursive: true, force: true });
    }
    expect(existsSync(path.join(src, "node_modules/fixture-pkg/index.mjs"))).toBe(true);

    const empty = workspace("no-nm");
    writeFileSync(path.join(empty, "answer.txt"), "1");
    const noLink = isolateCandidate(empty, ".loopgen/challenges", { nodeModules: "symlink" });
    try {
      expect(existsSync(path.join(noLink, "node_modules"))).toBe(false);
      expect(existsSync(path.join(noLink, "answer.txt"))).toBe(true);
    } finally {
      rmSync(noLink, { recursive: true, force: true });
    }
  });

  it("still rejects a non-ignored symlink when nodeModules is symlink", () => {
    const src = workspace("other-link");
    mkdirSync(path.join(src, "node_modules/pkg"), { recursive: true });
    writeFileSync(path.join(src, "node_modules/pkg/index.js"), "module.exports = 1;\n");
    writeFileSync(path.join(src, "real.txt"), "ok");
    symlinkSync(path.join(src, "real.txt"), path.join(src, "link.txt"));

    expect(() => isolateCandidate(src, ".loopgen/challenges", { nodeModules: "symlink" })).toThrow(/link|special/i);
    expect(existsSync(path.join(src, "node_modules/pkg/index.js"))).toBe(true);

    const isolated = isolateCandidate(src, ".loopgen/challenges", {
      ignore: ["link.txt"],
      nodeModules: "symlink",
    });
    try {
      expect(() => lstatSync(path.join(isolated, "link.txt"))).toThrow(/ENOENT/);
      expect(lstatSync(path.join(isolated, "node_modules")).isSymbolicLink()).toBe(true);
      expect(readFileSync(path.join(isolated, "real.txt"), "utf8")).toBe("ok");
    } finally {
      rmSync(isolated, { recursive: true, force: true });
    }
  });
});

describe("challenge isolation is wired through both rounds and retry replays", () => {
  function pkgWorkspace(): { workdir: string; probe: string } {
    const workdir = path.join(root, "pkg-ws");
    mkdirSync(path.join(workdir, "node_modules/fixture-pkg"), { recursive: true });
    writeFileSync(
      path.join(workdir, "node_modules/fixture-pkg/package.json"),
      JSON.stringify({ name: "fixture-pkg", type: "module", exports: "./index.mjs" }),
    );
    writeFileSync(path.join(workdir, "node_modules/fixture-pkg/index.mjs"), "export const EXPECTED = '42';\n");
    writeFileSync(path.join(workdir, "answer.txt"), "41\n");
    const probe = [
      "import { readFileSync } from 'node:fs';",
      "import { EXPECTED } from 'fixture-pkg';",
      "if (readFileSync('answer.txt', 'utf8').trim() !== EXPECTED) { console.error('mismatch'); process.exit(10); }",
      "",
    ].join("\n");
    return { workdir, probe };
  }

  function probeDriver(probe: string): AgentDriver {
    return {
      name: "probe",
      async run(inv) {
        const dir = path.join(inv.workdir, ".loopgen/challenges");
        mkdirSync(dir, { recursive: true });
        writeFileSync(path.join(dir, "probe.mjs"), probe);
        return { ok: true, stopReason: "completed" };
      },
    };
  }

  it("passes ignore into the verifier round so a tool symlink is not an isolation error", async () => {
    const workdir = path.join(root, "ignore-ws");
    mkdirSync(path.join(workdir, ".agents/skills"), { recursive: true });
    mkdirSync(path.join(workdir, ".claude"), { recursive: true });
    writeFileSync(path.join(workdir, ".agents/skills/README.md"), "skill");
    symlinkSync(path.join(workdir, ".agents/skills"), path.join(workdir, ".claude/skills"));
    writeFileSync(path.join(workdir, "answer.txt"), "41\n");
    const probe = "if (require('fs').readFileSync('answer.txt','utf8').trim() !== '42') process.exit(10);\n";
    const writing: AgentDriver = {
      name: "probe-cjs",
      async run(inv) {
        const dir = path.join(inv.workdir, ".loopgen/challenges");
        mkdirSync(dir, { recursive: true });
        writeFileSync(path.join(dir, "probe.cjs"), probe);
        return { ok: true, stopReason: "completed" };
      },
    };

    const rejected = await settleAdversarialChallenge({
      challenge: challengeSpecSchema.parse({
        driver: { uses: "mock" },
        command: "node .loopgen/challenges/probe.cjs",
        rejectExitCodes: [10],
        onFalsified: "fail",
        timeoutMs: 5000,
      }),
      driver: writing,
      workdir,
      runId: "ignore-off",
      iteration: 0,
      iterationsRemaining: false,
      rounds: [],
      log: silentLogger,
      requirements: "answer must be 42",
    });
    expect(rejected.action).toBe("error");
    expect(rejected.rounds[0]?.feedback).toMatch(/link|special/i);

    const allowed = await settleAdversarialChallenge({
      challenge: challengeSpecSchema.parse({
        driver: { uses: "mock" },
        command: "node .loopgen/challenges/probe.cjs",
        rejectExitCodes: [10],
        onFalsified: "fail",
        timeoutMs: 5000,
        ignore: [".claude"],
      }),
      driver: writing,
      workdir,
      runId: "ignore-on",
      iteration: 0,
      iterationsRemaining: false,
      rounds: [],
      log: silentLogger,
      requirements: "answer must be 42",
    });
    expect(allowed.action).toBe("falsified");
    expect(allowed.rounds[0]).toMatchObject({ status: "falsified", exitCode: 10 });
    expect(allowed.rounds[0]?.feedback).not.toMatch(/unsafe files/i);
  });

  it("symlinks node_modules for the verifier round and for retry replays", async () => {
    const { workdir, probe } = pkgWorkspace();
    const driver = probeDriver(probe);
    const fields = {
      driver: { uses: "mock" },
      command: "node .loopgen/challenges/probe.mjs",
      rejectExitCodes: [10],
      onFalsified: "retry" as const,
      timeoutMs: 5000,
    };

    const withoutLink = await settleAdversarialChallenge({
      challenge: challengeSpecSchema.parse({ ...fields, nodeModules: "omit" }),
      driver,
      workdir,
      runId: "nm-omit",
      iteration: 0,
      iterationsRemaining: true,
      rounds: [],
      log: silentLogger,
      requirements: "answer must be 42",
    });
    expect(withoutLink.action).toBe("error");
    expect(withoutLink.rounds[0]?.status).toBe("error");
    expect(withoutLink.rounds[0]?.feedback).not.toMatch(/unsafe files/i);

    const falsified = await settleAdversarialChallenge({
      challenge: challengeSpecSchema.parse({ ...fields, nodeModules: "symlink" }),
      driver,
      workdir,
      runId: "nm-link",
      iteration: 0,
      iterationsRemaining: true,
      rounds: [],
      log: silentLogger,
      requirements: "answer must be 42",
    });
    expect(falsified.action).toBe("continue");
    expect(falsified.rounds[0]).toMatchObject({ status: "falsified", exitCode: 10 });
    expect(falsified.rounds[0]?.feedback).not.toMatch(/unsafe files/i);
    expect(falsified.rounds[0]?.scopeViolations).toBeUndefined();

    writeFileSync(path.join(workdir, "answer.txt"), "42\n");
    const prior = falsified.rounds[0] as AdversarialChallengeRound;
    const survived = await settleAdversarialChallenge({
      challenge: challengeSpecSchema.parse({ ...fields, nodeModules: "symlink" }),
      driver,
      workdir,
      runId: "nm-replay",
      iteration: 1,
      iterationsRemaining: false,
      rounds: [prior],
      log: silentLogger,
      requirements: "answer must be 42",
    });
    expect(survived.action).toBe("survived");
    expect(survived.rounds).toHaveLength(2);
    expect(survived.rounds[1]).toMatchObject({ status: "survived", exitCode: 0 });
    expect(existsSync(path.join(workdir, "node_modules/fixture-pkg/index.mjs"))).toBe(true);
  });
});

describe("iterationTimeoutMs does not cancel post-turn evaluation", () => {
  function checkFile(dir: string): void {
    writeFileSync(path.join(dir, "answer.txt"), "0\n");
    writeFileSync(
      path.join(dir, "check.cjs"),
      [
        "const v = require('fs').readFileSync('answer.txt', 'utf8').trim();",
        "if (v !== '42') { console.error('EXPECTED_42 got ' + v); process.exit(1); }",
        "",
      ].join("\n"),
    );
  }

  it("evaluates a timed-out partial edit and continues", async () => {
    checkFile(root);
    const spec = parseSpec({
      name: "driver-timeout-recovery",
      profile: "supervised",
      requirements: "Write 42 to answer.txt",
      driver: {
        uses: "mock",
        options: {
          steps: [
            {
              files: { "answer.txt": "21\n" },
              run: "node -e \"setTimeout(() => {}, 5000)\"",
              summary: "partial work",
            },
            { files: { "answer.txt": "42\n" }, summary: "finished 42" },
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
      limits: { maxIterations: 2, iterationTimeoutMs: 250, baseline: "strict" },
    });

    const report = await engine().run(spec, { baseDir: root });
    expect(report.outcome).toBe("success");
    expect(report.iterations).toHaveLength(2);
    expect(report.iterations[0]?.evaluations[0]).toMatchObject({ ok: true, passed: false });
    expect(report.iterations[0]?.warnings).toContain(TIMEOUT_WARNING);
    expect(report.iterations[1]?.evaluations[0]).toMatchObject({ ok: true, passed: true });
    expect(report.iterations[1]?.warnings ?? []).not.toContain(TIMEOUT_WARNING);
  });

  it("lets a timed-out agent pass when the partial workspace already satisfies the checks", async () => {
    checkFile(root);
    const spec = parseSpec({
      name: "driver-timeout-already-green",
      profile: "supervised",
      requirements: "Write 42 to answer.txt",
      driver: {
        uses: "mock",
        options: {
          steps: [
            {
              files: { "answer.txt": "42\n" },
              run: "node -e \"setTimeout(() => {}, 5000)\"",
              summary: "wrote 42 then hung",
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
      limits: { maxIterations: 2, iterationTimeoutMs: 250, baseline: "strict" },
    });

    const report = await engine().run(spec, { baseDir: root });
    expect(report.outcome).toBe("success");
    expect(report.iterations).toHaveLength(1);
    expect(report.iterations[0]?.evaluations[0]).toMatchObject({ ok: true, passed: true });
    expect(report.iterations[0]?.warnings).toContain(TIMEOUT_WARNING);
    expect(report.iterations[0]?.warnings.some((w) => /did not complete/i.test(w))).toBe(true);
  });

  it("aborts evaluators on maxDurationMs and does not call that an iteration timeout", async () => {
    writeFileSync(path.join(root, "answer.txt"), "0\n");
    const spec = parseSpec({
      name: "run-deadline",
      requirements: "x",
      driver: {
        uses: "mock",
        options: { steps: [{ files: { "answer.txt": "42\n" }, summary: "instant" }] },
      },
      evaluators: [
        {
          uses: "command",
          as: "hang",
          options: { command: "node -e \"setTimeout(() => {}, 8000)\"" },
        },
      ],
      limits: { maxIterations: 2, maxDurationMs: 1200, iterationTimeoutMs: 30000, baseline: false },
    });

    const started = Date.now();
    const report = await engine().run(spec, { baseDir: root });
    expect(Date.now() - started).toBeLessThan(5000);
    expect(report.outcome).toBe("budget-exceeded");
    expect(report.success).toBe(false);
    expect(report.iterations).toHaveLength(1);
    expect(report.iterations[0]?.durationMs).toBeLessThan(5000);
    expect(report.iterations[0]?.evaluations[0]?.ok).toBe(false);
    expect(report.iterations[0]?.evaluations[0]?.passed).toBe(false);
    expect(report.iterations[0]?.warnings ?? []).not.toContain(TIMEOUT_WARNING);
  });

  it("does not label an external abort as an iteration timeout", async () => {
    const ctrl = new AbortController();
    const regs = createDefaultRegistries();
    const driver: AgentDriver = {
      name: "abort-run",
      async run(inv) {
        writeFileSync(path.join(inv.workdir, "answer.txt"), "42\n");
        ctrl.abort();
        return { ok: true, stopReason: "completed", changedFiles: ["answer.txt"] };
      },
    };
    regs.drivers.register(driver);
    const spec = parseSpec({
      name: "external-abort",
      requirements: "x",
      driver: { uses: "abort-run" },
      evaluators: [
        { uses: "command", as: "check", options: { command: "node -e \"process.exit(0)\"" } },
      ],
      limits: { maxIterations: 2, iterationTimeoutMs: 5000, baseline: false },
    });

    const report = await new LoopEngine(regs, silentLogger).run(spec, { baseDir: root, signal: ctrl.signal });
    expect(report.outcome).toBe("aborted");
    expect(report.iterations[0]?.evaluations).toEqual([]);
    expect(report.iterations[0]?.warnings ?? []).not.toContain(TIMEOUT_WARNING);
  });

  it("rejects challengeDir overlapping symlinked node_modules without deleting files from the original workspace", () => {
    const src = path.join(root, "overlap-ws");
    mkdirSync(path.join(src, "node_modules/probe"), { recursive: true });
    writeFileSync(path.join(src, "node_modules/probe/keep.txt"), "precious");

    expect(() =>
      parseSpec({
        name: "overlap-spec",
        requirements: "x",
        driver: { uses: "mock" },
        evaluators: [{ uses: "command", as: "c", options: { command: "true" } }],
        challenge: {
          driver: { uses: "mock" },
          command: "node node_modules/probe/p.cjs",
          challengeDir: "node_modules/probe",
          nodeModules: "symlink",
        },
      }),
    ).toThrow(/cannot overlap symlinked node_modules/);

    expect(() =>
      parseSpec({
        name: "overlap-exact",
        requirements: "x",
        driver: { uses: "mock" },
        evaluators: [{ uses: "command", as: "c", options: { command: "true" } }],
        challenge: {
          driver: { uses: "mock" },
          command: "node node_modules/p.cjs",
          challengeDir: "node_modules",
          nodeModules: "symlink",
        },
      }),
    ).toThrow(/cannot overlap symlinked node_modules/);

    expect(() =>
      isolateCandidate(src, "node_modules/probe", { nodeModules: "symlink" }),
    ).toThrow(/cannot overlap symlinked node_modules/);
    expect(existsSync(path.join(src, "node_modules/probe/keep.txt"))).toBe(true);
    expect(readFileSync(path.join(src, "node_modules/probe/keep.txt"), "utf8")).toBe("precious");
  });
});
