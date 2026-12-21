import { rmSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import { randomUUID, createHash } from "node:crypto";
import path from "node:path";
import type { Registry } from "./registry";
import type { AgentDriver, AgentEvent, AgentRunResult, AgentUsage, FeedbackSummary } from "../drivers/types";
import type { Evaluator, EvaluationResult } from "../evaluators/types";
import type { TaskType } from "../tasks/types";
import type { Observer, ObserverSession } from "../observers/types";
import { genericTask } from "../tasks/builtin";
import { evaluateCriteria } from "./criteria";
import { buildFeedback } from "./feedback";
import { mergePreflight } from "./preflight";
import type { PreflightResult } from "./preflight";
import { createLogger, type Logger } from "./logger";
import { resolveWorkspaceDir, type LoopSpec } from "./spec";
import {
  isGitRepo,
  changeDetectionAvailable,
  snapshotTree,
  commitTreeToRef,
  formatSnapshotCommitMessage,
  diffTrees,
  diffPatch,
  snapshotContent,
  diffContent,
  DEFAULT_IGNORE_GLOBS,
  CONTENT_SNAPSHOT_FILE_CAP,
  type ContentSnapshot,
  type TreeDiff,
} from "./workspace";
import { classifyBaseline, executionFailed, type BaselineStatus } from "./baseline";
import { candidateInventory, prepareReplay, copyCandidate } from "./policy";
import { allowed, effectiveSpec, integrityOutcome, policyErrors, reportedBlocker } from "./rules";
import { buildTurnPrompt } from "./turn-prompt";
import { assessProgress } from "./progress";
import { guardCoverage } from "./evaluator-guard";
import { writeChallengePacket } from "./challenge";
import { settleAdversarialChallenge } from "./adversarial";
import type { AdversarialChallengeReport } from "./adversarial";
import { deriveChallengeLesson, recordLesson, workspaceSpecRel } from "./lesson";
import { entriesForChangedFiles, recordPathIndex, type PathIndexEntry } from "./path-index";
import { addUsage } from "./usage";
import { workspacePreflight } from "../lint/spec-lint";
import type { CheckValidationReport } from "../check-validation/aggregate";
import {
  verifyCheckValidationInputs,
  type CheckValidationInputs,
  type CheckValidationInventory,
  type InventoryVerifyResult,
} from "../check-validation/inventory";
import { runCheckValidationGate } from "../check-validation/gate";

export type { CheckValidationInputs };

export interface EngineRegistries {
  drivers: Registry<AgentDriver>;
  evaluators: Registry<Evaluator>;
  tasks: Registry<TaskType>;
  /** Telemetry consumers referenced by `observability.observers[].uses`. Optional
   * so existing hand-built registries keep working; absent means "no observers". */
  observers?: Registry<Observer>;
}

export interface IterationReport {
  workspaceFingerprint?: string;
  iteration: number;
  agent: AgentRunResult;
  evaluations: EvaluationResult[];
  satisfied: boolean;
  reason: string;
  durationMs: number;
  /** Did the workspace actually change this iteration (git-detected)? */
  changed?: boolean;
  /** Files changed this iteration. */
  changedFiles?: string[];
  /** `git diff --stat` for this iteration. */
  diffStat?: string;
  /** Honest caveats about this iteration (incomplete agent, no-op success, …). */
  warnings: string[];
}

export interface BaselineReport {
  status?: BaselineStatus;
  satisfied: boolean;
  reason: string;
  evaluations: EvaluationResult[];
}

export type LoopOutcome =
  | "success"
  | "max-iterations"
  | "preflight-failed"
  | "aborted"
  | "error"
  | "baseline-vacuous"
  | "spec-tampered"
  | "evaluator-tampered"
  | "ready" | "blocked" | "stalled" | "oscillating" | "environment-error" | "invalid-baseline"
  | "verification-inconclusive" | "needs-review" | "budget-exceeded" | "falsified";

/**
 * Git checkpoints written when `workspace.snapshot: "git"` is set on a git
 * workspace. Non-destructive refs under `refs/loopgen/<run>/*` that let a
 * failed run be inspected and reset. Absent when snapshotting is off, the
 * workspace isn't a git repo, or the pre-run snapshot couldn't be written.
 */
export interface RunSnapshot {
  /** Ref at the pre-run workspace state — the restore target. */
  preRunRef: string;
  /** Ref at the latest per-iteration checkpoint (the agent's cumulative work). */
  latestRef?: string;
  /** Iteration checkpoints written (one per iteration that changed files). */
  checkpoints: number;
  /** Copy-pasteable command to restore the workspace to its pre-run state. */
  resetCommand: string;
  /** Copy-pasteable command to inspect what changed across the run. */
  inspectCommand?: string;
}

function describeDriver(uses: string) {
  return { uses, scripted: uses === "mock" };
}

export interface LoopReport {
  /** Configured roles, even if the run stops before invocation. Absent in older reports. */
  drivers?: { worker: ReturnType<typeof describeDriver>; challenger?: ReturnType<typeof describeDriver> };
  candidateDir?: string;
  replay?: EvaluationResult[];
  integrity?: ReturnType<typeof guardCoverage>;
  evaluatorChanges?: string[];
  handoff?: { next: string; failures: string[] };
  policy?: LoopSpec["limits"];
  spec: string;
  /** Engine run id (`randomUUID`), stable for this process's run. */
  runId: string;
  /** The ask, copied from the spec (`requirements`). */
  requirements: string;
  /** Wall-clock start, ISO-8601. */
  startedAt: string;
  /** Wall-clock end, ISO-8601. Set when the run is sealed. */
  endedAt: string;
  /**
   * Absolute path of the challenge packet written for this run
   * (`<workspace>/.loopgen/challenge.json`). Present once the file is on disk.
   */
  challengePacket?: string;
  /**
   * Absolute path of the sibling path index
   * (`<workspace>/.loopgen/path-index.json`). Maps each file this run changed,
   * and that file's post-iteration content hash, to this run id and iteration.
   * Present once the file is on disk. Earlier runs' entries are kept.
   */
  pathIndex?: string;
  outcome: LoopOutcome;
  success: boolean;
  reason: string;
  /**
   * Post-green adversarial falsification, present once `spec.challenge` has
   * run. `status` is the latest challenge result; `rounds` keeps every verifier
   * round, including captured counterexample artifacts.
   */
  challenge?: AdversarialChallengeReport;
  iterations: IterationReport[];
  totalUsage: AgentUsage;
  durationMs: number;
  preflight?: PreflightResult;
  /** Result of the pre-run baseline evaluation, if it was run. */
  baseline?: BaselineReport;
  /** Files changed across the whole run (git-detected). */
  changedFiles?: string[];
  /** `git diff --stat` across the whole run. */
  diffStat?: string;
  /** Run-level caveats — surfaced even on success (false-positive guards). */
  warnings: string[];
  /** Git checkpoints for inspect/reset, when `workspace.snapshot: "git"`. */
  snapshot?: RunSnapshot;
  error?: string;
  /**
   * Full check-validation report when the spec opted in via
   * `checkValidation.manifest`. Attached on every subsequent outcome, including
   * failures. Absent on old specs.
   */
  checkValidation?: CheckValidationReport;
  /** Manifest path + sha256 of the manifest and every recursive fixture file. */
  checkValidationInputs?: CheckValidationInputs;
  /** Evaluator aliases the manifest did not cover. */
  checkValidationUnmappedEvaluators?: string[];
}

export interface RunOptions {
  /** Check readiness without starting observers, writing receipts or driving an agent. */
  verifyOnly?: boolean;
  /** Directory the spec's relative paths resolve against (default: cwd). */
  baseDir?: string;
  /** External cancellation. */
  signal?: AbortSignal;
  /** Called after every iteration (for live progress). */
  onIteration?: (report: IterationReport) => void;
  /**
   * Called for each inner-trajectory event a driver emits during an iteration
   * (model output, tool calls, results). Live; tagged with the run id and the
   * 0-based iteration. A throwing handler can never break the run. This is the
   * minimal seam an observability sink (OTLP, a JSONL trace, Raindrop) hooks.
   */
  onAgentEvent?: (event: AgentEvent, ctx: { runId: string; iteration: number }) => void;
  /** Skip preflight checks (not recommended). */
  skipPreflight?: boolean;
  /**
   * Force the pre-run baseline evaluation, overriding the spec. `true`/`false`
   * turn it on/off; `"strict"` also fails the run if the baseline already passes.
   */
  baseline?: boolean | "strict";
  /** Override the spec's iteration budget without mutating the spec object. */
  maxIterations?: number;
  /**
   * Absolute path to the loop spec file. When it lives inside the workspace, the
   * engine watches it for tampering (the agent editing its own success criteria)
   * and excludes it from the work diff.
   */
  specFile?: string;
  log?: Logger;
}

function hashFileSafe(file: string): string | null {
  try {
    return createHash("sha256").update(readFileSync(file)).digest("hex");
  } catch {
    return null;
  }
}

/** First non-empty line of a (possibly multi-line) message, for terse logs. */
function firstLine(text: string | undefined): string {
  if (!text) return "(no detail)";
  return text.split("\n").map((l) => l.trim()).find(Boolean) ?? "(no detail)";
}

/**
 * POSIX single-quote a string so an interpolated path stays paste-safe in a
 * shell — a workspace like `/Users/Kyle Smith/proj` must survive copy-paste
 * (spaces, `$`, `;`, quotes). Wrap in single quotes; a literal `'` becomes
 * `'\''` (close-quote, escaped quote, reopen-quote).
 */
function shQuote(s: string): string {
  return `'${s.replace(/'/g, "'\\''")}'`;
}

/**
 * If cumulative usage has exceeded a configured budget, return a human-readable
 * reason; otherwise null. Cost is checked first, then combined input+output
 * tokens. A missing usage field counts as 0, so an un-instrumented driver
 * (mock, tests) simply never trips a budget.
 */
function budgetExceeded(usage: AgentUsage, limits: LoopSpec["limits"]): string | null {
  const cost = usage.costUsd ?? 0;
  if (typeof limits.maxCostUsd === "number" && cost > limits.maxCostUsd) {
    return `cost budget exceeded: $${cost.toFixed(4)} spent > $${limits.maxCostUsd.toFixed(4)} limit (limits.maxCostUsd)`;
  }
  const tokens = (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0);
  if (typeof limits.maxTokens === "number" && tokens > limits.maxTokens) {
    return `token budget exceeded: ${tokens} tokens used (input + output) > ${limits.maxTokens} limit (limits.maxTokens)`;
  }
  return null;
}

/**
 * Map `items` through `fn` with at most `limit` calls in flight at once,
 * preserving the input order in the returned results. A `limit` at or above
 * `items.length` behaves like `Promise.all`; a `limit` of `1` runs fully
 * sequentially. Used to keep evaluators that share external state (one DB, say)
 * from racing, while still allowing opt-in parallelism for independent checks.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  const workers = Math.max(1, Math.min(limit, items.length));
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]!, i);
    }
  };
  await Promise.all(Array.from({ length: workers }, worker));
  return results;
}

/** Combine the run signal with a per-iteration timeout. This signal drives the agent only. */
function iterationSignal(external: AbortSignal | undefined, timeoutMs?: number): AbortSignal | undefined {
  const signals: AbortSignal[] = [];
  if (external) signals.push(external);
  if (timeoutMs) signals.push(AbortSignal.timeout(timeoutMs));
  if (signals.length === 0) return undefined;
  if (signals.length === 1) return signals[0];
  return AbortSignal.any(signals);
}

function attachCheckValidation(
  report: LoopReport,
  gate: {
    report?: CheckValidationReport;
    inputs?: CheckValidationInputs;
    unmappedEvaluators?: string[];
    unmappedWarning?: string;
  },
): void {
  if (gate.report) report.checkValidation = gate.report;
  if (gate.inputs) report.checkValidationInputs = gate.inputs;
  if (gate.unmappedEvaluators?.length) {
    report.checkValidationUnmappedEvaluators = [...gate.unmappedEvaluators];
  }
  if (gate.unmappedWarning && !report.warnings.includes(gate.unmappedWarning)) {
    report.warnings.push(gate.unmappedWarning);
  }
}

/**
 * Re-verify check-validation inputs on a terminal path. A changed contract
 * cannot become success or baseline-vacuous — or any other post-gate outcome
 * except `spec-tampered`, which keeps precedence. Old specs (no inventory)
 * are unchanged.
 */
function applyCheckValidationIntegrity(
  report: LoopReport,
  inventory: CheckValidationInventory | undefined,
): LoopReport {
  if (!inventory) return report;
  const diff = verifyCheckValidationInputs(inventory);
  if (diff.ok) return report;
  if (!report.warnings.includes(diff.reason)) report.warnings.push(diff.reason);
  if (report.outcome === "spec-tampered") return report;
  return {
    ...report,
    outcome: "evaluator-tampered",
    success: false,
    reason: diff.reason,
  };
}

/**
 * The loop engine: resolve plug-ins, preflight, then iterate
 * (drive agent → evaluate → check criteria → feed back) until the success
 * criteria are met or the iteration budget is exhausted.
 */
export class LoopEngine {
  private readonly log: Logger;

  constructor(
    private readonly registries: EngineRegistries,
    log?: Logger,
  ) {
    this.log = log ?? createLogger("info", "engine");
  }

  async run(spec: LoopSpec, opts: RunOptions = {}): Promise<LoopReport> {
    const log = opts.log ?? this.log;
    const startedAtDate = new Date();
    const startedAt = startedAtDate.toISOString();
    const start = startedAtDate.getTime();
    const runId = randomUUID();
    const pathIndexEntries: PathIndexEntry[] = [];
    const baseDir = opts.baseDir ?? process.cwd();
    spec = effectiveSpec(spec);
    const autonomous = spec.profile === "autonomous";
    const deadline = spec.limits.maxDurationMs ? AbortSignal.timeout(spec.limits.maxDurationMs) : undefined;
    if (deadline) opts = { ...opts, signal: opts.signal ? AbortSignal.any([opts.signal, deadline]) : deadline };
    if (autonomous || spec.profile === "supervised") opts = { ...opts, baseline: "strict", skipPreflight: false };
    const original = resolveWorkspaceDir(spec, baseDir);
    const workdir = autonomous ? copyCandidate(original) : original;
    if (autonomous && opts.specFile) {
      const rel = path.relative(original, opts.specFile);
      if (!rel.startsWith("..") && !path.isAbsolute(rel)) opts = { ...opts, specFile: path.join(workdir, rel) };
    }
    try {
      return await this.runWorkspace(spec, opts, { workdir, original, baseDir, log, runId, pathIndexEntries, startedAt, start, deadline });
    } finally {
      if (autonomous && opts.verifyOnly) rmSync(workdir, { recursive: true, force: true });
    }
  }

  private async runWorkspace(spec: LoopSpec, opts: RunOptions, context: {
    workdir: string; original: string; baseDir: string; log: Logger; runId: string;
    pathIndexEntries: PathIndexEntry[]; startedAt: string; start: number; deadline?: AbortSignal;
  }): Promise<LoopReport> {
    const { workdir, original, baseDir, log, runId, pathIndexEntries, startedAt, start, deadline } = context;
    const autonomous = spec.profile === "autonomous";
    // Make the resolved workspace obvious up front — a wrong workdir (e.g. a
    // compounded relative path landing in $HOME) is otherwise silent.
    log.info(`workspace: ${workdir}`);

    // Files a tamper guard named. Seal reads this when it builds the lesson.
    // Populated as those guards fire; empty for every other outcome.
    const lessonInvolved: { files: string[] } = { files: [] };
    const noteLessonFiles = (paths: readonly string[]): void => {
      for (const file of paths) {
        if (!lessonInvolved.files.includes(file)) lessonInvolved.files.push(file);
      }
    };

    // Every terminal path goes through `seal`: stamp identity + wall-clock end,
    // then write the challenge packet and merge this run's changed paths into
    // the path index. A lesson-bearing outcome also appends that lesson to
    // `.loopgen/lessons.json`. A failed write throws, so a returned report
    // always has the packet and the path index on disk.
    const seal = (report: LoopReport): LoopReport => {
      const sealed: LoopReport = {
        ...report,
        runId,
        requirements: spec.requirements,
        startedAt,
        endedAt: new Date().toISOString(),
      };
      if ((deadline?.aborted || (spec.limits.maxDurationMs && Date.now() - start >= spec.limits.maxDurationMs)) && !sealed.outcome.endsWith("-tampered")) {
        sealed.outcome = "budget-exceeded";
        sealed.success = false;
        sealed.reason = "Run duration limit reached";
      }
      if (!sealed.success && sealed.outcome !== "ready") {
        const results = sealed.replay ?? sealed.iterations.at(-1)?.evaluations ?? sealed.baseline?.evaluations ?? [];
        sealed.handoff = {
          next: sealed.reason,
          failures: results.filter(r => !r.passed).map(r => r.name + " — " + r.feedback),
        };
      }
      if (opts.verifyOnly) return sealed;
      const lesson = deriveChallengeLesson(sealed, spec, {
        workdir,
        specRel: workspaceSpecRel(workdir, opts.specFile),
        files: lessonInvolved.files,
      });
      sealed.challengePacket = writeChallengePacket(workdir, sealed, lesson);
      log.info(`challenge packet: ${sealed.challengePacket}`);
      if (lesson) {
        const lessonsFile = recordLesson(workdir, lesson);
        log.info(`lesson (${lesson.failureClass}) run ${lesson.runId}: ${lesson.text} (${lessonsFile})`);
      }
      sealed.pathIndex = recordPathIndex(workdir, pathIndexEntries);
      log.info(`path index: ${sealed.pathIndex}`);
      return sealed;
    };

    const base: LoopReport = {
      spec: spec.name,
      drivers: {
        worker: describeDriver(spec.driver.uses),
        ...(spec.challenge ? { challenger: describeDriver(spec.challenge.driver.uses) } : {}),
      },
      policy: spec.limits,
      ...(autonomous && !opts.verifyOnly ? { candidateDir: workdir } : {}),
      runId,
      requirements: spec.requirements,
      startedAt,
      endedAt: startedAt,
      outcome: "error",
      success: false,
      reason: "",
      iterations: [],
      totalUsage: {},
      durationMs: 0,
      warnings: [],
    };

    // Resolve plug-ins up front so a typo fails fast with a helpful message.
    let driver: AgentDriver;
    let taskType: TaskType;
    let evaluators: { name: string; type: string; evaluator: Evaluator; options: Record<string, unknown> }[];
    let observers: { observer: Observer; options: Record<string, unknown> }[];
    try {
      driver = this.registries.drivers.get(spec.driver.uses);
      taskType = this.registries.tasks.tryGet(spec.task.type) ?? genericTask;
      evaluators = spec.evaluators.map((e) => ({
        name: e.as ?? e.uses,
        type: e.uses,
        evaluator: this.registries.evaluators.get(e.uses),
        options: e.options,
      }));
      const observerRegistry = this.registries.observers;
      observers = (spec.observability?.observers ?? []).map((o) => {
        if (!observerRegistry) {
          throw new Error(`No observer registry is configured, but the spec declares observer "${o.uses}".`);
        }
        return { observer: observerRegistry.get(o.uses), options: o.options };
      });
    } catch (err) {
      return seal({ ...base, reason: (err as Error).message, error: (err as Error).message });
    }

    if (!existsSync(workdir)) {
      mkdirSync(workdir, { recursive: true });
      log.info(`created workspace ${workdir}`);
    }

    base.integrity = spec.limits.evaluatorGuard === "off"
      ? { files: [], warnings: ["Evaluator protection disabled"], unguarded: spec.evaluators.map(e => e.as ?? e.uses) }
      : guardCoverage(spec, workdir);
    const problems = policyErrors(spec, base.integrity);
    if (problems.length) return seal({ ...base, outcome: "preflight-failed", reason: problems.join("; ") });
    if (autonomous) {
      try {
        candidateInventory(workdir);
      } catch (err) {
        return seal({ ...base, outcome: "preflight-failed", reason: (err as Error).message });
      }
    }
    // Check-validation gate (opt-in): prove the spec's command evaluators
    // distinguish good vs faulty fixtures BEFORE baseline or any agent turn.
    // skipPreflight / baseline:false cannot bypass an explicit request.
    let validationInventory: CheckValidationInventory | undefined;
    if (spec.checkValidation) {
      if (opts.signal?.aborted) {
        return seal({
          ...base,
          outcome: "aborted",
          reason: "run aborted",
          durationMs: Date.now() - start,
        });
      }
      log.info(`check validation: ${path.resolve(baseDir, spec.checkValidation.manifest)}`);
      const gate = await runCheckValidationGate({
        manifest: spec.checkValidation.manifest,
        baseDir,
        evaluators: spec.evaluators,
        signal: opts.signal,
      });
      attachCheckValidation(base, gate);
      validationInventory = gate.inventory;
      if (gate.status === "aborted") {
        return seal({
          ...base,
          outcome: "aborted",
          reason: "run aborted",
          durationMs: Date.now() - start,
        });
      }
      if (gate.status === "tampered") {
        if (gate.paths?.length) noteLessonFiles(gate.paths);
        return seal({
          ...base,
          outcome: "evaluator-tampered",
          reason: gate.reason ?? "check validation inputs were modified — original validation evidence is retained",
          durationMs: Date.now() - start,
        });
      }
      if (gate.status !== "ok") {
        return seal({
          ...base,
          outcome: "preflight-failed",
          reason: gate.reason ?? "check validation did not succeed",
          durationMs: Date.now() - start,
        });
      }
      if (autonomous && gate.unmappedEvaluators.length) {
        return seal({ ...base, outcome: "preflight-failed", reason: "Unvalidated checks: " + gate.unmappedEvaluators.join(", ") });
      }
      log.info(`check validation: ${gate.report?.outcome ?? "validated"}`);
    }

    // Preflight, task validation, and the iteration loop share one error
    // boundary. A throw after check validation has succeeded still returns the
    // validation evidence and writes the challenge packet. Until the tamper
    // checks exist, this only seals that evidence — the agent has not run.
    // Runs that did not opt in still propagate the exception.
    let settleException: (err: unknown) => Promise<LoopReport> = (err) => {
      const message = (err as Error).message;
      return Promise.resolve(
        seal(
          applyCheckValidationIntegrity(
            {
              ...base,
              outcome: "error",
              success: false,
              reason: message,
              error: message,
              durationMs: Date.now() - start,
            },
            validationInventory,
          ),
        ),
      );
    };
    try {
    // Resolve the adversarial verifier even when preflight is skipped, so an
    // unknown `challenge.driver.uses` fails closed (`preflight-failed`).
    // `challengeDriver.preflight` itself runs only when preflight is enabled.
    let challengeDriver: AgentDriver | undefined;
    if (spec.challenge) {
      const name = spec.challenge.driver.uses;
      const found = this.registries.drivers.tryGet(name);
      if (!found) {
        return seal({
          ...base,
          outcome: "preflight-failed",
          reason: `preflight failed:\n  • unknown challenge driver "${name}"`,
          preflight: { ok: false, errors: [`unknown challenge driver "${name}"`] },
          durationMs: Date.now() - start,
        });
      }
      challengeDriver = found;
    }
    // Preflight: driver + every evaluator.
    if (!opts.skipPreflight) {
      const checks: PreflightResult[] = [];
      // Workspace/exec sanity (resolved workdir is a real project, referenced
      // binaries/scripts exist) — catches misconfigured paths before any work.
      checks.push(workspacePreflight(spec, workdir, opts.specFile));
      if (driver.preflight) checks.push(await driver.preflight({ workdir, options: spec.driver.options }));
      if (challengeDriver?.preflight && spec.challenge) {
        checks.push(await challengeDriver.preflight({ workdir, options: spec.challenge.driver.options }));
      }
      for (const e of evaluators) {
        if (e.evaluator.preflight) checks.push(await e.evaluator.preflight({ workdir, options: e.options }));
      }
      for (const o of observers) {
        if (o.observer.preflight) checks.push(await o.observer.preflight({ workdir, options: o.options }));
      }
      const merged = mergePreflight(checks);
      for (const w of merged.warnings ?? []) log.warn(w);
      if (!merged.ok) {
        return seal(
          applyCheckValidationIntegrity(
            {
              ...base,
              outcome: "preflight-failed",
              reason: `preflight failed:\n${(merged.errors ?? []).map((e) => `  • ${e}`).join("\n")}`,
              preflight: merged,
              durationMs: Date.now() - start,
            },
            validationInventory,
          ),
        );
      }
      base.preflight = merged;
    }

    const validationErrors = taskType.validate?.(spec) ?? [];
    if (validationErrors.length) {
      return seal(
        applyCheckValidationIntegrity(
          {
            ...base,
            reason: `task validation failed: ${validationErrors.join("; ")}`,
            error: validationErrors.join("; "),
            durationMs: Date.now() - start,
          },
          validationInventory,
        ),
      );
    }

    // Workspace change tracking: lets us detect "green but the agent changed
    // nothing", the signature of checks that don't exercise the requirement.
    // Prefer git; when unavailable, fall back to a content-hash walk so a
    // driver that omits `changedFiles` can't produce a false vacuous warning.
    const gitEnabled = !autonomous && changeDetectionAvailable(workdir);
    const contentFallback = !gitEnabled;
    if (spec.workspace.snapshot === "git" && !isGitRepo(workdir)) {
      log.warn(
        `workspace.snapshot is "git" but ${workdir} is not a git repo; using content-hash change detection`,
      );
    } else if (!gitEnabled) {
      log.debug(
        "git change detection unavailable (not a repo, or workspace is git-ignored); using content-hash change detection (driver-reported files as secondary)",
      );
    }
    const baselineTree = gitEnabled ? snapshotTree(workdir) : null;
    let baselineContent: ContentSnapshot | null = null;

    // Honor `workspace.snapshot: "git"` (opt-in): checkpoint the workspace into
    // dedicated refs so a failed run can be inspected and reset — the behavior
    // the flag has always promised. Non-destructive: commits are written under
    // refs/loopgen/<runId>/* via commit-tree, never touching HEAD, the index,
    // or the working tree. Best-effort — a snapshot failure never fails the run.
    const preRunRef = `refs/loopgen/${runId}/pre-run`;
    const latestRef = `refs/loopgen/${runId}/latest`;
    const wantSnapshot = !opts.verifyOnly && spec.workspace.snapshot === "git" && gitEnabled && baselineTree !== null;
    let lastCheckpoint: string | null = null;
    let checkpoints = 0;
    if (wantSnapshot) {
      lastCheckpoint = commitTreeToRef(
        workdir,
        preRunRef,
        baselineTree!,
        formatSnapshotCommitMessage("pre-run", runId, new Date()),
        null,
      );
      if (lastCheckpoint) {
        base.snapshot = {
          preRunRef,
          checkpoints: 0,
          // `checkout … -- .` restores snapshot paths into the worktree (works
          // even with no HEAD/initial commit, where `restore --source` doesn't);
          // `clean -fd` drops files the agent added. Both are non-destructive to
          // the run refs.
          resetCommand: `git -C ${shQuote(workdir)} checkout ${preRunRef} -- . && git -C ${shQuote(workdir)} clean -fd`,
        };
        log.info(`pre-run snapshot saved at ${preRunRef} (reset with: ${base.snapshot.resetCommand})`);
      } else {
        log.warn(`workspace.snapshot: "git" requested but the pre-run snapshot could not be written; this run won't be resettable`);
      }
    }

    // Spec-integrity guard: if the loop spec lives inside the workspace, the
    // agent can edit its own success criteria. Two independent concerns:
    //   1. Always keep the spec out of the work diff so a spec-only edit can't
    //      masquerade as real work — independent of the guard policy.
    //   2. Hash-watch it for tampering, unless `specGuard: "off"`.
    // (`"warn"` surfaces a caveat; `"error"` fails the run on tamper.)
    const specGuard = spec.limits.specGuard;
    let specRel: string | undefined;
    if (opts.specFile) {
      const rel = path.relative(workdir, opts.specFile);
      if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) specRel = rel;
    }
    let specWatch: { rel: string; hash: string } | null = null;
    if (specGuard !== "off" && specRel) {
      const hash = hashFileSafe(path.resolve(workdir, specRel));
      if (hash) specWatch = { rel: specRel, hash };
    }

    // Evaluator-integrity guard: the real success criteria for a `command` check
    // are the test files it runs. Watch those (auto-detected from commands plus
    // explicit `evaluators[].guard`) so the agent can't fake a green by editing
    // them, and keep them out of the work diff so such edits don't count as work.
    const evaluatorGuard = spec.limits.evaluatorGuard;
    const guardedRels = base.integrity.files;
    log.info(`Protected evaluator files: ${guardedRels.length}. Unguarded: ${base.integrity.unguarded.join(", ") || "none"}`);
    const evaluatorWatch: { rel: string; hash: string }[] = [];
    for (const rel of guardedRels) {
      const hash = hashFileSafe(path.resolve(workdir, rel));
      if (hash) evaluatorWatch.push({ rel, hash });
    }

    const ignoreGlobs = [
      ...DEFAULT_IGNORE_GLOBS,
      ...spec.workspace.ignore,
      // Exclude the spec from the work diff whenever it's a valid in-workspace
      // path — even with the watch off — so editing it never counts as "work".
      ...(specRel ? [specRel] : []),
      // Likewise, guarded evaluator files: editing the checks isn't "work".
      ...guardedRels,
    ];

    const runWarnings: string[] = [...base.warnings, ...base.integrity.warnings];
    const evaluatorChanges = new Set<string>();
    type InventoryTamper = Extract<InventoryVerifyResult, { ok: false }>;
    const validationInputsTamper = (): InventoryTamper | null => {
      if (!validationInventory) return null;
      const diff = verifyCheckValidationInputs(validationInventory);
      if (diff.ok) return null;
      noteLessonFiles(diff.paths);
      return diff;
    };
    // Off-git: content-hash detection is independent of the driver, but lacks
    // unified diffs and respects a file-count cap — still flag it so a green
    // run never *looks* identical to a git-backed one.
    const capture = () => autonomous ? candidateInventory(workdir) : snapshotContent(workdir, ignoreGlobs);
    if (contentFallback) {
      baselineContent = capture();
      runWarnings.push(
        "git change detection is unavailable (workspace is not a git repo, or is git-ignored); file changes are detected via content hashes (no unified diff; large trees are capped)",
      );
    }

    /** Union of files changed across iterations (used for the overall report off-git). */
    const overallChangedFiles = new Set<string>();
    /** Carry the last content snapshot so each iteration walks the tree once (after), not twice. */
    let lastContent: ContentSnapshot | null = baselineContent;
    let specTampered = false;
    // Re-hash the watched spec and flag tampering. Called on every terminal path
    // that could have seen agent activity (per-iteration success, max-iterations,
    // abort, budget, error). Check-validation input integrity is re-verified
    // independently after the gate on those same paths. A no-op when the watch
    // is inactive (specGuard "off" or no specFile).
    const checkSpecTamper = (): void => {
      if (!specWatch) return;
      const now = hashFileSafe(path.resolve(workdir, specWatch.rel));
      if (now !== specWatch.hash) {
        specTampered = true;
        const msg = `the agent modified the loop spec file (${specWatch.rel}) during the run — success criteria may have been altered; this run evaluated the original in-memory spec, but re-verify the on-disk spec before re-running`;
        if (!runWarnings.includes(msg)) runWarnings.push(msg);
      }
    };
    let evaluatorTampered = false;
    let tamperedEvalFiles: string[] = [];
    // Re-hash guarded evaluator files and flag tampering — same lifecycle as
    // checkSpecTamper. A watched file that changed (or went missing) is tampering.
    const checkEvaluatorTamper = (): void => {
      if (!evaluatorWatch.length) return;
      const changed: string[] = [];
      for (const w of evaluatorWatch) {
        const now = hashFileSafe(path.resolve(workdir, w.rel));
        if (now !== w.hash) changed.push(w.rel);
      }
      if (changed.length) {
        evaluatorTampered = true;
        tamperedEvalFiles = changed;
        noteLessonFiles(changed);
        const msg = `the agent modified file(s) an evaluator depends on (${changed.join(", ")}) — the success checks themselves may have been altered; re-verify before trusting this result`;
        if (!runWarnings.includes(msg)) runWarnings.push(msg);
      }
    };
    const systemPrompt = spec.prompts?.system ?? taskType.buildSystemPrompt(spec);
    const iterations: IterationReport[] = [];
    let totalUsage: AgentUsage = {};
    let feedback: FeedbackSummary | undefined;
    let lastSessionId: string | undefined;
    let lastTree = baselineTree;
    // Rebase change tracking after checks, including the baseline. Their writes
    // must never appear in the following agent turn or its feedback.
    const auditChecks = () => {
      const tree = gitEnabled ? snapshotTree(workdir) : null;
      const content = contentFallback ? capture() : null;
      const delta = content && lastContent ? diffContent(lastContent, content)
        : diffTrees(workdir, lastTree, tree, ignoreGlobs);
      for (const file of delta.files) evaluatorChanges.add(file);
      lastTree = tree;
      lastContent = content;
    };

    // Observers: begin one session per resolved observer now that the run is
    // committed (past preflight). They see iteration + agent events live and the
    // terminal report; a failing observer is isolated, never breaking the run.
    const observerSessions = opts.verifyOnly ? [] : this.beginObservers(observers, { runId, workdir, baseDir, spec }, log);
    const finish = (report: LoopReport): Promise<LoopReport> => {
      if (evaluatorChanges.size) {
        report.evaluatorChanges = [...evaluatorChanges];
        report.warnings.push("Checks modified workspace files: " + report.evaluatorChanges.join(", "));
        report.changedFiles = [...overallChangedFiles].sort();
        delete report.diffStat;
        if (report.success && (autonomous || !overallChangedFiles.size)) {
          report.success = false;
          report.outcome = "verification-inconclusive";
          report.reason = "Evaluator writes may explain the passing result";
        }
      }
      const applied = applyCheckValidationIntegrity(report, validationInventory);
      // Integrity can flip the outcome to evaluator-tampered after the loop
      // body already returned. Capture those paths before the lesson is built.
      if (applied.outcome === "evaluator-tampered" && validationInventory) {
        const diff = verifyCheckValidationInputs(validationInventory);
        if (!diff.ok) noteLessonFiles(diff.paths);
      }
      const sealed = seal(applied);
      return this.finishObservers(observerSessions, sealed);
    };

    // Baseline evaluation: run the checks once before any agent work. If they
    // already pass, the checks probably don't test the requirement.
    const baselineSetting = opts.verifyOnly ? "strict" : opts.baseline ?? spec.limits.baseline;
    const wantBaseline = baselineSetting !== false;
    const strictBaseline = baselineSetting === "strict";
    let baseline: BaselineReport | undefined;
    // The agent can run after this point. Apply specGuard: error before
    // finish() re-checks validation inputs, so spec-tampered keeps precedence
    // over evaluator-tampered when the caught call also changed those fixtures.
    settleException = (err) => {
      checkSpecTamper();
      checkEvaluatorTamper();
      const specTamperFails = specTampered && specGuard === "error";
      const message = (err as Error).message;
      return finish({
        ...base,
        outcome: specTamperFails ? "spec-tampered" : autonomous ? "verification-inconclusive" : "error",
        success: false,
        reason: specTamperFails
          ? `the agent modified the loop spec file during the run (specGuard: error) — success criteria may have been altered`
          : message,
        ...(specTamperFails ? {} : { error: message }),
        iterations,
        totalUsage,
        warnings: runWarnings,
        baseline,
        durationMs: Date.now() - start,
      });
    };
    if (wantBaseline && evaluators.length) {
      log.info("running baseline evaluation (no agent) — disable with limits.baseline: false");
      const baseEvals = await this.runEvaluators(evaluators, {
        runId,
        iteration: -1,
        workdir,
        concurrency: spec.evaluation.concurrency,
        signal: opts.signal,
        log: log.child("baseline"),
      });
      auditChecks();
      checkSpecTamper();
      checkEvaluatorTamper();
      const baseVerdict = classifyBaseline(spec, baseEvals);
      baseline = { ...baseVerdict, evaluations: baseEvals };
      const baselineTamper = validationInputsTamper();
      if (baselineTamper) {
        const msg = baselineTamper.reason;
        if (!runWarnings.includes(msg)) runWarnings.push(msg);
        return finish({
          ...base,
          outcome: "evaluator-tampered",
          reason: msg,
          baseline,
          warnings: runWarnings,
          durationMs: Date.now() - start,
        });
      }
      if (opts.signal?.aborted) return finish({ ...base, baseline, outcome: "aborted", reason: "run aborted", durationMs: Date.now() - start });
      if ((specTampered && specGuard === "error") || (evaluatorTampered && evaluatorGuard === "error")) {
        return finish({ ...base, baseline, outcome: specTampered ? "spec-tampered" : "evaluator-tampered",
          reason: "Baseline modified protected inputs", warnings: runWarnings, durationMs: Date.now() - start });
      }
      if (baseVerdict.status === "broken" || baseVerdict.status === "inconclusive" || (autonomous && evaluatorChanges.size)) {
        return finish({ ...base, baseline, outcome: "invalid-baseline", warnings: runWarnings,
          reason: autonomous && evaluatorChanges.size ? "Baseline changed candidate files" : baseVerdict.reason, durationMs: Date.now() - start });
      }
      if (baseVerdict.satisfied) {
        const w = "success criteria already pass BEFORE any agent work — your checks likely do not verify the new requirement";
        runWarnings.push(w);
        log.warn(w);
        // Strict baseline: a vacuous check set is a hard failure, not a caveat.
        if (strictBaseline) {
          return finish({
            ...base,
            outcome: "baseline-vacuous",
            reason: `strict baseline: ${w}`,
            baseline,
            warnings: runWarnings,
            durationMs: Date.now() - start,
          });
        }
      }
    }

    if (opts.verifyOnly) return finish({ ...base, baseline, warnings: runWarnings, durationMs: Date.now() - start,
      outcome: baseline?.status === "ready" && !evaluatorChanges.size ? "ready" : "verification-inconclusive",
      reason: evaluatorChanges.size ? "Checks changed workspace files" : baseline?.reason ?? "No baseline" });
    const maxIterations = opts.maxIterations ?? spec.limits.maxIterations;
    const initial = spec.prompts?.initial ?? taskType.buildInitialPrompt(spec);
    for (let i = 0; i < maxIterations; i++) {
      if (opts.signal?.aborted) {
        checkSpecTamper();
        checkEvaluatorTamper();
        return finish({
          ...base,
          outcome: "aborted",
          reason: "run aborted",
          iterations,
          totalUsage,
          warnings: runWarnings,
          baseline,
          durationMs: Date.now() - start,
        });
      }

      const iterStart = Date.now();
      const iterLog = log.child(`iter${i}`);
      iterLog.info(`starting iteration ${i + 1}/${maxIterations}`);

      const prompt = buildTurnPrompt({
        spec, taskType, initial, iteration: i, maxIterations, guardedRels, totalUsage,
        elapsedMs: Date.now() - start, baseline, feedback,
      });

      // iterationTimeoutMs bounds the agent only. Evaluators, autonomous replay,
      // and the adversarial challenge keep the run-level signal (maxDurationMs
      // and external abort), each of which already has its own timeout.
      const driverSignal = iterationSignal(opts.signal, spec.limits.iterationTimeoutMs);
      const evalSignal = opts.signal;
      const treeBefore = gitEnabled ? lastTree : null;
      // auditChecks has already captured the post-evaluation state.
      const contentBefore = contentFallback ? lastContent : null;

      // 1) Drive the agent. Offer the previous session for resume after an
      //    incomplete (max_turns) stop; drivers opt in to actually using it.
      let agent: AgentRunResult;
      try {
        agent = await driver.run({
          runId,
          iteration: i,
          workdir,
          systemPrompt,
          prompt,
          feedback,
          resumeSessionId: lastSessionId,
          options: spec.driver.options,
          signal: driverSignal,
          emit:
            opts.onAgentEvent || observerSessions.length
              ? (event) => {
                  // An observability sink must never break a run; each consumer
                  // is isolated so a throw can't fail the iteration.
                  if (opts.onAgentEvent) {
                    try {
                      opts.onAgentEvent(event, { runId, iteration: i });
                    } catch {
                      /* ignore */
                    }
                  }
                  for (const s of observerSessions) {
                    try {
                      s.onAgentEvent?.(event, { iteration: i });
                    } catch {
                      /* ignore */
                    }
                  }
                }
              : undefined,
          log: iterLog.child("driver"),
        });
      } catch (err) {
        agent = { ok: false, stopReason: "error", error: (err as Error).message };
      }
      const driverTimedOut = Boolean(driverSignal?.aborted && !opts.signal?.aborted);
      totalUsage = addUsage(totalUsage, agent.usage);
      if (agent.sessionId) lastSessionId = agent.sessionId;
      if (!agent.ok) iterLog.warn(`driver error: ${firstLine(agent.error)}`);
      else if (agent.stopReason === "max_turns") iterLog.warn("agent stopped: max turns reached (incomplete)");

      // 2) Compute what actually changed, then evaluate the workspace.
      const treeAfter = gitEnabled ? snapshotTree(workdir) : null;
      lastTree = treeAfter ?? lastTree;

      // Checkpoint this iteration's result (only when it actually changed the
      // tree) so `latest` chains readable per-turn history back to `pre-run`.
      if (wantSnapshot && lastCheckpoint && treeAfter && treeAfter !== treeBefore) {
        const oid = commitTreeToRef(
          workdir,
          latestRef,
          treeAfter,
          formatSnapshotCommitMessage(i, runId, new Date()),
          lastCheckpoint,
        );
        if (oid) {
          lastCheckpoint = oid;
          checkpoints += 1;
          base.snapshot = {
            ...base.snapshot!,
            latestRef,
            checkpoints,
            inspectCommand: `git -C ${shQuote(workdir)} diff ${preRunRef} ${latestRef}`,
          };
        }
      }
      const gitDiff = diffTrees(workdir, treeBefore, treeAfter, ignoreGlobs);
      const contentAfter = contentFallback ? capture() : null;
      if (contentAfter) lastContent = contentAfter;
      const contentDiff: TreeDiff | null =
        contentFallback && contentBefore && contentAfter ? diffContent(contentBefore, contentAfter) : null;

      // Resolution order: git → content-hash → driver self-report.
      let changed: boolean;
      let changedFiles: string[];
      let iterDiffStat = "";
      /** Driver claimed files when content-hash saw none — only trusted if the walk hit the cap. */
      let driverClaimUnverified = false;
      if (gitEnabled) {
        changed = gitDiff.changed;
        changedFiles = gitDiff.files;
        iterDiffStat = gitDiff.stat;
      } else if (contentDiff) {
        changed = contentDiff.changed;
        changedFiles = contentDiff.files;
        // Content-hash is authoritative under the file cap. Only defer to the
        // driver's self-report when the walk may have missed files (cap hit).
        const hitCap =
          (contentBefore?.size ?? 0) >= CONTENT_SNAPSHOT_FILE_CAP ||
          (contentAfter?.size ?? 0) >= CONTENT_SNAPSHOT_FILE_CAP;
        if (!autonomous && !contentDiff.changed && (agent.changedFiles?.length ?? 0) > 0) {
          if (hitCap) {
            changed = true;
            changedFiles = agent.changedFiles!;
            driverClaimUnverified = true;
            iterDiffStat = `${agent.changedFiles!.length} file(s) driver-reported (content-hash walk hit cap)`;
          }
          // else: ignore the claim — a fabricating driver must not silence the vacuous guard
        }
        if (!iterDiffStat) iterDiffStat = contentDiff.stat;
      } else {
        changed = (agent.changedFiles?.length ?? 0) > 0;
        changedFiles = agent.changedFiles ?? [];
      }
      for (const f of changedFiles) overallChangedFiles.add(f);
      // Hash now, before evaluators run, so the index records post-iteration
      // bytes and not later check side effects. `.loopgen` paths are dropped.
      pathIndexEntries.push(...entriesForChangedFiles(workdir, changedFiles, runId, i, autonomous ? undefined : contentAfter));

      const stop = (outcome: LoopOutcome, reason: string, warnings = runWarnings) => {
        const overall = this.overallChanges(
          workdir, gitEnabled, baselineTree, lastTree, baselineContent, lastContent, ignoreGlobs, overallChangedFiles,
        );
        return finish({
          ...base, outcome, success: outcome === "success", reason, iterations, totalUsage, baseline,
          changedFiles: overall.files, diffStat: overall.stat || undefined,
          warnings, durationMs: Date.now() - start,
        });
      };
      checkSpecTamper();
      checkEvaluatorTamper();
      const outside = changedFiles.filter(f => !allowed(f, spec.editable));
      const beforeCheckTamper = validationInputsTamper();
      const protectedAddition = autonomous && changedFiles.find(file =>
        spec.evaluators.some(e => e.guard?.some(entry => allowed(file, [entry]))));
      if (protectedAddition && !evaluatorTampered) {
        evaluatorTampered = true;
        tamperedEvalFiles = [protectedAddition];
      }
      const unsafe = integrityOutcome(spec.limits, specTampered, evaluatorTampered) || beforeCheckTamper;
      const evaluations = unsafe || outside.length || opts.signal?.aborted ? [] : await this.runEvaluators(evaluators, {
        runId,
        iteration: i,
        workdir,
        concurrency: spec.evaluation.concurrency,
        signal: evalSignal,
        log: iterLog.child("eval"),
      });

      // 3) Check criteria and build feedback for the next turn. When git change
      //    detection is on and this iteration actually changed something, hand
      //    the agent a bounded diff of what it just did — this feedback becomes
      //    the next iteration's prompt, so it stops re-deriving known state.
      auditChecks();
      const verdict = evaluations.length ? evaluateCriteria(spec.success, evaluations)
        : { satisfied: false, reason: "No checks ran" };
      if (evalSignal?.aborted || evaluations.some(executionFailed)) {
        verdict.satisfied = false;
        verdict.reason = "Evaluator execution failed";
      }
      feedback = buildFeedback(evaluations, verdict, {
        previous: iterations.at(-1)?.evaluations ?? baseline?.evaluations,
        maxChars: spec.limits.maxFeedbackChars,
        diff:
          gitEnabled && gitDiff.changed
            ? { files: gitDiff.files, patch: diffPatch(workdir, treeBefore, treeAfter, ignoreGlobs) }
            : contentDiff?.changed
              ? { files: contentDiff.files }
              : undefined,
      });

      // 4) Honest caveats about this iteration.
      const iterWarnings: string[] = [];
      if (driverTimedOut) {
        iterWarnings.push("agent timed out after iterationTimeoutMs; evaluating partial workspace changes");
      }
      if (driverClaimUnverified) {
        iterWarnings.push(
          "content-hash walk hit the file cap; treating driver-reported changedFiles as the change list (unverified)",
        );
      }
      if (verdict.satisfied && !changed) {
        if (gitEnabled) {
          iterWarnings.push(
            "criteria satisfied but the agent changed no files — this run may not have done any work (checks may be vacuous)",
          );
        } else if (contentFallback) {
          iterWarnings.push(
            "criteria satisfied but no file content changes were detected — this run may not have done any work (checks may be vacuous)",
          );
        } else {
          // Last-resort wording when even content hashing is unavailable.
          iterWarnings.push(
            "criteria satisfied but the driver reported no file changes — this run may not have done any work (checks may be vacuous; change detection is unverified without git)",
          );
        }
      }
      if (verdict.satisfied && (agent.stopReason === "max_turns" || agent.stopReason === "error" || !agent.ok)) {
        iterWarnings.push(
          `criteria satisfied, but the agent did not complete (${agent.stopReason ?? "error"}); success rests on the checks alone`,
        );
      }
      for (const w of iterWarnings) iterLog.warn(w);

      const report: IterationReport = {
        workspaceFingerprint: treeAfter ?? createHash("sha256").update(JSON.stringify([...(contentAfter ?? [])].sort())).digest("hex"),
        iteration: i,
        agent,
        evaluations,
        satisfied: verdict.satisfied,
        reason: verdict.reason,
        durationMs: Date.now() - iterStart,
        changed,
        changedFiles,
        diffStat: iterDiffStat || undefined,
        warnings: iterWarnings,
      };
      iterations.push(report);
      opts.onIteration?.(report);
      for (const s of observerSessions) {
        try {
          s.onIteration?.(report);
        } catch {
          /* an observer must never break a run */
        }
      }
      iterLog.info(`result: ${verdict.satisfied ? "PASS" : "not yet"} — ${verdict.reason}`);

      checkSpecTamper();
      checkEvaluatorTamper();
      if (specTampered && specGuard === "error") return stop("spec-tampered",
        "the agent modified the loop spec file during the run (specGuard: error) — success criteria may have been altered");
      const validationProblem = beforeCheckTamper || validationInputsTamper();
      if (validationProblem) return stop("evaluator-tampered", validationProblem.reason);
      if (evaluatorTampered && evaluatorGuard === "error") return stop("evaluator-tampered",
        `the agent modified evaluator file(s) during the run (evaluatorGuard: error): ${tamperedEvalFiles.join(", ")} — success checks may have been altered`);
      if (autonomous && evaluatorChanges.size) return stop("verification-inconclusive", "Checks modified candidate files");
      if (outside.length) return stop("needs-review", "Changes outside editable paths: " + outside.join(", "));
      // Legacy runs classify cancellation on the very last failed turn as exhausted.
      if (opts.signal?.aborted && (validationInventory || spec.profile || deadline || i + 1 < maxIterations)) {
        return stop("aborted", "run aborted");
      }
      const blocker = reportedBlocker(agent);
      if (blocker) return stop("blocked", blocker);
      const usageMissing = (spec.limits.maxCostUsd && agent.usage?.costUsd == null) ||
        (spec.limits.maxTokens && (agent.usage?.inputTokens == null || agent.usage.outputTokens == null));
      if (usageMissing) {
        const warning = "Driver usage incomplete, configured spending threshold cannot be verified";
        if (!runWarnings.includes(warning)) runWarnings.push(warning);
        if (autonomous) return stop("needs-review", warning);
      }
      let spent = budgetExceeded(totalUsage, spec.limits);
      if (spent && verdict.satisfied) {
        if (autonomous) return stop("budget-exceeded", spent);
        runWarnings.push(spent);
      }
      if (verdict.satisfied) {
        if (autonomous) {
          if (!agent.ok || agent.stopReason !== "completed" || !overallChangedFiles.size) {
            return stop("needs-review", "No confirmed completed agent work");
          }
          const patch = diffContent(baselineContent!, lastContent!);
          if (!patch.changed) return stop("needs-review", "No net candidate changes");
          const replayDir = prepareReplay(original, workdir, baselineContent!, patch.files);
          try {
            const before = candidateInventory(replayDir);
            base.replay = await this.runEvaluators(evaluators, {
              runId, iteration: i, workdir: replayDir,
              concurrency: spec.evaluation.concurrency, signal: evalSignal, log: iterLog.child("replay"),
            });
            if (evalSignal?.aborted || base.replay.some(executionFailed) || !evaluateCriteria(spec.success, base.replay).satisfied ||
                diffContent(before, candidateInventory(replayDir)).changed ||
                diffContent(lastContent!, candidateInventory(workdir)).changed) {
              return stop("verification-inconclusive", "Fresh-copy verification failed or changed files");
            }
          } finally {
            rmSync(replayDir, { recursive: true, force: true });
          }
        }
        if (spec.challenge && challengeDriver) {
          const decision = await settleAdversarialChallenge({
            challenge: spec.challenge,
            driver: challengeDriver,
            workdir,
            runId,
            iteration: i,
            iterationsRemaining: i + 1 < maxIterations,
            rounds: base.challenge?.rounds ?? [],
            signal: evalSignal,
            log: iterLog.child("challenge"),
            requirements: spec.requirements,
          });
          if (decision.usage) {
            totalUsage = addUsage(totalUsage, decision.usage);
            spent = budgetExceeded(totalUsage, spec.limits);
          }
          base.challenge = { status: decision.status, rounds: decision.rounds };
          iterLog.info(`adversarial challenge: ${decision.status} (${decision.rounds.length} round(s))`);
          if (decision.action === "continue") {
            report.satisfied = false;
            report.reason = decision.reason;
            const rawText = [decision.note, feedback?.text]
              .filter((part): part is string => Boolean(part))
              .join("\n\n");
            const maxChars = feedback?.maxChars ?? spec.limits.maxFeedbackChars;
            const boundedText =
              maxChars != null && rawText.length > maxChars
                ? rawText.slice(0, Math.max(0, maxChars - 24)) + "\n… see full run report"
                : rawText;
            feedback = {
              passed: false,
              reason: decision.reason,
              text: boundedText,
              evaluations: feedback?.evaluations ?? [],
              maxChars,
            };
          } else if (decision.action === "survived") {
            if (spent) {
              if (autonomous) return stop("budget-exceeded", spent);
              if (!runWarnings.includes(spent)) runWarnings.push(spent);
            }
            return stop("success", verdict.reason, [...runWarnings, ...iterWarnings]);
          } else if (decision.action === "error") {
            report.satisfied = false;
            report.reason = decision.reason;
            return stop("verification-inconclusive", decision.reason);
          } else {
            report.satisfied = false;
            report.reason = decision.reason;
            return stop("falsified", decision.reason);
          }
        } else {
          return stop("success", verdict.reason, [...runWarnings, ...iterWarnings]);
        }
      }

      if (spent) {
        iterLog.warn(spent);
        return stop("budget-exceeded", spent);
      }
      if (spec.profile && spec.profile !== "explore" && evaluations.some(executionFailed)) {
        return stop("environment-error", "Check could not execute");
      }
      const progress = assessProgress(iterations, spec.limits);
      if (progress) return stop(progress.outcome, progress.reason);
    }

    checkSpecTamper();
    checkEvaluatorTamper();
    const overall = this.overallChanges(
      workdir,
      gitEnabled,
      baselineTree,
      lastTree,
      baselineContent,
      lastContent,
      ignoreGlobs,
      overallChangedFiles,
    );
    if (validationInventory && opts.signal?.aborted) {
      return finish({
        ...base,
        outcome: "aborted",
        reason: "run aborted",
        iterations,
        totalUsage,
        warnings: runWarnings,
        baseline,
        changedFiles: overall.files,
        diffStat: overall.stat || undefined,
        durationMs: Date.now() - start,
      });
    }
    return finish({
      ...base,
      outcome: "max-iterations",
      success: false,
      reason: `exhausted ${maxIterations} iteration(s) without satisfying: ${feedback?.reason ?? "criteria"}`,
      iterations,
      totalUsage,
      baseline,
      changedFiles: overall.files,
      diffStat: overall.stat || undefined,
      warnings: runWarnings,
      durationMs: Date.now() - start,
    });
    } catch (err) {
      // Preserve exception propagation for runs that have not opted in.
      if (!spec.checkValidation && !autonomous) throw err;
      return settleException(err);
    }
  }

  /**
   * Whole-run change summary: git tree diff when available, otherwise
   * content-hash baseline→now (or the union of per-iteration files).
   */
  private overallChanges(
    workdir: string,
    gitEnabled: boolean,
    baselineTree: string | null,
    lastTree: string | null,
    baselineContent: ContentSnapshot | null,
    /** End-of-run content snapshot when available (avoids a third full walk). */
    endContent: ContentSnapshot | null,
    ignoreGlobs: string[],
    overallChangedFiles: Set<string>,
  ): TreeDiff {
    if (gitEnabled) return diffTrees(workdir, baselineTree, lastTree, ignoreGlobs);
    if (baselineContent) {
      const now = endContent ?? snapshotContent(workdir, ignoreGlobs);
      const diff = diffContent(baselineContent, now);
      if (diff.changed) return diff;
    }
    const files = [...overallChangedFiles].sort();
    return {
      changed: files.length > 0,
      files,
      stat: files.length ? `${files.length} file(s) changed across run` : "",
    };
  }

  /**
   * Begin a session for each resolved observer. A throwing `begin` is isolated
   * and logged — that observer is simply dropped, never failing the run.
   */
  private beginObservers(
    observers: { observer: Observer; options: Record<string, unknown> }[],
    info: { runId: string; workdir: string; baseDir: string; spec: LoopSpec },
    log: Logger,
  ): ObserverSession[] {
    const sessions: ObserverSession[] = [];
    for (const o of observers) {
      try {
        sessions.push(o.observer.begin({ ...info, log, options: o.options }));
      } catch (err) {
        log.warn(`observer "${o.observer.name}" failed to start: ${(err as Error).message}`);
      }
    }
    return sessions;
  }

  /**
   * Fire `onRunEnd` on each session (awaited, isolated) and return the report
   * unchanged. Awaiting lets an observer flush a network export before the run
   * resolves; isolation keeps a failed flush from ever failing the run.
   */
  private async finishObservers(sessions: ObserverSession[], report: LoopReport): Promise<LoopReport> {
    for (const s of sessions) {
      try {
        await s.onRunEnd?.(report);
      } catch {
        /* an observer must never break a run */
      }
    }
    return report;
  }

  private async runEvaluators(
    evaluators: { name: string; type: string; evaluator: Evaluator; options: Record<string, unknown> }[],
    ctx: { runId: string; iteration: number; workdir: string; concurrency: number; signal?: AbortSignal; log: Logger },
  ): Promise<EvaluationResult[]> {
    // Sequential by default (concurrency: 1) so evaluators sharing external
    // state can't race; order-preserving regardless of the limit.
    return mapWithConcurrency(evaluators, ctx.concurrency, async (e): Promise<EvaluationResult> => {
      const start = Date.now();
      try {
        const outcome = await e.evaluator.evaluate({
          runId: ctx.runId,
          iteration: ctx.iteration,
          workdir: ctx.workdir,
          options: e.options,
          signal: ctx.signal,
          log: ctx.log.child(e.name),
        });
        return {
          name: e.name,
          type: e.type,
          ok: outcome.ok ?? true,
          passed: outcome.passed,
          score: outcome.score,
          feedback: outcome.feedback,
          details: outcome.details,
          error: outcome.error,
          durationMs: Date.now() - start,
        };
      } catch (err) {
        return {
          name: e.name,
          type: e.type,
          ok: false,
          passed: false,
          feedback: `Evaluator threw: ${(err as Error).message}`,
          error: (err as Error).message,
          durationMs: Date.now() - start,
        };
      }
    });
  }
}
