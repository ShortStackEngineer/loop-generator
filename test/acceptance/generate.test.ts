import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parse } from "yaml";

const cli = path.resolve("dist/cli/index.js");
let root: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "loopgen-generate-"));
  mkdirSync(path.join(root, "specs"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function generate(...args: string[]) {
  return spawnSync(process.execPath, [
    cli, "generate", "-n", "demo", "-t", "function", "-l", "typescript",
    "-r", "Add retry", "-o", "specs/demo.loop.yaml", ...args,
  ], { cwd: root, encoding: "utf8" });
}

describe("generate CLI", () => {
  it("points to the project from the spec even when written elsewhere", () => {
    mkdirSync(path.join(root, "my app"));
    const result = generate("--workspace", "my app");
    expect(result.status, result.stderr).toBe(0);
    const yaml = readFileSync(path.join(root, "specs/demo.loop.yaml"), "utf8");
    expect(yaml).toContain("https://shortstackengineer.github.io/loop-generator/docs/authoring.html");
    expect(parse(yaml).workspace.dir).toBe(path.join("..", "my app"));
  });

  it("explains how to recover when the default spec directory isn't a project", () => {
    const result = generate("--verify");
    expect(result.status, result.stderr).toBe(2);
    expect(result.stdout).toContain("SPEC-WORKDIR-NOT-PROJECT");
    expect(result.stdout).toContain("--workspace <project-root>");
    expect(result.stdout).toContain("Skipped because lint failed");
    expect(result.stdout).toContain("verify FAILED");
  });
});
