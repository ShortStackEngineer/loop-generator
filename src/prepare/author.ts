import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { readBoundedFile, DEFAULT_INVENTORY_LIMITS } from "../check-validation/inventory";
import type { EngineRegistries } from "../core/engine";
import { silentLogger } from "../core/logger";
import type { AgentUsage } from "../drivers/types";
import { prompts, type Cases, type Frame, type Role } from "./prompts";
import { projectSchema, type Project, validateReferences } from "./schema";

export const authorSchema = z.strictObject({
  driver: projectSchema.shape.driver,
  roles: z.partialRecord(z.enum(Object.keys(prompts) as Role[]), projectSchema.shape.driver).default({}),
  maxRefinements: z.number().int().min(0).max(10).default(2),
  maxDurationMs: z.number().int().positive().max(2147483647).default(300000),
  maxFixtures: z.number().int().positive().max(100).default(12),
  maxOutputBytes: z.number().int().positive().max(DEFAULT_INVENTORY_LIMITS.maxFileBytes).default(262144),
  maxCostUsd: z.number().positive().optional(),
});

export interface RoleCall {
  role: Role;
  round: number;
  driver: string;
  model?: string;
  revision: number;
  hash: string;
  durationMs: number;
  usage?: AgentUsage;
}

export function usageSummary(calls: RoleCall[]) {
  const total = (key: keyof AgentUsage) => calls.length && calls.every(c => c.usage?.[key] != null)
    ? calls.reduce((sum, c) => sum + c.usage![key]!, 0) : null;
  return { costUsd: total("costUsd"), inputTokens: total("inputTokens"), outputTokens: total("outputTokens"), turns: total("turns") };
}

export class ReviewRequired extends Error {}

export function createAuthor(config: z.infer<typeof authorSchema>, registries: EngineRegistries,
                             root: string, signal: AbortSignal, calls: RoleCall[]) {
  return async function invoke<R extends Role>(role: R, round: number, data: unknown):
    Promise<z.infer<(typeof prompts)[R]["schema"]>> {
    signal.throwIfAborted();
    // A completed call at the cap can still be verified without buying another turn.
    if (config.maxCostUsd !== undefined && calls.length) {
      const cost = usageSummary(calls).costUsd;
      if (cost === null || cost >= config.maxCostUsd) throw new ReviewRequired("Preparation cost limit reached");
    }
    const { uses, options } = config.roles[role] ?? config.driver;
    const driver = registries.drivers.get(uses);
    const { revision, hash, body, schema } = prompts[role];
    const model = typeof options.model === "string" && /^[\w./:-]{1,128}$/.test(options.model) ? options.model : undefined;
    const call: RoleCall = { role, round, driver: uses, model, revision, hash, durationMs: 0 };
    const start = Date.now();
    const workdir = mkdtempSync(path.join(root, role + "-"));
    calls.push(call);
    try {
      const preflight = await driver.preflight?.({ workdir, options });
      signal.throwIfAborted();
      if (preflight && !preflight.ok) throw new Error(role + " driver preflight failed");
      const result = await driver.run({
        workdir, runId: randomUUID(), iteration: round, signal, log: silentLogger, options,
        prompt: body + "\nData:\n" + JSON.stringify(data),
      });
      call.usage = result.usage;
      signal.throwIfAborted();
      if (!result.ok || result.stopReason === "error" || result.stopReason === "aborted") throw new Error(role + " driver failed");
      if (result.blocker) throw new ReviewRequired(result.blocker);
      if (result.stopReason === "max_turns") throw new ReviewRequired(role + " exhausted its turn budget");
      if (config.maxCostUsd !== undefined) {
        const cost = usageSummary(calls).costUsd;
        if (cost === null) throw new ReviewRequired("Preparation cost unavailable");
        if (cost > config.maxCostUsd) throw new ReviewRequired("Preparation cost limit exceeded");
      }
      const entries = readdirSync(workdir);
      if (entries.length !== 1 || entries[0] !== "result.json") throw new Error(role + " must write only result.json");
      const output = readBoundedFile(path.join(workdir, "result.json"), {
        ...DEFAULT_INVENTORY_LIMITS, maxFileBytes: config.maxOutputBytes,
      });
      if (!output.ok) throw new Error(role + " returned invalid or oversized output");
      let json: unknown;
      try { json = JSON.parse(output.buffer.toString("utf8")); }
      catch { throw new Error(role + " returned malformed JSON"); }
      const parsed = schema.safeParse(json);
      if (!parsed.success) throw new Error(role + " invalid result at " + parsed.error.issues[0]?.path.join("."));
      return parsed.data as z.infer<(typeof prompts)[R]["schema"]>;
    } finally {
      call.durationMs = Date.now() - start;
      rmSync(workdir, { recursive: true, force: true });
    }
  };
}

export function checkFrame(project: Project, next: Frame, previous?: Frame) {
  validateReferences(project, { ...next, claims: next.claims.map(c => ({ ...c, faults: [] })) });
  for (const prior of previous?.claims ?? []) {
    if (!isDeepStrictEqual(prior, next.claims.find(c => c.id === prior.id))) {
      throw new Error("Removed or changed retained claim: " + prior.id);
    }
  }
  if (previous && [...previous.exclusions].some(gap => !next.exclusions.includes(gap))) {
    throw new Error("Removed retained limitation");
  }
}

export function checkCases(frame: Frame, next: Cases, previous: Cases) {
  if (next.length !== frame.claims.length || !frame.claims.every(c => next.some(item => item.id === c.id))) {
    throw new Error("Expected one case per claim");
  }
  for (const item of previous) {
    const updated = next.find(c => c.id === item.id)?.case;
    const prior = item.case;
    if (!updated || !isDeepStrictEqual(prior.input, updated.input) ||
        prior.expected.calls !== updated.expected.calls || prior.expected.result !== updated.expected.result ||
        (prior.expected.delays && !isDeepStrictEqual(prior.expected.delays, updated.expected.delays))) {
      throw new Error("Weakened or replaced case: " + item.id);
    }
  }
}
