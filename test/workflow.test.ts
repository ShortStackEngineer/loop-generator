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
