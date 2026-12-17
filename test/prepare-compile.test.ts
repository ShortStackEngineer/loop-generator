import { describe, expect, it } from "vitest";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { loadChecksFile } from "../src/check-validation/manifest";
import { loadSpecFile } from "../src/core/spec";
import { assertBindings, compileProposal } from "../src/prepare/compile";
import { proposalSchema } from "../src/prepare/schema";
import { verifySpecFile } from "../src/verify";

const root = "test/fixtures/prepare";
const read = (file: string) => readFileSync(file, "utf8");
const project = {
  version: 1, name: "retry",
  outcomes: [
    { id: "delays", description: "Use exponential backoff." },
    { id: "errors", description: "Propagate permanent errors." },
    { id: "budget", description: "Respect the retry budget." },
  ],
  sources: [{ id: "policy", kind: "requirement", content: loadSpecFile("examples/retry/retry.loop.yaml").spec.requirements }],
  editable: ["retry.cjs"], driver: { uses: "mock" }, timeoutMs: 3210,
};
const proposal = proposalSchema.parse(parse(read(root + "/retry-proposal.yaml")));

function compile(settings = project) {
  const result = compileProposal(settings, proposal);
  if (result.status !== "compiled") throw new Error(JSON.stringify(result.review));
  return result;
}

