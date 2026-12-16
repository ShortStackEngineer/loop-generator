import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

function verify(...args: string[]) {
  return spawnSync(process.execPath, ["dist/cli/index.js", "verify-driver", "acp", ...args], {
    encoding: "utf8", timeout: 10000,
  });
}

it("verifies ACP with the spec's options in disposable workspaces", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "acp-cli-"));
  try {
    const file = path.join(dir, "test.loop.json");
    const options = {
      command: process.execPath,
      args: [path.resolve("test/fixtures/fake-acp.cjs")],
      permissions: "workspace-edits",
    };
    writeFileSync(file, JSON.stringify({
      name: "acp", requirements: "test", driver: { uses: "acp", options },
    }));
    const result = verify("--spec", file);
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(result.stdout).toContain("Driver conformance: acp — PASS");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("requires a matching ACP spec", () => {
  expect(verify().stderr).toContain("requires --spec");
  expect(verify("--spec", "examples/retry/retry.loop.yaml").stderr).toContain("--spec uses mock, expected acp");
});
