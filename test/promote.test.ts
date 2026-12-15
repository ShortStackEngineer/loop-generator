import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import {
  applyPromotion,
  loadPromotableReport,
  planPromotion,
  PromotionConflictError,
  PromotionInputError,
  promoteFromReportFile,
  rewriteCommand,
  sanitizePromotionSlug,
  type PromotableReport,
  type PromotableRound,
  type PromotionPlan,
} from "../src/promote";
import { loadSpecFile } from "../src/core/spec";
import {
  LoopEngine,
  PromotionConflictError as ExportedConflict,
  PromotionInputError as ExportedInput,
  applyPromotion as exportedApply,
  createDefaultRegistries,
  loadPromotableReport as exportedLoad,
  planPromotion as exportedPlan,
  promoteFromReportFile as exportedPromote,
  silentLogger,
} from "../src/index";

let root: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "loopgen-promote-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function round(over: Partial<PromotableRound> & Pick<PromotableRound, "round">): PromotableRound {
  return {
    iteration: 0,
    status: "falsified",
    exitCode: 10,
    artifacts: [{ path: ".loopgen/challenges/probe.cjs", content: "probe\n" }],
    feedback: "rejected with exit 10",
    command: "node .loopgen/challenges/probe.cjs",
    rejectExitCodes: [10],
    timeoutMs: 5000,
    ...over,
  };
}

function report(rounds: PromotableRound[], spec = "answer-check"): PromotableReport {
  const status = rounds.some((entry) => entry.status === "falsified") ? "falsified" : rounds[0]?.status ?? "error";
  return { spec, challenge: { status, rounds } };
}

function writeReport(name: string, body: unknown): string {
  const file = path.join(root, name);
  writeFileSync(file, typeof body === "string" ? body : JSON.stringify(body));
  return file;
}

function writeSpec(dir = root, workspaceDir = "."): string {
  const file = path.join(dir, "task.loop.yaml");
  writeFileSync(
    file,
    JSON.stringify(
      {
        version: 1,
        name: "answer-check",
        workspace: { dir: workspaceDir },
        requirements: "Write 42 to answer.txt",
        driver: {
          uses: "mock",
          options: {
            steps: [{ files: { ".loopgen/challenges/probe.cjs": "ignored\n" }, summary: "probe" }],
          },
        },
        evaluators: [
          {
            uses: "command",
            as: "primary",
            options: { command: "node primary.cjs", timeoutMs: 1000 },
            guard: ["primary.cjs"],
          },
        ],
        success: { type: "all-pass" },
        limits: { maxIterations: 2, baseline: "strict", specGuard: "error", evaluatorGuard: "error" },
        challenge: {
          driver: { uses: "mock", options: {} },
          command: "node .loopgen/challenges/probe.cjs",
          rejectExitCodes: [10],
          onFalsified: "fail",
          timeoutMs: 5000,
        },
      },
      null,
      2,
    ),
  );
  return file;
}

function packet(rounds: PromotableRound[]): unknown {
  return {
    kind: "loopgen.challenge",
    version: 1,
    runId: "run-1",
    requirements: "Write 42",
    startedAt: "2026-01-01T00:00:00.000Z",
    endedAt: "2026-01-01T00:00:01.000Z",
    spec: "answer-check",
    outcome: "falsified",
    reason: "falsified",
    warnings: [],
    iterations: [],
    challenge: report(rounds).challenge,
  };
}

describe("sanitizePromotionSlug", () => {
  it("collapses invalid characters, trims edge dashes, and falls back", () => {
    expect(sanitizePromotionSlug("Abs Sum!")).toBe("abs-sum");
    expect(sanitizePromotionSlug("  Foo__Bar  ")).toBe("foo-bar");
    expect(sanitizePromotionSlug("---")).toBe("promoted");
    expect(sanitizePromotionSlug("")).toBe("promoted");
    expect(sanitizePromotionSlug(undefined)).toBe("promoted");
    expect(sanitizePromotionSlug("already-ok-9")).toBe("already-ok-9");
    expect(sanitizePromotionSlug("foo--bar")).toBe("foo--bar");
  });
});

describe("rewriteCommand", () => {
  it("replaces longer artifact paths first and does not rescan inserted text", () => {
    const command = rewriteCommand("node ab && node a && node ab", [
      { from: "a", to: "dest/a" },
      { from: "ab", to: "dest/ab" },
      { from: "", to: "ignored" },
    ]);
    expect(command).toBe("node dest/ab && node dest/a && node dest/ab");
  });
});

