import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { loadChecksFile } from "../src/check-validation/manifest";
import { runCheckValidation } from "../src/check-validation/runner";
import { createDefaultRegistries } from "../src/registry";
import { verifySpecFile } from "../src/verify";

const fixtures = "test/fixtures/prepare";
const example = "examples/retry";
const read = (file: string) => readFileSync(file, "utf8");
const good = read(`${example}/fixtures/good/retry.cjs`);
const constant = read(`${example}/app/retry.cjs`);
const runner = read(`${fixtures}/check.cjs`);
let dir: string;

beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), "loopgen-prepare-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

// Derive each fault from the control and install the same check in every copy.
function stageRetry(check = runner) {
  const variants = {
    good,
    constant,
    permanent: good.replace("!error.transient || ", ""),
    extra: good.replace("i >= 3", "i >= 4"),
  };
  for (const [name, source] of Object.entries(variants)) {
    mkdirSync(path.join(dir, name));
    writeFileSync(path.join(dir, name, "retry.cjs"), source);
    writeFileSync(path.join(dir, name, "check.cjs"), check);
  }
  cpSync(`${fixtures}/checks.yaml`, path.join(dir, "checks.yaml"));
  return loadChecksFile(path.join(dir, "checks.yaml")).manifest;
}

describe("preparation evidence", () => {
  it("characterizes the combined claim: removing permanent error coverage still validates", async () => {
    const { manifest } = loadChecksFile(`${example}/checks.yaml`);
    for (const fixture of [manifest.control, ...manifest.counterexamples]) {
      cpSync(path.join(example, fixture.dir), path.join(dir, fixture.dir), { recursive: true });
      const file = path.join(dir, fixture.dir, "check.cjs");
      const [delays, permanent] = read(file).split("let calls = 0;");
      expect(permanent).toContain("must propagate permanent errors immediately");
      writeFileSync(file, delays!);
    }
    const result = await runCheckValidation(manifest, { baseDir: dir });
    expect(result.outcome).toBe("validated");
    expect(result.counterexamples.map(c => c.id)).toEqual(["constant-delay"]);
  });

  it("catches each fault with its own check and reproduces only the delay bug", async () => {
    const manifest = stageRetry();
    const [retry] = parse(read(`${fixtures}/cases.yaml`));
    expect(manifest.claims.map(c => c.id)).toEqual(retry.claims);
    const file = path.join(dir, "task.loop.yaml");
    writeFileSync(file, JSON.stringify({
      name: "prepare-retry", requirements: retry.input, profile: "supervised",
      workspace: { dir: "constant" }, driver: { uses: "mock" },
      checkValidation: { manifest: "checks.yaml" },
      evaluators: manifest.checks.map(({ id, command, timeoutMs }) => ({
        uses: "command", as: id, options: { command, timeoutMs }, guard: ["check.cjs"],
        expectedFailure: id === "backoff" ? "expected delays 100,200,400" : undefined,
      })),
    }));
    const { ready, report } = await verifySpecFile(file);
    expect(ready, report?.reason).toBe(true);
    expect(report?.baseline?.evaluations.map(r => [r.name, r.passed])).toEqual([
      ["backoff", false], ["permanent", true], ["limit", true],
    ]);
    expect(report?.checkValidation?.outcome).toBe("validated");
    for (const fault of report!.checkValidation!.counterexamples) {
      expect(fault.checks.filter(c => c.status === "rejected").map(c => c.check)).toEqual([fault.claim]);
    }
  });

  it("names the permanent-error gap when its assertion is removed", async () => {
    const weakened = runner.replace('reject("must propagate permanent errors immediately");', "");
    const result = await runCheckValidation(stageRetry(weakened), { baseDir: dir });
    expect(result.outcome).toBe("gaps");
    expect(result.claims.filter(c => c.status === "gap")).toMatchObject([
      { id: "permanent", escaped: ["retry-permanent"] },
    ]);
    expect(result.counterexamples.filter(c => c.status === "caught").map(c => c.id))
      .toEqual(["constant-delay", "fourth-retry"]);
  });
});

describe("shared file verification", () => {
  it.each([
    ["echo missing; exit 10", "true", "ready", "ready"],
    ["true", "true", "already-satisfied", "baseline-vacuous"],
    ["echo missing; exit 10", "false", "inconclusive", "invalid-baseline"],
    ["exit 127", "true", "broken", "invalid-baseline"],
  ])("classifies %s and %s as %s without agent turns", async (command, regression, status, outcome) => {
    const registries = createDefaultRegistries();
    const preflight = vi.fn(async () => ({ ok: true }));
    const run = vi.fn();
    registries.drivers.register({ name: "probe", preflight, run });
    const file = path.join(dir, "task.loop.yaml");
    writeFileSync(file, JSON.stringify({
      name: "probe", profile: "supervised", requirements: "Restore missing behavior",
      driver: { uses: "probe" },
      evaluators: [
        { uses: "command", as: "repro", expectedFailure: "missing", options: { command } },
        { uses: "command", as: "regression", options: { command: regression } },
      ],
    }));
    const result = await verifySpecFile(file, { registries });
    expect(result.ready).toBe(outcome === "ready");
    expect(result.report).toMatchObject({ outcome, baseline: { status }, iterations: [] });
    expect(preflight).toHaveBeenCalledOnce();
    expect(run).not.toHaveBeenCalled();
  });
});
