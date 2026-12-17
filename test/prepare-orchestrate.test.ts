import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { createDefaultRegistries } from "../src/registry";
import { mockDriver } from "../src/drivers/mock";
import { prepare } from "../src/prepare/orchestrate";
import { proposalSchema } from "../src/prepare/schema";
import { loadSpecFile } from "../src/core/spec";
import { checkCases, checkFrame } from "../src/prepare/author";
import { retainFaults } from "../src/prepare/challenge";
import { classifyFailure } from "../src/prepare/diagnose";
import type { Fault } from "../src/prepare/prompts";

const read = (file: string) => readFileSync(file, "utf8");
const proposal = proposalSchema.parse(parse(read("test/fixtures/prepare/retry-proposal.yaml")));
const claims = proposal.claims.map(({ case: scenario, faults, ...claim }) => claim);
const frame = { ...proposal, claims };
const cases = proposal.claims.map(c => ({ id: c.id, case: c.case }));
const weak = structuredClone(cases);
delete weak[1]!.case.expected.delays;
const faults: Fault[] = [
  { claim: "backoff", id: "constant", mutation: { type: "constant-delay", milliseconds: 100 }, description: "fixed wait" },
  { claim: "permanent", id: "unwanted-wait", mutation: { type: "wait-on-permanent" }, description: "wait before throwing" },
  { claim: "limit", id: "extra", mutation: { type: "retry-limit", retries: 4 }, description: "extra attempt" },
];

function mock(...answers: unknown[]) {
  return { uses: "mock", options: { steps: answers.map(answer => ({
    files: { "result.json": typeof answer === "string" ? answer : JSON.stringify(answer) },
  })) } };
}
let dir: string;
const good = read("examples/retry/fixtures/good/retry.cjs");
const original = read("examples/retry/app/retry.cjs");
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "prepare-roles-"));
  for (const [name, code] of Object.entries({ control: good, source: original })) {
    mkdirSync(path.join(dir, name));
    writeFileSync(path.join(dir, name, "retry.cjs"), code);
  }
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
function input() {
  return {
    sourceDir: path.join(dir, "source"), controlDir: path.join(dir, "control"),
    outputDir: path.join(dir, "prepared"), runnerFile: "test/fixtures/prepare/retry-runner.cjs",
    issue: "Fix retry timing",
    project: {
      version: 1 as const, name: "retry", driver: { uses: "mock" }, editable: ["retry.cjs"],
      outcomes: claims.map(c => ({ id: c.outcome, description: c.description })),
      approvedExclusions: proposal.exclusions,
      sources: [{ id: "policy", kind: "requirement" as const,
        content: loadSpecFile("examples/retry/retry.loop.yaml").spec.requirements }],
    },
    author: {
      driver: mock({ observations: [], contradictions: [], questions: [] }),
      roles: {
        "frame-checks": mock(frame),
        "author-checks": mock({ cases: weak }, { cases }),
        challenge: mock({ faults, missing: [] }, { faults: [], missing: [] }),
      },
    },
  };
}

it("repairs an escaped fault, preserves the other checks and accounts for each fresh session", async () => {
  const config = input();
  const registry = createDefaultRegistries();
  const run = vi.fn(mockDriver.run);
  registry.drivers.override({ ...mockDriver, run });
  const result = await prepare(config, { registries: registry });
  expect(result.status, result.reason).toBe("ready");
  expect(result.rounds.map(r => r.decision.action)).toEqual(["author-checks", "ready"]);
  expect(result.rounds[0]?.decision.gaps).toEqual(["unwanted-wait"]);
  expect(result.rounds[1]?.faults).toEqual(faults.map(f => f.id));
  expect(new Set(run.mock.calls.map(([args]) => args.workdir)).size).toBe(6);
  expect(run.mock.calls[4]![0].prompt).toContain("unwanted-wait");
  expect(result.calls.every(c => c.revision === 1 && c.hash.length === 64)).toBe(true);
  expect(result.usage.costUsd).toBeNull();
  expect(read(path.join(config.sourceDir, "retry.cjs"))).toBe(original);
  expect(read(path.join(config.controlDir, "retry.cjs"))).toBe(good);
  const saved = JSON.parse(read(path.join(config.outputDir, "readiness.json")));
  expect(saved.status).toBe("ready");
  expect(existsSync(saved.validation.attempts[0].report.checkValidationInputs.manifest)).toBe(true);
});