describe("loadPromotableReport", () => {
  it("accepts a LoopReport and a ChallengePacket, ignoring unrelated fields", () => {
    const rounds = [round({ round: 0 }), round({ round: 1, status: "survived", artifacts: [], exitCode: 0, feedback: "survived" })];
    const saved = writeReport("run.json", {
      ...report(rounds),
      outcome: "falsified",
      success: false,
      iterations: [],
      runId: "run-1",
    });
    const loaded = loadPromotableReport(saved);
    expect(loaded.spec).toBe("answer-check");
    expect(loaded.challenge.rounds).toHaveLength(2);

    const packetFile = writeReport("challenge.json", packet(rounds));
    expect(loadPromotableReport(packetFile).challenge.rounds[0]?.artifacts[0]?.path).toBe(
      ".loopgen/challenges/probe.cjs",
    );
  });

  it("rejects missing files, non-objects, corrupt JSON, and schema mismatches", () => {
    expect(() => loadPromotableReport(path.join(root, "missing.json"))).toThrow(PromotionInputError);
    expect(() => loadPromotableReport(writeReport("null.json", "null"))).toThrow(/JSON object/);
    expect(() => loadPromotableReport(writeReport("array.json", "[1]"))).toThrow(/JSON object/);
    expect(() => loadPromotableReport(writeReport("corrupt.json", "{not json"))).toThrow(/JSON/);
    expect(() => loadPromotableReport(writeReport("empty.json", { spec: "x", outcome: "success", iterations: [] }))).toThrow(
      /no challenge\.rounds/,
    );
    expect(() =>
      loadPromotableReport(writeReport("bad-round.json", { spec: "x", challenge: { status: "falsified", rounds: [{ round: 0 }] } })),
    ).toThrow(/Invalid report/);
  });

  it("rejects reports with no promotable falsified artifacts", () => {
    const survived = writeReport(
      "survived.json",
      report([round({ round: 0, status: "survived", artifacts: [], exitCode: 0, feedback: "ok" })]),
    );
    expect(() => loadPromotableReport(survived)).toThrow(/no falsified rounds/);

    const emptyArtifacts = writeReport("empty-art.json", report([round({ round: 0, artifacts: [] })]));
    expect(() => loadPromotableReport(emptyArtifacts)).toThrow(/no falsified rounds/);
  });

  it("rejects unsafe artifact paths before any directory is created", () => {
    const cases = ["../../pwn.cjs", "/tmp/pwn.cjs", "foo//bar.cjs", "foo/../bar.cjs", "foo\\bar.cjs", "", "foo/./bar.cjs"];
    for (const artifactPath of cases) {
      const file = writeReport(
        `unsafe-${artifactPath.replace(/[^a-z0-9]+/gi, "_") || "empty"}.json`,
        report([round({ round: 0, artifacts: [{ path: artifactPath, content: "bad" }], command: "node probe.cjs" })]),
      );
      expect(() => loadPromotableReport(file), artifactPath).toThrow(/Unsafe artifact path/);
    }
    expect(existsSync(path.join(root, "pwn.cjs"))).toBe(false);

    const mixed = writeReport(
      "mixed-unsafe.json",
      report([
        round({ round: 0, status: "survived", artifacts: [{ path: "../x.js", content: "nope" }], exitCode: 0 }),
        round({ round: 1 }),
      ]),
    );
    expect(() => loadPromotableReport(mixed)).toThrow(/Unsafe artifact path/);
  });
});

