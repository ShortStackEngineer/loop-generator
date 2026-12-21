import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { parse, stringify } from "yaml";
import { afterAll, beforeAll, expect, it } from "vitest";

const root = mkdtempSync(path.join(tmpdir(), "prepare-package-"));
const pkg = path.join(root, "package");
const sample = path.join(pkg, "examples/prepare-retry");
const read = (file: string) => readFileSync(file, "utf8");
function cli(args: string[], status = 0) {
  const result = spawnSync(process.execPath, [path.join(pkg, "dist/cli/index.js"), ...args], { cwd: root, encoding: "utf8" });
  expect(result.status, result.stderr + result.stdout.slice(0, 500)).toBe(status);
  return result.stdout;
}
const args = ["prepare", path.join(sample, "issue.md"), "--config", path.join(sample, "prepare.yaml"), "--json", "--out"];

beforeAll(() => {
  const name = execFileSync("npm", ["pack", "--ignore-scripts", "--silent", "--pack-destination", root,
    "--cache", path.join(root, "cache")], { encoding: "utf8" }).trim();
  execFileSync("tar", ["-xzf", path.join(root, name)], { cwd: root });
  expect(existsSync(path.join(pkg, ".agents"))).toBe(false);
  // Supply declared dependencies offline without linking any repository source or skills.
  mkdirSync(path.join(pkg, "node_modules/@inquirer"), { recursive: true });
  for (const dep of Object.keys(JSON.parse(read(path.join(pkg, "package.json"))).dependencies)) {
    symlinkSync(path.resolve("node_modules", dep), path.join(pkg, "node_modules", dep), "dir");
  }
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

it("reports the packed package version when run outside the repository", () => {
  const { version } = JSON.parse(read(path.join(pkg, "package.json")));
  expect(cli(["--version"]).trim()).toBe(version);
});

it("packages the license and a fresh offline demo without local run state", () => {
  expect(read(path.join(pkg, "LICENSE"))).toContain("MIT License");
  const demo = path.join(pkg, "examples/building-blocks");
  expect(existsSync(path.join(demo, ".workspace"))).toBe(false);
  expect(cli(["run", path.join(demo, "mock-demo.loop.yaml")])).toContain("worker: mock (scripted)");
});

it("replays the packaged CLI and library without skills from another working directory", async () => {
  const original = read(path.join(sample, "source/retry.cjs"));
  const result = JSON.parse(cli([...args, "prepared"]));
  expect(result.status).toBe("ready");
  expect(result.rounds[0].decision.gaps).toEqual(["unwanted-wait"]);
  const file = "prepared/task.loop.yaml";
  expect(JSON.parse(cli(["verify", file, "--json"])).ready).toBe(true);
  cli(["run", file, "--report", "run.json"]);
  const report = JSON.parse(read(path.join(root, "run.json")));
  expect(report.success).toBe(true);
  expect(report.replay.every((r: { passed: boolean }) => r.passed)).toBe(true);
  expect(read(path.join(sample, "source/retry.cjs"))).toBe(original);
  if (path.basename(report.candidateDir).startsWith("loopgen-candidate-") && path.dirname(report.candidateDir) === path.resolve(tmpdir())) {
    rmSync(report.candidateDir, { recursive: true, force: true });
  }
  const script = `
    import { prepare } from "./package/dist/index.js";
    import { readFileSync } from "node:fs";
    const data = JSON.parse(readFileSync("input.json", "utf8"));
    console.log(JSON.stringify(await prepare(data)));
  `;
  const data = parse(read(path.join(sample, "prepare.yaml")));
  for (const key of ["sourceDir", "controlDir", "runnerFile"]) data[key] = path.join(sample, data[key]);
  writeFileSync(path.join(root, "input.json"), JSON.stringify({ ...data, issue: read(args[1]!), outputDir: "library" }));
  const library = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script], { cwd: root, encoding: "utf8" }));
  expect(library.status).toBe(result.status);
  expect(library.rounds).toEqual(result.rounds);
  expect(library.validation.hashes).toEqual(result.validation.hashes);
}, 60000);

it("distinguishes escaped faults from harness errors without publishing a spec", () => {
  const data = parse(read(path.join(sample, "prepare.yaml")));
  data.author.maxRefinements = 0;
  writeFileSync(path.join(sample, "weak.yaml"), stringify(data));
  const weak = [...args];
  weak[3] = path.join(sample, "weak.yaml");
  const result = JSON.parse(cli([...weak, "weak"], 1));
  expect(result.reason).toContain("unwanted-wait");
  expect(existsSync(path.join(root, "weak/task.loop.yaml"))).toBe(false);
  writeFileSync(path.join(sample, "bad.cjs"), "process.exit(127)");
  data.runnerFile = "bad.cjs";
  writeFileSync(weak[3]!, stringify(data));
  expect(JSON.parse(cli([...weak, "broken"], 2)).status).toBe("error");
  expect(existsSync(path.join(root, "broken/task.loop.yaml"))).toBe(false);
});

it("keeps the reviewed decision points visible without skills or implementation turns", () => {
  const scenarios = parse(read("test/fixtures/prepare/cases.yaml"));
  for (const scenario of scenarios) {
    const data = parse(read(path.join(sample, "prepare.yaml")));
    if (scenario.id === "retry") {
      expect(data.project.outcomes.map((o: { id: string }) => o.id)).toEqual(["delays", "errors", "budget"]);
      continue;
    }
    if (scenario.id === "already-fixed") {
      data.sourceDir = "fixed";
      mkdirSync(path.join(sample, "fixed"));
      writeFileSync(path.join(sample, "fixed/retry.cjs"), read(path.join(sample, "control/retry.cjs")));
    } else if (scenario.id === "broken-runner") {
      data.runnerFile = "missing-binary.cjs";
      writeFileSync(path.join(sample, data.runnerFile), "process.exit(127)");
    } else {
      data.project.outcomes = [{ id: "scope", description: scenario.input }];
      data.author.driver.options.steps[0].files["result.json"] = JSON.stringify({
        observations: [], contradictions: [], questions: [{ outcome: "scope", question: scenario.questions[0] }],
      });
    }
    const file = path.join(sample, scenario.id + ".yaml");
    writeFileSync(file, stringify(data));
    writeFileSync(path.join(root, "issue.md"), scenario.input);
    const receipt = JSON.parse(cli(["prepare", "issue.md", "--config", file, "--out", scenario.id, "--json"],
      scenario.verdict === "error" ? 2 : 1));
    expect(receipt.status).toBe(scenario.verdict);
    if (!scenario.claims.length) {
      expect(receipt.reason).toBe(scenario.questions[0]);
      expect(receipt.calls.map((c: { role: string }) => c.role)).toEqual(["investigate"]);
    }
    expect(existsSync(path.join(root, scenario.id, "task.loop.yaml"))).toBe(false);
  }
}, 60000);