it("stops on repeated gaps without spending the last round", async () => {
  const config = input();
  config.author.roles["frame-checks"] = mock({ ...frame, claims: claims.slice(1) });
  const result = await prepare(config);
  expect(result.status).toBe("needs-review");
  expect(result.reason).toMatch(/Repeated gaps/);
  expect(result.calls.map(c => c.role)).toEqual(["investigate", "frame-checks", "frame-checks"]);
  expect(existsSync(path.join(config.outputDir, "task.loop.yaml"))).toBe(false);
});

it("returns a dispute to the user before framing", async () => {
  const config = input();
  config.author.driver = mock({ observations: [], contradictions: ["Conflicting retry policy"], questions: [] });
  expect(await prepare(config)).toMatchObject({ status: "needs-review", reason: "Conflicting retry policy" });
});

it.each(["invalid", { ...frame, claims: [{ ...claims[0], evidence: [{ source: "policy", excerpt: "invented" }] }] }])(
  "rejects malformed or fabricated framing", async answer => {
    const config = input();
    config.author.roles["frame-checks"] = mock(answer);
    const result = await prepare(config);
    expect(result.status).toBe("error");
    expect(result.calls).toHaveLength(2);
    expect(existsSync(config.outputDir)).toBe(false);
  });

it("honors cancellation and refuses to treat unreported spend as zero", async () => {
  const config = input();
  expect(await prepare(config, { signal: AbortSignal.abort() })).toMatchObject({ status: "error", calls: [] });
  const result = await prepare({ ...config, author: { ...config.author, maxCostUsd: 1 } });
  expect(result.status).toBe("needs-review");
  expect(result.calls).toHaveLength(1);
});

it("rejects weakened expectations, deleted claims and changed faults", () => {
  expect(() => checkCases(frame, weak, cases)).toThrow(/Weakened/);
  const changed = structuredClone(frame);
  changed.claims[0]!.kind = "invariant";
  const project = { ...input().project, driver: { uses: "mock", options: {} }, protectedInputs: [], timeoutMs: 5000 };
  expect(() => checkFrame(project, changed, frame)).toThrow(/retained claim/);
  expect(() => checkFrame(project, { ...frame, claims: [] }, frame)).toThrow(/retained claim/);
  expect(() => retainFaults(faults, [{ ...faults[0]!, claim: "limit" }], frame, 5)).toThrow(/retained fault/);
  expect(classifyFailure({ version: 1, status: "error", reason: "broken", gaps: [], attempts: [] }).action).toBe("error");
});

function reviewReceipt(output: string) {
  expect(existsSync(path.join(output, "task.loop.yaml"))).toBe(false);
  expect(JSON.parse(read(path.join(output, "evidence.json")))).toMatchObject([
    { id: "policy", kind: "requirement", hash: expect.stringMatching(/^[a-f0-9]{64}$/) },
  ]);
  const saved = JSON.parse(read(path.join(output, "readiness.json")));
  expect(saved.status).toBe("needs-review");
  return saved;
}

it.each(["blocker", "max_turns", "unknown", "over"] as const)(
  "publishes review evidence on stop (%s)", async stop => {
    const config = input();
    const registries = createDefaultRegistries();
    let calls = 0;
    const run = vi.fn(async (args: Parameters<typeof mockDriver.run>[0]) => {
      if (++calls === 3) {
        if (stop === "blocker") return { ok: true, blocker: "Need product input" };
        if (stop === "max_turns") return { ok: true, stopReason: "max_turns" as const };
        return { ok: true, usage: stop === "unknown" ? {} : { costUsd: 10 } };
      }
      return { ...await mockDriver.run(args), usage: { costUsd: 1 } };
    });
    registries.drivers.override({ ...mockDriver, run });
    const result = await prepare({ ...config, author: { ...config.author, maxCostUsd: 5 } }, { registries });
    expect(result.status).toBe("needs-review");
    expect(run).toHaveBeenCalledTimes(3);
    expect(reviewReceipt(config.outputDir).reason).toBe(result.reason);
    expect(JSON.parse(read(path.join(config.outputDir, "claims.json")))).toEqual(frame);
  });