describe("compiling reviewed acceptance criteria", () => {
  it("emits reproducible bound YAML and executable cases for the existing engine", async () => {
    const draft = compile();
    expect(compile()).toEqual(draft);
    const dir = mkdtempSync(path.join(tmpdir(), "prepare-compile-"));
    try {
      const file = path.join(dir, "task.loop.yaml");
      writeFileSync(file, draft.specYaml);
      writeFileSync(path.join(dir, "checks.yaml"), draft.checksYaml);
      const { spec } = loadSpecFile(file);
      const { manifest } = loadChecksFile(path.join(dir, spec.checkValidation!.manifest));
      expect(spec).toEqual(draft.spec);
      expect(manifest).toEqual(draft.manifest);
      expect(manifest.gaps).toEqual(proposal.exclusions);
      expect(manifest.assumptions).toEqual(proposal.assumptions);
      expect(spec).toMatchObject({
        profile: "autonomous", editable: ["retry.cjs"], success: { type: "all-pass" },
        limits: { baseline: "strict", specGuard: "error", evaluatorGuard: "error", maxDurationMs: 1800000 },
      });
      expect(spec.evaluators.map(e => e.expectedFailure)).toEqual(["[backoff] retry expectation failed", undefined, undefined]);
      for (const check of manifest.checks) {
        expect(check).toMatchObject({ timeoutMs: 3210, rejectExitCodes: [10] });
        expect(spec.evaluators).toContainEqual(expect.objectContaining({
          as: check.id, options: { command: check.command, timeoutMs: 3210 }, guard: ["check.cjs", "cases.json"],
        }));
      }

      // Only the test harness stages and executes files. The compiler returns drafts in memory.
      const good = read("examples/retry/fixtures/good/retry.cjs");
      const constant = read("examples/retry/app/retry.cjs");
      const variants = {
        workspace: constant, "fixtures/control": good,
        "fixtures/faults/constant-delay": constant,
        "fixtures/faults/retry-permanent": good.replace("!error.transient || ", ""),
        "fixtures/faults/fourth-retry": good.replace("i >= 3", "i >= 4"),
      };
      for (const [name, source] of Object.entries(variants)) {
        const target = path.join(dir, name);
        mkdirSync(target, { recursive: true });
        writeFileSync(path.join(target, "retry.cjs"), source);
        writeFileSync(path.join(target, "cases.json"), draft.casesJson);
        copyFileSync(root + "/retry-runner.cjs", path.join(target, "check.cjs"));
      }
      const { ready, report } = await verifySpecFile(file);
      expect(ready, report?.reason).toBe(true);
      expect(report?.iterations).toEqual([]);
      expect(report?.baseline?.evaluations.map(e => e.passed)).toEqual([false, true, true]);
      expect(report?.checkValidation?.claims.map(c => c.caught)).toEqual([
        ["constant-delay"], ["retry-permanent"], ["fourth-retry"],
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("uses only configured driver options and protects supporting inputs", () => {
    const result = compileProposal({ ...project, driver: { uses: "opencode" }, protectedInputs: ["data/input.json"] }, proposal);
    expect(result.spec?.driver).toEqual({ uses: "opencode", options: {} });
    expect(result.spec?.evaluators[0]?.guard).toContain("data/input.json");
  });

  it("blocks uncovered outcomes, unanswered questions and observation-only policies", () => {
    const settings = { ...project, sources: [{ ...project.sources[0], kind: "observation" }] };
    const result = compileProposal(settings, {
      ...proposal, claims: proposal.claims.slice(1, 2),
      questions: [{ outcome: "budget", question: "Which limit?" }],
    });
    expect(result.status).toBe("needs-review");
    expect(result.review).toMatchObject([
      { outcome: "budget", reason: "Which limit?" }, { outcome: "delays" }, { claim: "permanent" },
      { reason: expect.stringContaining("No behavior") },
    ]);
    expect(result).not.toHaveProperty("spec");
  });

  it("blocks contradictory expectations for identical input", () => {
    const claims = structuredClone(proposal.claims);
    claims.push({ ...claims[0]!, id: "alternate", case: {
      ...claims[0]!.case, expected: { calls: 4, delays: [1, 2, 3], result: "ok" },
    }, faults: [{ id: "other", description: "Different delays" }] });
    claims.push({ ...claims[0]!, id: "original-again", faults: [{ id: "third", description: "Another fault" }] });
    expect(compileProposal(project, { ...proposal, claims }).review).toMatchObject([{ claim: "alternate" }]);
    delete claims[3]!.case.expected.delays;
    expect(compileProposal(project, { ...proposal, claims }).status).toBe("compiled");
  });

  it("preserves a scope question even when there is no supported check", () => {
    const question = "What should checkout do when the cart is missing?";
    const result = compileProposal({
      ...project, outcomes: [{ id: "cart", description: "Handle a missing cart" }], sources: [],
    }, { version: 1, claims: [], questions: [{ outcome: "cart", question }] });
    expect(result.status).toBe("needs-review");
    expect(result.review).toContainEqual({ outcome: "cart", reason: question });
    expect(result).not.toHaveProperty("specYaml");
  });

  it("rejects ambiguous evidence and editable parents of protected inputs", () => {
    expect(() => compile({ ...project, sources: [...project.sources, ...project.sources] })).toThrow(/Duplicate source/);
    expect(() => compileProposal({
      ...project, protectedInputs: ["data/input.json"], editable: ["data"],
    }, proposal)).toThrow(/Overlapping workspace path/);
  });

  it.each([".", "../src", "/tmp/a", "C:/src", "a\\b", "src/**", ".git/config", "CHECK.cjs", "cases.json/sub"])
    ("rejects unsafe editable path %s", file => {
      expect(() => compile({ ...project, editable: [file] })).toThrow();
    });

  it.each([
    { id: "backoff; false" }, { outcome: "unknown" }, { faults: [] }, { command: "true" },
    { evidence: [{ source: "unknown", excerpt: "fabricated" }] },
    { evidence: [{ source: "policy", excerpt: "fabricated" }] },
    { case: { ...proposal.claims[0]!.case, operation: "shell" } },
    { case: { ...proposal.claims[0]!.case, expected: { result: "ok", calls: 1 } } },
    { id: "limit" }, { faults: proposal.claims[1]!.faults },
  ])("rejects malformed or untrusted claim fields %j", override => {
    const claims = [{ ...proposal.claims[0], ...override }, ...proposal.claims.slice(1)];
    expect(() => compileProposal(project, { ...proposal, claims })).toThrow();
  });

  it("fails closed on binding drift before executing checks", () => {
    const { manifest, spec } = compile();
    spec.evaluators[0]!.options.timeoutMs = 1;
    expect(() => assertBindings(manifest, spec)).toThrow(/timeoutMs/);
    spec.evaluators[0]!.options.timeoutMs = project.timeoutMs;
    spec.evaluators.push({ uses: "command", as: "unexpected", options: { command: "true" } });
    expect(() => assertBindings(manifest, spec)).toThrow(/Unmapped evaluators: unexpected/);
  });
});
