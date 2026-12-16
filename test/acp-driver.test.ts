import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { RequestPermissionRequest } from "@agentclientprotocol/sdk";
import { acpDriver } from "../src/drivers/acp";
import { decidePermission } from "../src/drivers/acp-permissions";
import type { AgentInvocation } from "../src/drivers/types";
import { silentLogger } from "../src/core/logger";
import { runDriverConformance } from "../src/testing/conformance";

const cli = { command: process.execPath, args: [path.resolve("test/fixtures/fake-acp.cjs")] };
const options = { ...cli, permissions: "workspace-edits" };
let inv: AgentInvocation;
beforeEach(() => {
  const workdir = mkdtempSync(path.join(tmpdir(), "loopgen-acp-"));
  inv = { runId: "r", iteration: 0, workdir, prompt: "task", options, log: silentLogger };
});
afterEach(() => rmSync(inv.workdir, { recursive: true, force: true }));

it("passes all prompt-driven conformance checks", async () => {
  const report = await runDriverConformance({ makeDriver: () => acpDriver, optionsFor: () => options });
  expect(report.checks.filter(check => !check.passed || check.warning)).toEqual([]);
});

it("negotiates v1 and warns on unknown options and unrestricted approvals", async () => {
  const result = await acpDriver.preflight!({ ...inv, options: { ...cli, permissions: "allow-all", model: "x" } });
  expect(result.ok).toBe(true);
  expect(result.warnings?.join()).toMatch(/model.*approve/);
});

it.each([
  [{}, "command"],
  [{ command: "/missing/acp" }, "ENOENT"],
  [{ ...cli, env: { FAKE_VERSION: "2" } }, "version"],
  [{ ...cli, resume: true, env: { NO_LOAD: "1" } }, "session/load"],
] as const)("rejects invalid configuration or handshake %j", async (opts, message) => {
  const result = await acpDriver.preflight!({ ...inv, options: opts });
  expect(result.ok).toBe(false);
  expect(result.errors?.join()).toContain(message);
});

it("streams tools and messages, reports fresh USD cost and keeps context size out of usage", async () => {
  const emit = vi.fn();
  const result = await acpDriver.run({ ...inv, emit, systemPrompt: "rules", resumeSessionId: "old" });
  expect(result).toMatchObject({ ok: true, sessionId: "new-thread", summary: "All done" });
  expect(result.usage).toEqual({ turns: 1, costUsd: 0.1 });
  expect(readFileSync(path.join(inv.workdir, "OUTPUT.txt"), "utf8")).toBe("rules\n\ntask");
  expect(emit.mock.calls.map(([event]) => event.kind)).toEqual([
    "turn-start", "tool-call", "tool-result", "model-message", "model-message", "usage", "turn-end",
  ]);
});

it("loads only when enabled and excludes replayed history and cumulative cost", async () => {
  const result = await acpDriver.run({ ...inv, resumeSessionId: "old", options: { ...options, resume: true } });
  expect(result).toMatchObject({ ok: true, sessionId: "old", summary: "All done" });
  expect(result.usage).toEqual({ turns: 1 });
});

it("denies by default", async () => {
  expect(await acpDriver.run({ ...inv, options: cli })).toMatchObject({ ok: false, error: expect.stringContaining("refused") });
  expect(existsSync(path.join(inv.workdir, "OUTPUT.txt"))).toBe(false);
});

it.each([
  ["stop max_tokens", true, "max_turns"], ["stop max_turn_requests", true, "max_turns"],
  ["stop cancelled", false, "aborted"], ["exit", false, "error"], ["auth", false, "error"],
])("classifies %s", async (prompt, ok, stopReason) => {
  const result = await acpDriver.run({ ...inv, prompt });
  expect(result).toMatchObject({ ok, stopReason });
  if (prompt === "auth") expect(result.error).toContain("Authentication required");
});

it.each(["hang", "ignore"])("sends cancellation and terminates the agent (%s)", async prompt => {
  const controller = new AbortController();
  const run = acpDriver.run({ ...inv, prompt, signal: controller.signal });
  try {
    await vi.waitFor(() => expect(existsSync(path.join(inv.workdir, "ready"))).toBe(true));
  } finally {
    controller.abort();
  }
  expect(await run).toMatchObject({ ok: false, stopReason: "aborted" });
  expect(readFileSync(path.join(inv.workdir, "cancelled"), "utf8")).toBe("new-thread");
});

it("limits grants to one-time edits with known in-workspace paths", () => {
  const file = path.join(inv.workdir, "file");
  const link = path.join(inv.workdir, "escape");
  symlinkSync(tmpdir(), link, "dir");
  const req: RequestPermissionRequest = {
    sessionId: "s", toolCall: { toolCallId: "t", kind: "edit" },
    options: [{ name: "yes", optionId: "yes", kind: "allow_once" }],
  };
  const decision = () => decidePermission(req, "workspace-edits", inv.workdir).outcome.outcome;
  expect(decision()).toBe("cancelled");
  req.toolCall.content = [{ type: "diff", path: file, newText: "hi" }];
  expect(decision()).toBe("selected");
  for (const bad of ["/outside", "relative", link, path.join(link, "file"), file + "/../x", inv.workdir]) {
    req.toolCall.locations = [{ path: bad }];
    expect(decision()).toBe("cancelled");
  }
  req.toolCall.locations = [{ path: file }];
  req.toolCall.kind = "execute";
  expect(decision()).toBe("cancelled");
  expect(decidePermission(req, "allow-all", inv.workdir).outcome.outcome).toBe("selected");
  req.options[0]!.kind = "allow_always";
  expect(decidePermission(req, "allow-all", inv.workdir).outcome.outcome).toBe("cancelled");
});