describe("planPromotion", () => {
  it("sanitizes the slug from name, then spec, then the fallback", () => {
    const base = report([round({ round: 0 })]);
    expect(planPromotion(base, { cwd: root, to: "out" }).slug).toBe("answer-check");
    expect(planPromotion({ challenge: base.challenge }, { cwd: root, to: "out" }).slug).toBe("promoted");
    expect(planPromotion(base, { cwd: root, name: "Abs Sum!", to: "out" }).slug).toBe("abs-sum");
    expect(planPromotion(base, { cwd: root, name: "", to: "out" }).slug).toBe("promoted");
  });

  it("strips loopgen prefixes and rewrites the command to workspace-relative paths", () => {
    const specFile = writeSpec();
    const planned = planPromotion(
      report([
        round({
          round: 2,
          command: "node .loopgen/challenges/nested/probe.cjs && node .loopgen/custom/helper.cjs && node checks/plain.cjs",
          artifacts: [
            { path: ".loopgen/challenges/nested/probe.cjs", content: "probe" },
            { path: ".loopgen/custom/helper.cjs", content: "help" },
            { path: "checks/plain.cjs", content: "plain" },
          ],
        }),
      ]),
      { cwd: root, to: "test/promoted", specFile, name: "Abs Sum!" },
    );

    expect(planned.promotedRounds).toEqual([2]);
    expect(planned.files.map((file) => file.targetPath)).toEqual([
      "test/promoted/abs-sum-round-2/nested/probe.cjs",
      "test/promoted/abs-sum-round-2/custom/helper.cjs",
      "test/promoted/abs-sum-round-2/checks/plain.cjs",
    ]);
    expect(planned.evaluators[0]).toMatchObject({
      round: 2,
      alias: "promoted-abs-sum-r2",
      timeoutMs: 5000,
      guard: [
        "test/promoted/abs-sum-round-2/nested/probe.cjs",
        "test/promoted/abs-sum-round-2/custom/helper.cjs",
        "test/promoted/abs-sum-round-2/checks/plain.cjs",
      ],
    });
    expect(planned.evaluators[0]?.command).toBe(
      "node test/promoted/abs-sum-round-2/nested/probe.cjs && node test/promoted/abs-sum-round-2/custom/helper.cjs && node test/promoted/abs-sum-round-2/checks/plain.cjs",
    );
    expect(existsSync(path.join(root, "test"))).toBe(false);
  });

  it("selects every promotable round or one requested round", () => {
    const body = report([
      round({ round: 0, status: "survived", artifacts: [], exitCode: 0, feedback: "ok" }),
      round({ round: 1, artifacts: [] }),
      round({ round: 2, artifacts: [{ path: "keep.cjs", content: "k" }], command: "node keep.cjs" }),
    ]);
    expect(planPromotion(body, { cwd: root }).promotedRounds).toEqual([2]);

    const only = planPromotion(body, { cwd: root, round: 2 });
    expect(only.files).toHaveLength(1);

    expect(() => planPromotion(body, { cwd: root, round: 9 })).toThrow(/Unknown round 9/);
    expect(() => planPromotion(body, { cwd: root, round: 0 })).toThrow(/not a falsified round/);
    expect(() => planPromotion(body, { cwd: root, round: 1 })).toThrow(/not a falsified round/);
    expect(() => planPromotion(body, { cwd: root, round: -1 })).toThrow(/Invalid round/);
    expect(() => planPromotion(body, { cwd: root, round: 1.5 })).toThrow(/Invalid round/);
    expect(() => planPromotion(body, { cwd: root, to: "  " })).toThrow(/non-empty path/);
    expect(() => planPromotion(body, { cwd: root, specFile: "  " })).toThrow(/non-empty path/);
  });

  it("rejects duplicate destinations and paths outside the spec workspace", () => {
    const colliding = report([
      round({
        round: 0,
        artifacts: [
          { path: ".loopgen/challenges/probe.cjs", content: "a" },
          { path: ".loopgen/probe.cjs", content: "b" },
        ],
        command: "node .loopgen/challenges/probe.cjs",
      }),
    ]);
    expect(() => planPromotion(colliding, { cwd: root, to: "out" })).toThrow(/Duplicate promotion destination/);

    const specFile = writeSpec(root, "nested");
    mkdirSync(path.join(root, "nested"));
    expect(() =>
      planPromotion(report([round({ round: 0 })]), { cwd: root, to: "outside", specFile }),
    ).toThrow(/outside the spec workspace/);

    expect(() => planPromotion(report([round({ round: 0 })]), { cwd: root, specFile: "missing.loop.yaml" })).toThrow(
      PromotionInputError,
    );
  });

  it("refuses a report object that has no challenge rounds", () => {
    expect(() => planPromotion({} as PromotableReport, { cwd: root })).toThrow(/no challenge\.rounds/);
    expect(() =>
      planPromotion({ challenge: { status: "falsified", rounds: null } } as unknown as PromotableReport, { cwd: root }),
    ).toThrow(/no challenge\.rounds/);
  });

  it("orders rounds by iteration, rejects duplicate aliases, and shows paths outside cwd", () => {
    const ordered = planPromotion(
      report([
        round({ round: 1, iteration: 5, artifacts: [{ path: "late.cjs", content: "l" }], command: "node late.cjs" }),
        round({ round: 1, iteration: 1, artifacts: [{ path: "early.cjs", content: "e" }], command: "node early.cjs" }),
      ]),
      { to: path.join(root, "ordered") },
    );
    expect(ordered.cwd).toBe(path.resolve(process.cwd()));
    expect(ordered.files.map((file) => file.originalPath)).toEqual(["early.cjs", "late.cjs"]);

    expect(() =>
      planPromotion(report([round({ round: 0, status: "survived", artifacts: [], exitCode: 0, feedback: "ok" })]), {
        cwd: root,
      }),
    ).toThrow(/no falsified rounds/);
    expect(() => planPromotion({ spec: "x", challenge: { status: "error", rounds: [] } }, { cwd: root, round: 3 })).toThrow(
      /\(none\)/,
    );
    expect(() => planPromotion(report([round({ round: 0 })]), { cwd: root, round: "0" as unknown as number })).toThrow(
      /Invalid round/,
    );

    const specFile = writeSpec();
    expect(() =>
      planPromotion(
        report([
          round({ round: 4, iteration: 0, artifacts: [{ path: "a.cjs", content: "a" }], command: "node a.cjs" }),
          round({ round: 4, iteration: 1, artifacts: [{ path: "b.cjs", content: "b" }], command: "node b.cjs" }),
        ]),
        { cwd: root, specFile, to: "out" },
      ),
    ).toThrow(/Duplicate evaluator alias "promoted-answer-check-r4"/);

    const outside = path.resolve(root, "..", `promote-outside-${process.pid}`);
    const escaped = planPromotion(report([round({ round: 0 })]), { cwd: root, to: outside });
    expect(path.isAbsolute(escaped.files[0]!.targetPath)).toBe(true);
    expect(escaped.files[0]!.targetPath).toContain("answer-check-round-0");
  });
});

