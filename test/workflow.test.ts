import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Command } from "commander";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { input } from "@inquirer/prompts";
import { loadSpecFile } from "../src/core/spec";
import { registerWorkflow } from "../src/cli/workflow";

vi.mock("@inquirer/prompts", () => ({ input: vi.fn() }));
let dir: string;
let program: Command;
const exitCode = process.exitCode;
beforeEach(() => {
  program = new Command();
  registerWorkflow(program);
  dir = mkdtempSync(path.join(tmpdir(), "loop-workflow-"));
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  process.exitCode = exitCode;
  vi.restoreAllMocks();
  rmSync(dir, {recursive: true, force: true});
});

it("drafts a project-aware contract which fails closed until populated", async () => {
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({scripts: {test: "exit 0"}}));
  writeFileSync(path.join(dir, "pnpm-lock.yaml"), "");
  for (const answer of ["retry", "API", "constant", "src", "pnpm test", "mock", "3"]) {
    vi.mocked(input).mockResolvedValueOnce(answer);
  }
  await program.parseAsync(["init", dir], {from: "user"});
  expect(input).toHaveBeenCalledWith(expect.objectContaining({default: "pnpm test"}));
  const file = path.join(dir, "loop-contract/task.loop.yaml");
  const {spec} = loadSpecFile(file);
  expect(spec.limits.maxIterations).toBe(3);
  expect(spec.editable).toEqual(["src"]);
  expect(spec.profile).toBe("supervised");
  await program.parseAsync(["verify", file, "--json"], {from: "user"});
  expect(process.exitCode).toBe(1);
  expect(console.log).toHaveBeenCalledWith(expect.stringContaining('"ready": false'));
});

it("reports validated readiness as machine-readable JSON", async () => {
  await program.parseAsync(["verify", "examples/retry/retry.loop.yaml", "--json"], {from: "user"});
  expect(process.exitCode).toBe(0);
  const result = JSON.parse(vi.mocked(console.log).mock.calls[0]![0]);
  expect(result.ready).toBe(true);
  expect(result.report.iterations).toEqual([]);
  expect(result.report.checkValidation.outcome).toBe("validated");
});

it("stops on lint warnings only in strict mode and preserves text diagnostics", async () => {
  const file = path.join(dir, "warning.loop.yaml");
  writeFileSync(file, JSON.stringify({
    name: "warning", requirements: "Restore missing behavior", workspace: { dir: "new" },
    driver: { uses: "mock" },
    evaluators: [{ uses: "command", as: "repro", options: { command: "echo missing; exit 10" } }],
  }));
  await program.parseAsync(["verify", file, "--strict"], { from: "user" });
  expect(process.exitCode).toBe(1);
  expect(console.log).toHaveBeenCalledWith("warn", "SPEC-WORKDIR-MISSING", expect.any(String));
  expect(console.log).toHaveBeenCalledWith("NOT READY — Fix lint findings");
  expect(console.log).not.toHaveBeenCalledWith("Effective limits", expect.anything());

  const normal = new Command();
  registerWorkflow(normal);
  await normal.parseAsync(["verify", file], { from: "user" });
  expect(process.exitCode).toBe(0);
  expect(console.log).toHaveBeenCalledWith("repro", expect.stringContaining("missing"));
  expect(console.log).toHaveBeenCalledWith("READY — expected baseline confirmed");
});

it("returns lint errors without a run report in JSON mode", async () => {
  const file = path.join(dir, "invalid.loop.yaml");
  writeFileSync(file, JSON.stringify({
    name: "invalid", requirements: "Restore missing behavior", driver: { uses: "unknown-driver" },
    evaluators: [{ uses: "command", options: { command: "false" } }],
  }));
  await program.parseAsync(["verify", file, "--json"], { from: "user" });
  expect(process.exitCode).toBe(1);
  const result = JSON.parse(vi.mocked(console.log).mock.calls[0]![0]);
  expect(result).toEqual({
    ready: false,
    findings: expect.arrayContaining([expect.objectContaining({ ruleId: "SPEC-DRIVER-UNKNOWN" })]),
  });
});