it.each([4, 6])("uses the completed call at the exact $%i cap without starting another", async cap => {
  const config = input();
  const registries = createDefaultRegistries();
  const run = vi.fn(async (args: Parameters<typeof mockDriver.run>[0]) =>
    ({ ...await mockDriver.run(args), usage: { costUsd: 1 } }));
  registries.drivers.override({ ...mockDriver, run });
  const result = await prepare({ ...config, author: { ...config.author, maxCostUsd: cap } }, { registries });
  expect(run).toHaveBeenCalledTimes(cap);
  expect(result.usage.costUsd).toBe(cap);
  expect(result.rounds[0]?.decision.gaps).toEqual(["unwanted-wait"]);
  if (cap === 6) {
    expect(result.status).toBe("ready");
    expect(existsSync(path.join(config.outputDir, "task.loop.yaml"))).toBe(true);
  } else {
    expect(reviewReceipt(config.outputDir).reason).toMatch(/cost/i);
    expect(JSON.parse(read(path.join(config.outputDir, "rounds/0.json"))).decision.gaps).toEqual(["unwanted-wait"]);
  }
});

it.each(["duplicate outcome", "duplicate source", "overlap", "missing retry.cjs"])(
  "rejects %s before invoking a driver", async problem => {
    const config = input();
    const project = { ...config.project, protectedInputs: [] as string[] };
    if (problem === "duplicate outcome") project.outcomes.push(project.outcomes[0]!);
    if (problem === "duplicate source") project.sources.push(project.sources[0]!);
    if (problem === "overlap") project.protectedInputs.push("retry.cjs");
    if (problem === "missing retry.cjs") project.editable = ["other.cjs"];
    const registries = createDefaultRegistries();
    const run = vi.fn(mockDriver.run);
    registries.drivers.override({ ...mockDriver, run });
    expect(await prepare({ ...config, project }, { registries })).toMatchObject({ status: "error", calls: [] });
    expect(run).not.toHaveBeenCalled();
  });

it("stops before authoring cases for unapproved exclusions", async () => {
  const config = input();
  config.project.approvedExclusions = [];
  const result = await prepare(config);
  expect(result.calls.map(c => c.role)).toEqual(["investigate", "frame-checks"]);
  expect(reviewReceipt(config.outputDir).reason).toContain(proposal.exclusions[0]);
});

it("preserves draft cases when the working control is unavailable", async () => {
  const config = input();
  const result = await prepare({ ...config, controlDir: undefined });
  expect(result.calls.map(c => c.role)).toEqual(["investigate", "frame-checks", "author-checks"]);
  expect(reviewReceipt(config.outputDir).reason).toContain("control");
  expect(JSON.parse(read(path.join(config.outputDir, "cases.json")))).toEqual(weak);
});

it("diagnoses an inconclusive baseline and leaves the final decision for review", async () => {
  const config = input();
  writeFileSync(path.join(config.sourceDir, "retry.cjs"), 'console.error("different failure"); process.exit(10)');
  const roles = {
    ...config.author.roles, "author-checks": mock({ cases }),
    diagnose: mock({ explanation: "Different failure", question: "Which version reproduced the report?" }),
  };
  const result = await prepare({ ...config, author: { ...config.author, roles } });
  expect(result.calls.at(-1)?.role).toBe("diagnose");
  expect(result.validation?.attempts[0]?.report?.baseline?.status).toBe("inconclusive");
  expect(reviewReceipt(config.outputDir).reason).toContain("Which version");
});
