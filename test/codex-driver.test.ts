import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { silentLogger } from "../src/core/logger";
import { codexDriver } from "../src/drivers/codex";
import type { AgentInvocation } from "../src/drivers/types";
import { runDriverConformance } from "../src/testing/conformance";

const fake = path.resolve("test/fixtures/fake-codex.cjs");
// Stryker rewrites JS fixtures to disable type checks and drops the executable bit.
chmodSync(fake, 0o755);
let inv: AgentInvocation;
beforeEach(() => {
  vi.stubEnv("CODEX_BIN", fake);
  const workdir = mkdtempSync(path.join(realpathSync(tmpdir()), "loopgen-codex-"));
  inv = { runId: "r", iteration: 0, workdir, prompt: "task", options: {}, log: silentLogger };
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(inv.workdir, { recursive: true, force: true });
});

function request() {
  return JSON.parse(readFileSync(path.join(inv.workdir, "request.json"), "utf8"));
}

it("passes prompt-driven conformance including feedback and abort", async () => {
  const report = await runDriverConformance({ makeDriver: () => codexDriver });
  expect(report.checks.filter(c => !c.passed || c.warning)).toEqual([]);
  expect(report.passed).toBe(true);
});

it("probes the binary, warns about unknown options and rejects invalid options", async () => {
  inv.options = { extraArgs: ["--bad"] };
  const result = await codexDriver.preflight!(inv);
  expect(result.ok).toBe(true);
  expect(result.warnings?.join()).toContain("extraArgs");
  inv.options = { reasoningEffort: "too much" };
  expect((await codexDriver.preflight!(inv)).ok).toBe(false);
});

it("reports missing binaries at preflight and runtime", async () => {
  vi.stubEnv("CODEX_BIN", path.join(inv.workdir, "absent"));
  expect((await codexDriver.preflight!(inv)).errors?.join()).toContain("@openai/codex");
  expect(await codexDriver.run(inv)).toMatchObject({ ok: false, stopReason: "error" });
});

const baseArgs = () => ["exec", "--json", "--sandbox", "workspace-write", "-C", inv.workdir, "--skip-git-repo-check"];

it("uses stdin, starts fresh by default and maps JSONL messages, usage and edits", async () => {
  const emit = vi.fn();
  const result = await codexDriver.run({ ...inv, emit, systemPrompt: "rules", resumeSessionId: "old" });
  expect(request()).toEqual({ args: [...baseArgs(), "-"], prompt: "rules\n\ntask" });
  const usage = { inputTokens: 20, outputTokens: 8, turns: 1 };
  expect(result).toMatchObject({
    ok: true, stopReason: "completed", summary: "All done", sessionId: "thread-id", usage,
    changedFiles: ["OUTPUT.txt"],
  });
  expect(emit.mock.calls.map(([event]) => event)).toEqual([
    { kind: "turn-start", turn: 1 },
    { kind: "model-message", text: "Working", turn: 1 },
    { kind: "model-message", text: "All\n done", turn: 1 },
    { kind: "usage", usage },
    { kind: "turn-end", turn: 1 },
  ]);
});

it("resumes a specific session with explicit workspace, model, effort and environment", async () => {
  inv.options = { resume: true, model: "test-model", reasoningEffort: "high", env: { TEST_CODEX_ENV: "set" } };
  await codexDriver.run({ ...inv, resumeSessionId: "previous" });
  expect(request()).toEqual({
    args: [...baseArgs(), "--model", "test-model", "-c", 'model_reasoning_effort="high"', "resume", "--", "previous", "-"],
    prompt: "task", env: "set",
  });
});

it.each([["fail", "quota exceeded"], ["truncate", "did not complete"], ["bad exit", "run codex login"]])(
  "rejects %s", async (prompt, message) => {
    const emit = vi.fn();
    const result = await codexDriver.run({ ...inv, prompt, emit });
    expect(result).toMatchObject({ ok: false, stopReason: "error", error: expect.stringContaining(message) });
    expect(emit).toHaveBeenCalledWith({ kind: "error", message: result.error });
  },
);

it("cancels an active Codex process", async () => {
  const controller = new AbortController();
  const run = codexDriver.run({ ...inv, prompt: "hang", signal: controller.signal });
  try {
    await vi.waitFor(() => expect(existsSync(path.join(inv.workdir, "ready"))).toBe(true));
  } finally {
    controller.abort();
  }
  expect(await run).toMatchObject({ ok: false, stopReason: "aborted" });
});