describe("applyPromotion", () => {
  function planFor(options: { spec?: boolean; to?: string; name?: string; round?: number } = {}): {
    plan: PromotionPlan;
    specFile?: string;
  } {
    const specFile = options.spec ? writeSpec() : undefined;
    const file = writeReport("run.json", report([round({ round: 0 })]));
    const loaded = loadPromotableReport(file);
    const plan = planPromotion(loaded, {
      cwd: root,
      to: options.to ?? "test/promoted",
      specFile,
      name: options.name,
      round: options.round,
    });
    return { plan, specFile };
  }

  it("dry-run reports the plan and writes nothing, including when --spec is set", () => {
    const { plan, specFile } = planFor({ spec: true });
    const original = readFileSync(specFile!, "utf8");
    const result = applyPromotion(plan, { dryRun: true, source: "/tmp/run.json" });
    expect(result).toMatchObject({
      source: "/tmp/run.json",
      dryRun: true,
      promotedRounds: [0],
      specUpdated: false,
    });
    expect(result.files).toHaveLength(1);
    expect(result.evaluators[0]?.alias).toBe("promoted-answer-check-r0");
    expect(existsSync(path.join(root, "test"))).toBe(false);
    expect(readFileSync(specFile!, "utf8")).toBe(original);
  });

  it("writes artifacts, appends a guarded evaluator, and re-validates the spec", () => {
    const { plan, specFile } = planFor({ spec: true });
    const result = applyPromotion(plan, { source: path.join(root, "run.json") });
    expect(result.specUpdated).toBe(true);
    expect(result.dryRun).toBe(false);
    const target = path.join(root, result.files[0]!.targetPath);
    expect(readFileSync(target, "utf8")).toBe("probe\n");

    const updated = loadSpecFile(specFile!);
    const added = updated.spec.evaluators.find((evaluator) => evaluator.as === "promoted-answer-check-r0");
    const primary = updated.spec.evaluators.find((evaluator) => evaluator.as === "primary");
    expect(primary).toBeDefined();
    expect(added).toMatchObject({
      uses: "command",
      options: {
        command: "node test/promoted/answer-check-round-0/probe.cjs",
        timeoutMs: 5000,
      },
      guard: ["test/promoted/answer-check-round-0/probe.cjs"],
    });
    expect(readdirSync(path.dirname(specFile!)).filter((name) => name.includes(".promote.tmp"))).toEqual([]);
    const yaml = parseYaml(readFileSync(specFile!, "utf8")) as { evaluators: { as: string }[] };
    expect(yaml.evaluators.map((evaluator) => evaluator.as)).toEqual(["primary", "promoted-answer-check-r0"]);
  });

  it("refuses existing files and aliases without partial writes, then replaces them with --force", () => {
    const first = promoteFromReportFile(writeReport("run.json", report([round({ round: 0 })])), {
      cwd: root,
      to: "test/promoted",
      specFile: writeSpec(),
    });
    const target = path.join(root, first.files[0]!.targetPath);
    writeFileSync(target, "// human edit\n");
    const specFile = path.join(root, "task.loop.yaml");
    const specBefore = readFileSync(specFile, "utf8");

    expect(() =>
      promoteFromReportFile(path.join(root, "run.json"), { cwd: root, to: "test/promoted", specFile }),
    ).toThrow(PromotionConflictError);
    expect(readFileSync(target, "utf8")).toBe("// human edit\n");
    expect(readFileSync(specFile, "utf8")).toBe(specBefore);

    const forced = promoteFromReportFile(path.join(root, "run.json"), {
      cwd: root,
      to: "test/promoted",
      specFile,
      force: true,
    });
    expect(forced.specUpdated).toBe(true);
    expect(readFileSync(target, "utf8")).toBe("probe\n");
    const aliases = (parseYaml(readFileSync(specFile, "utf8")) as { evaluators: { as: string }[] }).evaluators.map(
      (evaluator) => evaluator.as,
    );
    expect(aliases.filter((alias) => alias === "promoted-answer-check-r0")).toHaveLength(1);
  });

  it("reports file and alias conflicts together and leaves a dry run conflict unwritten", () => {
    const specFile = writeSpec();
    const file = writeReport("run.json", report([round({ round: 0 })]));
    promoteFromReportFile(file, { cwd: root, to: "out", specFile, name: "case" });
    let caught: unknown;
    try {
      promoteFromReportFile(file, { cwd: root, to: "out", specFile, name: "case", dryRun: true });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(PromotionConflictError);
    const conflict = caught as PromotionConflictError;
    expect(conflict.exitCode).toBe(1);
    expect(conflict.conflicts.length).toBeGreaterThanOrEqual(2);
    expect(conflict.message).toMatch(/No files were written/);
    expect(conflict.message).toMatch(/--force/);
  });

  it("rolls back a partial write when a later destination cannot be created", () => {
    const body = report([
      round({
        round: 0,
        command: "node .loopgen/challenges/keep.cjs",
        artifacts: [
          { path: ".loopgen/challenges/keep.cjs", content: "new\n" },
          { path: ".loopgen/challenges/dir/child.cjs", content: "child\n" },
        ],
      }),
    ]);
    const blocked = path.join(root, "out", "case-round-0");
    mkdirSync(blocked, { recursive: true });
    writeFileSync(path.join(blocked, "keep.cjs"), "original\n");
    writeFileSync(path.join(blocked, "dir"), "not-a-directory");

    expect(() =>
      promoteFromReportFile(writeReport("run.json", body), { cwd: root, to: "out", name: "case", force: true }),
    ).toThrow(/Failed to write promotion/);
    expect(readFileSync(path.join(blocked, "keep.cjs"), "utf8")).toBe("original\n");
    expect(existsSync(path.join(blocked, "dir", "child.cjs"))).toBe(false);
  });

  it("does not create the destination when the first file already exists", () => {
    const dest = path.join(root, "out", "answer-check-round-0");
    mkdirSync(dest, { recursive: true });
    const target = path.join(dest, "probe.cjs");
    writeFileSync(target, "keep");
    const siblingDir = path.join(root, "out", "answer-check-round-1");
    expect(() =>
      promoteFromReportFile(
        writeReport(
          "two.json",
          report([
            round({ round: 0 }),
            round({
              round: 1,
              artifacts: [{ path: ".loopgen/challenges/other.cjs", content: "o" }],
              command: "node .loopgen/challenges/other.cjs",
            }),
          ]),
        ),
        { cwd: root, to: "out" },
      ),
    ).toThrow(PromotionConflictError);
    expect(readFileSync(target, "utf8")).toBe("keep");
    expect(existsSync(siblingDir)).toBe(false);
  });

  it("rejects a spec that cannot be updated and a spec that is not a mapping", () => {
    const plan = planPromotion(report([round({ round: 0 })]), { cwd: root, to: "out" });
    plan.specFile = path.join(root, "missing.loop.yaml");
    expect(() => applyPromotion(plan)).toThrow(/Could not read spec/);

    const broken = path.join(root, "broken.loop.yaml");
    writeFileSync(broken, "[\n  1\n]\n");
    plan.specFile = broken;
    expect(() => applyPromotion(plan)).toThrow(/not a YAML mapping/);

    const invalid = path.join(root, "invalid.loop.yaml");
    writeFileSync(invalid, "version: 1\nname: only-name\n");
    plan.specFile = invalid;
    expect(() => applyPromotion(plan)).toThrow(PromotionInputError);

    const garbage = path.join(root, "garbage.loop.yaml");
    writeFileSync(garbage, ":\n  - [\n");
    plan.specFile = garbage;
    expect(() => applyPromotion(plan)).toThrow(/Could not parse spec/);
  });

  it("classifies odd evaluator entries and a null spec document when checking conflicts", () => {
    const odd = path.join(root, "odd.loop.yaml");
    writeFileSync(
      odd,
      [
        "version: 1",
        "name: n",
        "requirements: do it",
        "driver: { uses: mock }",
        "evaluators:",
        "  - null",
        "  - nope",
        '  - { as: "" }',
        "  - { as: 4 }",
        "  - { as: taken }",
        "",
      ].join("\n"),
    );
    const plan = planPromotion(report([round({ round: 0 })]), { cwd: root, to: "out" });
    plan.specFile = odd;
    plan.evaluators = [{ round: 0, alias: "taken", command: "node probe.cjs", timeoutMs: 1000, guard: ["probe.cjs"] }];
    expect(() => applyPromotion(plan)).toThrow(/Evaluator alias already exists in/);
    expect(existsSync(path.join(root, "out"))).toBe(false);

    const blank = path.join(root, "blank.loop.yaml");
    writeFileSync(blank, "null\n");
    plan.specFile = blank;
    plan.evaluators = [];
    expect(() => applyPromotion(plan)).toThrow(/not a YAML mapping/);
  });

  it("rolls back a newly created file when a later write fails", () => {
    const blocked = path.join(root, "fresh", "case-round-0");
    mkdirSync(blocked, { recursive: true });
    writeFileSync(path.join(blocked, "dir"), "not-a-directory");
    expect(() =>
      promoteFromReportFile(
        writeReport(
          "fresh.json",
          report([
            round({
              round: 0,
              command: "node .loopgen/challenges/keep.cjs",
              artifacts: [
                { path: ".loopgen/challenges/keep.cjs", content: "new\n" },
                { path: ".loopgen/challenges/dir/child.cjs", content: "child\n" },
              ],
            }),
          ]),
        ),
        { cwd: root, to: "fresh", name: "case" },
      ),
    ).toThrow(/Failed to write promotion/);
    expect(existsSync(path.join(blocked, "keep.cjs"))).toBe(false);
  });

  it("rolls back promoted files when the spec directory cannot be updated", () => {
    const locked = path.join(root, "locked");
    mkdirSync(locked);
    const specFile = writeSpec(locked, "..");
    const before = readFileSync(specFile, "utf8");
    chmodSync(locked, 0o555);
    try {
      expect(() =>
        promoteFromReportFile(writeReport("locked.json", report([round({ round: 0 })])), {
          cwd: root,
          to: "locked-out",
          specFile,
        }),
      ).toThrow(/Failed to write promotion/);
      expect(existsSync(path.join(root, "locked-out", "answer-check-round-0", "probe.cjs"))).toBe(false);
      expect(readFileSync(specFile, "utf8")).toBe(before);
    } finally {
      chmodSync(locked, 0o755);
    }
  });

  it("resolves the report path from the process cwd when cwd is omitted", () => {
    const file = writeReport("abs.json", report([round({ round: 0 })]));
    const result = promoteFromReportFile(file, { to: path.join(root, "abs-out") });
    expect(result.source).toBe(path.resolve(file));
    expect(readFileSync(path.join(root, "abs-out", "answer-check-round-0", "probe.cjs"), "utf8")).toBe("probe\n");
  });

  it("promotes without a spec and records an empty evaluator list", () => {
    const result = promoteFromReportFile(writeReport("run.json", report([round({ round: 0 })])), {
      cwd: root,
      to: "case",
    });
    expect(result.evaluators).toEqual([]);
    expect(result.specUpdated).toBe(false);
    expect(readFileSync(path.join(root, result.files[0]!.targetPath), "utf8")).toBe("probe\n");
  });
});

describe("public API", () => {
  it("re-exports the promotion library from the package entrypoint", () => {
    expect(exportedLoad).toBe(loadPromotableReport);
    expect(exportedPlan).toBe(planPromotion);
    expect(exportedApply).toBe(applyPromotion);
    expect(exportedPromote).toBe(promoteFromReportFile);
    expect(new ExportedInput("bad").exitCode).toBe(2);
    expect(new ExportedConflict("clash").exitCode).toBe(1);
    expect(new ExportedInput("bad").name).toBe("PromotionInputError");
  });
});

describe("promote CLI", () => {
  const tsx = path.resolve("node_modules/.bin/tsx");
  const cli = path.resolve("src/cli/index.ts");

  function run(args: string[], cwd = root) {
    const result = spawnSync(tsx, [cli, "promote", ...args], { cwd, encoding: "utf8", timeout: 20000 });
    let json: unknown;
    try {
      json = JSON.parse(result.stdout);
    } catch {
      /* human summary */
    }
    return { code: result.status, stdout: result.stdout, stderr: result.stderr, json };
  }

  it("prints help and a human summary, and honors --json / --dry-run / exit codes", () => {
    const help = spawnSync(tsx, [cli, "promote", "--help"], { cwd: root, encoding: "utf8", timeout: 20000 });
    expect(help.status).toBe(0);
    expect(help.stdout).toMatch(/--dry-run/);
    expect(help.stdout).toMatch(/--force/);

    const specFile = writeSpec();
    const reportFile = writeReport("run.json", report([round({ round: 0 })]));
    const dest = path.join(root, "test/promoted");

    const dry = run([reportFile, "--to", dest, "--spec", specFile, "--dry-run", "--json"]);
    expect(dry.code, dry.stderr).toBe(0);
    expect(dry.json).toMatchObject({ dryRun: true, promotedRounds: [0], specUpdated: false });
    expect(existsSync(dest)).toBe(false);

    const summary = run([reportFile, "--to", dest, "--spec", specFile, "--name", "custom"]);
    expect(summary.code, summary.stderr).toBe(0);
    expect(summary.stdout).toMatch(/Promoted counterexamples/);
    expect(summary.stdout).toMatch(/custom-round-0/);
    expect(existsSync(path.join(dest, "custom-round-0", "probe.cjs"))).toBe(true);

    const again = run([reportFile, "--to", dest, "--spec", specFile, "--name", "custom", "--json"]);
    expect(again.code).toBe(1);
    expect(again.stderr).toMatch(/--force/);

    const badRound = run([reportFile, "--to", dest, "--round", "nope"]);
    expect(badRound.code).toBe(2);
    expect(badRound.stderr).toMatch(/Invalid --round/);

    const missingRound = run([reportFile, "--to", path.join(root, "other"), "--round", "4"]);
    expect(missingRound.code).toBe(2);

    const corrupt = writeReport("corrupt.json", "{");
    expect(run([corrupt, "--to", path.join(root, "unused")]).code).toBe(2);

    const unsafe = writeReport(
      "unsafe.json",
      report([round({ round: 0, artifacts: [{ path: "../../pwn.cjs", content: "bad" }] })]),
    );
    const unsafeDest = path.join(root, "unsafe-out");
    expect(run([unsafe, "--to", unsafeDest]).code).toBe(2);
    expect(existsSync(unsafeDest)).toBe(false);
  });

  it("updates explicit success criteria (pass, score, all) so promoted regressions cannot silently pass, and preserves all-pass", async () => {
    const ws = path.join(root, "criteria-ws");
    mkdirSync(ws, { recursive: true });
    writeFileSync(path.join(ws, "answer.txt"), "41");
    const failingProbe = "if (require('fs').readFileSync('answer.txt','utf8') !== '42') process.exit(1);\n";

    // 1. Explicit `pass` criteria -> promoted evaluator is added and actually fails a broken candidate!
    const passSpecFile = path.join(ws, "pass.loop.yaml");
    writeFileSync(
      passSpecFile,
      JSON.stringify({
        version: 1,
        name: "explicit-pass",
        workspace: { dir: "." },
        requirements: "write 42",
        driver: { uses: "mock", options: { steps: [{ files: { "answer.txt": "41" } }] } },
        evaluators: [{ uses: "command", as: "primary", options: { command: "node -e \"process.exit(0)\"" } }],
        success: { type: "pass", evaluators: ["primary"] },
        limits: { maxIterations: 1, baseline: false },
      }),
    );
    const rep = report([
      round({
        round: 0,
        command: "node .loopgen/challenges/probe.cjs",
        artifacts: [{ path: ".loopgen/challenges/probe.cjs", content: failingProbe }],
      }),
    ], "explicit-pass");
    const planPass = planPromotion(rep, { to: path.join(ws, "test/promoted"), specFile: passSpecFile, cwd: ws });
    applyPromotion(planPass, { source: "run.json" });

    const loadedPass = loadSpecFile(passSpecFile);
    expect(loadedPass.spec.success).toEqual({
      type: "pass",
      evaluators: ["primary", "promoted-explicit-pass-r0"],
    });
    // Running LoopEngine must fail because the promoted evaluator rejects `41`!
    const engineReport = await new LoopEngine(createDefaultRegistries(), silentLogger).run(loadedPass.spec, {
      baseDir: loadedPass.baseDir,
      specFile: loadedPass.file,
    });
    expect(engineReport.success).toBe(false);

    // 2. Explicit `score` criteria -> wrapped in `all` with a `pass` clause; idempotent under `--force`.
    const scoreSpecFile = path.join(ws, "score.loop.yaml");
    writeFileSync(
      scoreSpecFile,
      JSON.stringify({
        version: 1,
        name: "explicit-score",
        workspace: { dir: "." },
        requirements: "fast",
        driver: { uses: "mock" },
        evaluators: [{ uses: "experiment", as: "lat", options: { command: "true", metric: "ms" } }],
        success: { type: "score", evaluator: "lat", lte: 100 },
      }),
    );
    const planScore = planPromotion(rep, { to: path.join(ws, "test/score-promoted"), specFile: scoreSpecFile, cwd: ws, force: true });
    applyPromotion(planScore, { source: "run.json", force: true });
    expect(loadSpecFile(scoreSpecFile).spec.success).toEqual({
      type: "all",
      of: [
        { type: "score", evaluator: "lat", lte: 100 },
        { type: "pass", evaluators: ["promoted-explicit-pass-r0"] },
      ],
    });
    // Re-applying with --force does not duplicate the clause.
    applyPromotion(planScore, { source: "run.json", force: true });
    expect(loadSpecFile(scoreSpecFile).spec.success).toEqual({
      type: "all",
      of: [
        { type: "score", evaluator: "lat", lte: 100 },
        { type: "pass", evaluators: ["promoted-explicit-pass-r0"] },
      ],
    });

    // 3. `all-pass` remains `all-pass` (preserving autonomous compatibility).
    const allPassSpecFile = path.join(ws, "allpass.loop.yaml");
    writeFileSync(
      allPassSpecFile,
      JSON.stringify({
        version: 1,
        name: "all-pass-spec",
        workspace: { dir: "." },
        requirements: "x",
        driver: { uses: "mock" },
        evaluators: [{ uses: "command", as: "primary", options: { command: "true" } }],
        success: { type: "all-pass" },
      }),
    );
    const planAllPass = planPromotion(rep, { to: path.join(ws, "test/allpass-promoted"), specFile: allPassSpecFile, cwd: ws });
    applyPromotion(planAllPass, { source: "run.json" });
    expect(loadSpecFile(allPassSpecFile).spec.success).toEqual({ type: "all-pass" });
  });

  it("checks symlink ancestors even when the directory name starts with two dots", () => {
    const outside = path.join(root, "outside");
    const cwd = path.join(root, "workspace");
    mkdirSync(outside);
    mkdirSync(cwd);
    symlinkSync(outside, path.join(cwd, "..cache"));
    const plan = planPromotion(report([round({ round: 0 })]), { cwd, to: "..cache/promoted" });
    for (const options of [{ dryRun: true }, {}, { force: true }]) {
      expect(() => applyPromotion(plan, options)).toThrow(/symlink/i);
    }
    expect(readdirSync(outside)).toEqual([]);
  });

  it("allows a real directory named ..cache and reports a relative path", () => {
    mkdirSync(path.join(root, "..cache"));
    const plan = planPromotion(report([round({ round: 0 })]), { cwd: root, to: "..cache/promoted" });
    const result = applyPromotion(plan);
    const target = "..cache/promoted/answer-check-round-0/probe.cjs";
    expect(result.files[0]?.targetPath).toBe(target);
    expect(readFileSync(path.join(root, target), "utf8")).toBe("probe\n");
  });

  it("refuses to write through symlinks in destination ancestors or at the target path", () => {
    const ws = path.join(root, "sym-ws");
    const outside = path.join(root, "outside");
    mkdirSync(path.join(ws, "test/promoted"), { recursive: true });
    mkdirSync(outside, { recursive: true });
    const specFile = path.join(ws, "task.loop.yaml");
    writeFileSync(
      specFile,
      JSON.stringify({
        version: 1,
        name: "sym-check",
        workspace: { dir: "." },
        requirements: "x",
        driver: { uses: "mock" },
        evaluators: [{ uses: "command", as: "primary", options: { command: "true" } }],
      }),
    );

    // 1. Symlinked subdirectory inside `--to` redirecting outside workspace.
    symlinkSync(outside, path.join(ws, "test/promoted/sym-check-round-0"));
    const rep = report([round({ round: 0 })], "sym-check");
    const plan = planPromotion(rep, { to: path.join(ws, "test/promoted"), specFile, cwd: ws });
    expect(() => applyPromotion(plan, { dryRun: true })).toThrow(PromotionInputError);
    expect(() => applyPromotion(plan, { force: true })).toThrow(/symlink/i);
    expect(existsSync(path.join(outside, "probe.cjs"))).toBe(false);

    // 2. Symlinked `--to` directory itself redirecting outside workspace.
    const ws2 = path.join(root, "sym-ws2");
    mkdirSync(path.join(ws2, "test"), { recursive: true });
    symlinkSync(outside, path.join(ws2, "test/promoted"));
    const plan2 = planPromotion(rep, { to: path.join(ws2, "test/promoted"), cwd: ws2 });
    expect(() => applyPromotion(plan2)).toThrow(/symlink/i);
    expect(existsSync(path.join(outside, "sym-check-round-0"))).toBe(false);

    // 3. Dangling symlink at target file itself (even with --force).
    const ws3 = path.join(root, "sym-ws3");
    mkdirSync(path.join(ws3, "test/promoted/sym-check-round-0"), { recursive: true });
    symlinkSync(path.join(outside, "dangling.cjs"), path.join(ws3, "test/promoted/sym-check-round-0/probe.cjs"));
    const plan3 = planPromotion(rep, { to: path.join(ws3, "test/promoted"), cwd: ws3 });
    expect(() => applyPromotion(plan3, { force: true })).toThrow(/symlink/i);
    expect(existsSync(path.join(outside, "dangling.cjs"))).toBe(false);

    // 4. Without --spec: symlinked ancestor (`cwd/test -> outside`) with nonexistent `promoted/` child.
    const ws4 = path.join(root, "sym-ws4");
    mkdirSync(ws4, { recursive: true });
    symlinkSync(outside, path.join(ws4, "test"));
    const plan4 = planPromotion(rep, { cwd: ws4 }); // default --to test/promoted
    expect(() => applyPromotion(plan4, { dryRun: true })).toThrow(/symlink/i);
    expect(() => applyPromotion(plan4, { force: true })).toThrow(/symlink/i);
    expect(existsSync(path.join(outside, "promoted"))).toBe(false);
  });
});
