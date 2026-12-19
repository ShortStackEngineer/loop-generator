import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { silentLogger } from "../src/core/logger";
import { antigravityDriver } from "../src/drivers/antigravity";
import { cursorDriver } from "../src/drivers/cursor";
import type { AgentInvocation } from "../src/drivers/types";
import { runDriverConformance } from "../src/testing/conformance";

const fake = path.resolve("test/fixtures/fake-headless.cjs");
// Stryker rewrites JS fixtures to disable type checks and drops the executable bit.
chmodSync(fake, 0o755);
let inv: AgentInvocation;
beforeEach(() => {
  vi.stubEnv("AGY_BIN", fake);
  vi.stubEnv("CURSOR_AGENT_BIN", fake);
  vi.stubEnv("CURSOR_BIN", undefined);
  vi.stubEnv("FAKE_RETRY_FIX", undefined);
  vi.stubEnv("FAKE_CLI", "agy");
  const workdir = mkdtempSync(path.join(realpathSync(tmpdir()), "loopgen-driver-"));
  inv = { runId: "r", iteration: 0, workdir, prompt: "task", options: {}, log: silentLogger };
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(inv.workdir, { recursive: true, force: true });
});

function request() {
  return JSON.parse(readFileSync(path.join(inv.workdir, "request.json"), "utf8"));
}

describe.each([
  ["agy", antigravityDriver],
  ["legacy", cursorDriver],
  ["unified", cursorDriver],
] as const)("%s CLI", (dialect, driver) => {
  beforeEach(() => { vi.stubEnv("FAKE_CLI", dialect); });

  it("passes prompt-driven conformance including structured feedback", async () => {
    const report = await runDriverConformance({ makeDriver: () => driver });
    expect(report.checks.filter(c => !c.passed || c.warning)).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it("checks the binary and validates options", async () => {
    const result = await driver.preflight!({ ...inv, options: { badKey: true } });
    expect(result.ok).toBe(true);
    expect(result.warnings?.join()).toContain("badKey");
    expect((await driver.preflight!({ ...inv, options: { resume: "yes" } })).ok).toBe(false);
    vi.stubEnv(dialect === "agy" ? "AGY_BIN" : "CURSOR_AGENT_BIN", path.join(inv.workdir, "missing"));
    expect((await driver.preflight!(inv)).ok).toBe(false);
    expect(await driver.run(inv)).toMatchObject({ ok: false, stopReason: "error" });
  });

  it("reports the final answer, session and usage and starts fresh by default", async () => {
    const emit = vi.fn();
    const result = await driver.run({ ...inv, emit, resumeSessionId: "old" });
    expect(result).toMatchObject({
      ok: true, stopReason: "completed", summary: "Done. Updated login and max turns reached messages.",
      usage: { inputTokens: 100, outputTokens: 24 },
      sessionId: dialect === "agy" ? "conversation-1" : "session-1",
    });
    if (dialect !== "legacy") expect(result.usage?.turns).toBe(3);
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ kind: "model-message" }));
    const { args } = request();
    for (const flag of ["old", "--always-approve", "--force", "--approve-mcps", "--dangerously-skip-permissions"]) {
      expect(args).not.toContain(flag);
    }
    if (dialect === "unified") expect(args).toContain("acceptEdits");
    if (dialect === "agy") expect(args).toContain("accept-edits");
  });

  it("uses the correct CLI flags for the selected executable", async () => {
    const options = {
      model: "test-model", resume: true, env: { FAKE_VALUE: "passed" },
      ...(dialect === "agy" ? { effort: "high", mode: "auto", sandbox: true }
        : { force: true, trust: true, approveMcps: true, sandbox: "enabled" }),
    };
    await driver.run({ ...inv, options, systemPrompt: "rules", resumeSessionId: "old" });
    const common = ["--output-format", "json"];
    const model = ["--model", "test-model"];
    const prefix = dialect === "agy"
      ? [...common, "--disable-slash-commands", "--mode", "auto", ...model, "--effort", "high", "--sandbox", "--conversation"]
      : [
          ...(dialect === "legacy"
            ? ["--workspace", inv.workdir, ...common, "--force", "--trust", "--approve-mcps"]
            : ["--cwd", inv.workdir, ...common, "--always-approve"]),
          ...model, "--sandbox", "enabled", "--resume",
        ];
    expect(request()).toEqual({ args: [...prefix, "old", "-p", "rules\n\ntask"], env: "passed" });
  });

  it.each(["bad exit", "garbage", "partial", "auth"])("rejects %s", async prompt => {
    const emit = vi.fn();
    const result = await driver.run({ ...inv, prompt, emit });
    expect(result).toMatchObject({ ok: false, stopReason: "error" });
    expect(emit).toHaveBeenCalledWith({ kind: "error", message: result.error });
    if (prompt === "auth") expect(result.error).toContain("Authentication required");
  });

  it("cancels an active process", async () => {
    const controller = new AbortController();
    const run = driver.run({ ...inv, prompt: "hang", signal: controller.signal });
    try {
      await vi.waitFor(() => expect(existsSync(path.join(inv.workdir, "ready"))).toBe(true), { timeout: 2500 });
    } finally {
      controller.abort();
    }
    expect(await run).toMatchObject({ ok: false, stopReason: "aborted" });
  });
});

it.each(["CANCELED", "INTERRUPTED", "INVALID", "RUNNING", "ERROR", "WAITING", "UNKNOWN"])(
  "handles Antigravity status %s even on exit zero", async status => {
    const result = await antigravityDriver.run({ ...inv, prompt: "status " + status });
    expect(result.ok).toBe(false);
    expect(result.stopReason).toBe(["CANCELED", "INTERRUPTED"].includes(status) ? "aborted" : "error");
    if (status === "WAITING") expect(result.blocker).toBe("Approve the edit?");
    if (status === "ERROR") expect(result.error).toBe("invalid model");
  },
);

it("preserves the cursor agent subcommand for CURSOR_BIN", async () => {
  vi.stubEnv("CURSOR_AGENT_BIN", undefined);
  vi.stubEnv("CURSOR_BIN", fake);
  vi.stubEnv("FAKE_CLI", "legacy");
  expect((await cursorDriver.run(inv)).ok).toBe(true);
  expect(request().args[0]).toBe("agent");
});

it("supports explicit Grok Build and separates incomplete turns from failures", async () => {
  vi.stubEnv("GROK_BIN", fake);
  vi.stubEnv("FAKE_CLI", "unified");
  inv.options = { cli: "grok", trust: true, force: true };
  expect((await cursorDriver.preflight!(inv)).warnings?.join()).toMatch(/legacy Cursor.*force/);
  expect(await cursorDriver.run({ ...inv, prompt: "limit" })).toMatchObject({ ok: true, stopReason: "max_turns" });
  expect(await cursorDriver.run({ ...inv, prompt: "failed" })).toMatchObject({ ok: false, error: "quota exceeded" });
});

it("does not send prompts to an unrelated executable named agent", async () => {
  vi.stubEnv("FAKE_CLI", "unknown");
  expect((await cursorDriver.run(inv)).ok).toBe(false);
  expect(existsSync(path.join(inv.workdir, "request.json"))).toBe(false);
});
