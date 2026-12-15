import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runCheckCommand } from "../check-validation/exec";
import type { AgentDriver, AgentRunResult, AgentUsage } from "../drivers/types";
import type { ChallengeSpec } from "./spec";
import { tail } from "./exec";
import type { Logger } from "./logger";
import { copyCandidate } from "./policy";
import { CONTENT_SNAPSHOT_FILE_CAP } from "./workspace";

/**
 * Post-green adversarial falsification.
 *
 * A verifier cannot approve or reject a candidate in prose. It falsifies only
 * by writing files inside `challengeDir` on an isolated copy and having
 * `challenge.command` exit with a configured rejection code. The worker
 * workdir is never modified.
 */

export type AdversarialRoundStatus = "survived" | "falsified" | "error";

export interface AdversarialArtifact {
  /** POSIX workspace-relative path. */
  path: string;
  /** UTF-8 file contents captured from the isolated copy. */
  content: string;
}

export interface AdversarialChallengeRound {
  /** 0-based verifier round index (not the worker iteration). */
  round: number;
  /** Worker iteration that triggered this round. */
  iteration: number;
  status: AdversarialRoundStatus;
  /** Null when the command did not run (prose, scope error, spawn failure). */
  exitCode: number | null;
  artifacts: AdversarialArtifact[];
  feedback: string;
  /** Workspace-relative paths the verifier touched outside `challengeDir`. */
  scopeViolations?: string[];
  /** Retained so a later retry can replay this counterexample unchanged. */
  command: string;
  rejectExitCodes: number[];
  timeoutMs: number;
}

export interface AdversarialChallengeReport {
  status: AdversarialRoundStatus;
  rounds: AdversarialChallengeRound[];
}

export interface AdversarialSettlement {
  /** `continue` means the iteration is unsatisfied and the worker should retry. */
  action: "survived" | "falsified" | "error" | "continue";
  status: AdversarialRoundStatus;
  rounds: AdversarialChallengeRound[];
  reason: string;
  /** Appended to the next worker prompt when `action` is `continue`. */
  note?: string;
  usage?: AgentUsage;
}

export interface WorkspaceSnapshot {
  /** Relative POSIX path → sha256 of file bytes. Directories are not entries. */
  files: Map<string, string>;
  /** Symlinks and non-regular files. Never treated as counterexample artifacts. */
  special: string[];
  /** True when the walk hit the file cap or could not be read completely. */
  overflow: boolean;
}

export interface ChallengeDiff {
  /** Created, modified, or deleted regular files outside `challengeDir`. */
  scopeViolations: string[];
  /** Created or content-modified regular files inside `challengeDir`. */
  produced: string[];
  /** Symlinks or special files that appeared or disappeared. */
  unsafe: string[];
}

export interface ChallengeCommandClassification {
  status: AdversarialRoundStatus;
  exitCode: number | null;
  feedback: string;
}

const FEEDBACK_CHARS = 8_000;

function oneLine(text: string): string {
  const line = text.split("\n").map((part) => part.trim()).find(Boolean) ?? "challenge error";
  return line.length > 240 ? `${line.slice(0, 239)}…` : line;
}

function bound(text: string): string {
  return tail(text, FEEDBACK_CHARS);
}

/** True when `rel` is `challengeDir` itself or a file nested under it. */
export function isInsideChallengeDir(rel: string, challengeDir: string): boolean {
  const dir = challengeDir.replace(/\\/g, "/").replace(/\/+$/, "");
  const norm = rel.replace(/\\/g, "/");
  return norm === dir || norm.startsWith(`${dir}/`);
}

function isInsideRoot(root: string, abs: string): boolean {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(abs);
  return resolved === resolvedRoot || resolved.startsWith(resolvedRoot + path.sep);
}

function absFromRel(root: string, rel: string): string {
  const parts = rel.split("/");
  if (parts.length === 0 || parts.some((part) => part === "" || part === "." || part === "..")) {
    throw new Error(`Unsafe challenge artifact path "${rel}"`);
  }
  const abs = path.resolve(root, ...parts);
  if (!isInsideRoot(root, abs)) throw new Error(`Artifact path escapes the workspace: ${rel}`);
  return abs;
}

const SKIPPED_DIR_NAMES = [".git", ".loopgen", "node_modules"];

/** Options for the challenge copy. Defaults match `copyCandidate` plus dropping `challengeDir`. */
export interface ChallengeIsolationOptions {
  /**
   * Workspace-relative files or directories omitted before symlink / special-file
   * rejection. A hit skips that path and everything under it.
   */
  ignore?: readonly string[];
  /**
   * `symlink` adds `<temp>/node_modules` → `<source>/node_modules` when the
   * source entry exists. That link shares the host tree; it is not a sandbox.
   */
  nodeModules?: "omit" | "symlink";
}

function isIgnoredRel(rel: string, ignore: readonly string[]): boolean {
  for (const entry of ignore) {
    if (rel === entry || rel.startsWith(`${entry}/`)) return true;
  }
  return false;
}

/**
 * Same rules as `copyCandidate`, plus `ignore` checked before `lstat` can
 * reject a symlink or other special file inside an omitted path.
 */
function copyCandidateOmitting(source: string, ignore: readonly string[]): string {
  const sourceRoot = path.resolve(source);
  const dir = mkdtempSync(path.join(tmpdir(), "loopgen-candidate-"));
  try {
    cpSync(source, dir, {
      recursive: true,
      filter(file) {
        const abs = path.resolve(file);
        const rel = path.relative(sourceRoot, abs).split(path.sep).join("/");
        if (rel && rel !== "." && isIgnoredRel(rel, ignore)) return false;
        if (abs !== sourceRoot && SKIPPED_DIR_NAMES.includes(path.basename(abs))) return false;
        const info = lstatSync(abs);
        if (!info.isDirectory() && !info.isFile()) {
          throw new Error("Cannot isolate link or special file " + file);
        }
        return true;
      },
    });
    return dir;
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

/** Link the source `node_modules` when it exists. A missing tree is left absent. */
function linkNodeModules(source: string, dest: string): void {
  const target = path.resolve(source, "node_modules");
  try {
    lstatSync(target);
  } catch {
    return;
  }
  symlinkSync(target, path.join(dest, "node_modules"));
}

/**
 * Copy `source` the same way autonomous replay does (no symlinks or special
 * files; skip `.git`, `.loopgen`, and `node_modules`), then drop `challengeDir`
 * so a pre-existing probe cannot masquerade as a verifier counterexample.
 * `ignore` is applied before symlink rejection. `nodeModules: "symlink"` then
 * links the source `node_modules` tree. Caller removes the returned directory.
 */
export function isolateCandidate(
  source: string,
  challengeDir: string,
  options?: ChallengeIsolationOptions,
): string {
  const ignore = options?.ignore ?? [];
  const nodeModules = options?.nodeModules ?? "omit";
  if (nodeModules === "symlink" && isInsideChallengeDir(challengeDir, "node_modules")) {
    throw new Error(`challengeDir "${challengeDir}" cannot overlap symlinked node_modules`);
  }
  const dir = ignore.length > 0 ? copyCandidateOmitting(source, ignore) : copyCandidate(source);
  try {
    const abs = path.resolve(dir, ...challengeDir.split("/"));
    if (!isInsideRoot(dir, abs)) {
      throw new Error(`challengeDir escapes the isolated workspace: ${challengeDir}`);
    }
    rmSync(abs, { recursive: true, force: true });
    if (nodeModules === "symlink") linkNodeModules(source, dir);
    return dir;
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

function walk(
  dir: string,
  root: string,
  snap: WorkspaceSnapshot,
  budget: { n: number },
  ignoreTopLevel: readonly string[],
): void {
  if (snap.overflow) return;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    snap.overflow = true;
    const rel = path.relative(root, dir).split(path.sep).join("/");
    if (rel) snap.special.push(rel);
    return;
  }
  const atRoot = path.relative(root, dir) === "";
  for (const entry of entries) {
    if (snap.overflow) return;
    if (atRoot && ignoreTopLevel.includes(entry.name)) continue;
    const abs = path.join(dir, entry.name);
    const rel = path.relative(root, abs).split(path.sep).join("/");
    if (entry.isSymbolicLink() || (!entry.isDirectory() && !entry.isFile())) {
      snap.special.push(rel);
      continue;
    }
    if (entry.isDirectory()) {
      walk(abs, root, snap, budget, ignoreTopLevel);
      continue;
    }
    if (budget.n <= 0) {
      snap.overflow = true;
      return;
    }
    try {
      const hash = createHash("sha256").update(readFileSync(abs)).digest("hex");
      snap.files.set(rel, hash);
      budget.n -= 1;
    } catch {
      snap.special.push(rel);
    }
  }
}

/**
 * Hash every regular file under `root`, including `.loopgen` (challenge output lives there).
 * `ignoreTopLevel` skips those direct children entirely (used for a `node_modules` symlink).
 */
export function snapshotWorkspace(
  root: string,
  options?: { ignoreTopLevel?: readonly string[] },
): WorkspaceSnapshot {
  const snap: WorkspaceSnapshot = { files: new Map(), special: [], overflow: false };
  if (!existsSync(root)) return snap;
  walk(root, root, snap, { n: CONTENT_SNAPSHOT_FILE_CAP }, options?.ignoreTopLevel ?? []);
  snap.special.sort();
  return snap;
}

/** Drop a top-level path from a verifier diff so it cannot be an unsafe file or scope violation. */
function withoutTopLevel(diff: ChallengeDiff, name: string): ChallengeDiff {
  const hidden = (rel: string) => rel === name || rel.startsWith(`${name}/`);
  return {
    scopeViolations: diff.scopeViolations.filter((rel) => !hidden(rel)),
    produced: diff.produced.filter((rel) => !hidden(rel)),
    unsafe: diff.unsafe.filter((rel) => !hidden(rel)),
  };
}

/** Diff two isolated-copy snapshots against the verifier's allowed directory. */
export function classifyWorkspaceDiff(
  before: WorkspaceSnapshot,
  after: WorkspaceSnapshot,
  challengeDir: string,
): ChallengeDiff {
  const scopeViolations: string[] = [];
  const produced: string[] = [];
  const unsafe: string[] = [];
  const beforeSpecial = new Set(before.special);
  const afterSpecial = new Set(after.special);
  for (const rel of after.special) {
    if (!beforeSpecial.has(rel)) unsafe.push(rel);
  }
  for (const rel of before.special) {
    if (!afterSpecial.has(rel)) unsafe.push(rel);
  }

  const paths = new Set<string>([...before.files.keys(), ...after.files.keys()]);
  for (const rel of paths) {
    const previous = before.files.get(rel);
    const next = after.files.get(rel);
    const inside = isInsideChallengeDir(rel, challengeDir);
    if (next !== undefined && previous !== next) {
      if (inside) produced.push(rel);
      else scopeViolations.push(rel);
    } else if (previous !== undefined && next === undefined && !inside) {
      scopeViolations.push(rel);
    }
  }
  scopeViolations.sort();
  produced.sort();
  unsafe.sort();
  return { scopeViolations, produced, unsafe };
}

/**
 * Classify a finished challenge command. Timeout, abort, signal, spawn failure,
 * and any exit outside `{0} ∪ rejectExitCodes` are errors — never survival
 * and never falsification.
 */
export function classifyChallengeCommand(args: {
  code?: number | null;
  signal?: NodeJS.Signals | null;
  timedOut?: boolean;
  aborted?: boolean;
  spawnError?: string;
  rejectExitCodes: readonly number[];
  output?: string;
  command?: string;
}): ChallengeCommandClassification {
  const output = bound((args.output ?? "").trim());
  const command = args.command ?? "";
  const header = (status: string, exitCode: number | null): string =>
    [
      status,
      command ? `command: ${command}` : "",
      `exit: ${exitCode === null ? "null" : String(exitCode)}`,
      "output:",
      output || "(no output)",
    ]
      .filter((line) => line !== "")
      .join("\n");

  if (args.spawnError) {
    return {
      status: "error",
      exitCode: null,
      feedback: header(`spawn error: ${args.spawnError}`, null),
    };
  }
  const exitCode = args.code === undefined ? null : args.code;
  if (args.timedOut) {
    return { status: "error", exitCode, feedback: header("timed out", exitCode) };
  }
  if (args.aborted) {
    return { status: "error", exitCode, feedback: header("aborted", exitCode) };
  }
  if (args.signal) {
    return { status: "error", exitCode, feedback: header(`killed by ${args.signal}`, exitCode) };
  }
  if (exitCode === 0) {
    return { status: "survived", exitCode: 0, feedback: header("exit 0", 0) };
  }
  if (exitCode !== null && args.rejectExitCodes.includes(exitCode)) {
    return { status: "falsified", exitCode, feedback: header(`rejected with exit ${exitCode}`, exitCode) };
  }
  return {
    status: "error",
    exitCode,
    feedback: header(`unexpected exit ${exitCode === null ? "null" : String(exitCode)}`, exitCode),
  };
}

function readArtifacts(root: string, rels: readonly string[]): AdversarialArtifact[] {
  return [...rels].sort().map((rel) => ({
    path: rel,
    content: readFileSync(absFromRel(root, rel), "utf8"),
  }));
}

function baseRound(
  spec: ChallengeSpec,
  round: number,
  iteration: number,
  status: AdversarialRoundStatus,
  exitCode: number | null,
  feedback: string,
  artifacts: AdversarialArtifact[] = [],
  scopeViolations?: string[],
): AdversarialChallengeRound {
  return {
    round,
    iteration,
    status,
    exitCode,
    artifacts,
    feedback,
    ...(scopeViolations && scopeViolations.length ? { scopeViolations } : {}),
    command: spec.command,
    rejectExitCodes: [...spec.rejectExitCodes],
    timeoutMs: spec.timeoutMs,
  };
}

function verifierPrompt(spec: ChallengeSpec, requirements: string): string {
  const lines = [
    "You are an adversarial verifier for a candidate that already passed the primary checks.",
    "You cannot approve or reject the candidate in prose. Prose is ignored.",
    `Your only power is to write files inside \`${spec.challengeDir}\` that form an executable counterexample.`,
    `Do not create, modify, or delete anything outside \`${spec.challengeDir}\`.`,
    `The engine will run this command in an isolated copy of the candidate: ${spec.command}`,
    "A rejection exit code falsifies the candidate. Exit 0 means it survived. Any other result is an error, not a verdict.",
    "",
    "Requirements under test:",
    requirements.trim(),
  ];
  if (spec.prompt?.trim()) {
    lines.push("", "Additional instructions:", spec.prompt.trim());
  }
  return lines.join("\n");
}

function counterexampleNote(round: AdversarialChallengeRound, output: string, detail: string): string {
  const files = round.artifacts.map((art) => `path: ${art.path}\n${art.content}`).join("\n---\n");
  return [
    detail,
    `command: ${round.command}`,
    `rejectExitCodes: ${round.rejectExitCodes.join(", ")}`,
    "failing output:",
    output.trim() || "(no output)",
    "artifacts:",
    files || "(none)",
  ].join("\n");
}

interface RoundExecution {
  round: AdversarialChallengeRound;
  usage?: AgentUsage;
}

async function executeRound(args: {
  spec: ChallengeSpec;
  driver: AgentDriver;
  workdir: string;
  runId: string;
  iteration: number;
  round: number;
  signal?: AbortSignal;
  log: Logger;
  requirements: string;
}): Promise<RoundExecution> {
  const { spec } = args;
  let temp: string | undefined;
  try {
    if (args.signal?.aborted) {
      return {
        round: baseRound(spec, args.round, args.iteration, "error", null, "aborted before verifier start"),
      };
    }
    temp = isolateCandidate(args.workdir, spec.challengeDir, {
      ignore: spec.ignore,
      nodeModules: spec.nodeModules,
    });
    const snapOpts = spec.nodeModules === "symlink" ? { ignoreTopLevel: ["node_modules"] } : undefined;
    const before = snapshotWorkspace(temp, snapOpts);
    let agent: AgentRunResult;
    try {
      args.log.info(`verifier round ${args.round} (worker iteration ${args.iteration})`);
      agent = await args.driver.run({
        runId: args.runId,
        iteration: args.round,
        workdir: temp,
        systemPrompt:
          "You are an adversarial verifier. Write an executable counterexample only inside the challenge directory. Prose is not a verdict.",
        prompt: verifierPrompt(spec, args.requirements),
        options: spec.driver.options,
        signal: args.signal,
        log: args.log,
      });
    } catch (err) {
      agent = { ok: false, stopReason: "error", error: err instanceof Error ? err.message : String(err) };
    }
    const after = snapshotWorkspace(temp, snapOpts);
    const usage = agent.usage;
    if (before.overflow || after.overflow) {
      return {
        usage,
        round: baseRound(
          spec,
          args.round,
          args.iteration,
          "error",
          null,
          `isolated snapshot exceeded ${CONTENT_SNAPSHOT_FILE_CAP} files or could not be read; verification is inconclusive`,
        ),
      };
    }
    const diff =
      spec.nodeModules === "symlink"
        ? withoutTopLevel(classifyWorkspaceDiff(before, after, spec.challengeDir), "node_modules")
        : classifyWorkspaceDiff(before, after, spec.challengeDir);
    if (diff.scopeViolations.length || diff.unsafe.length) {
      const parts = [
        diff.scopeViolations.length ? `scope violations: ${diff.scopeViolations.join(", ")}` : "",
        diff.unsafe.length ? `unsafe files: ${diff.unsafe.join(", ")}` : "",
        !agent.ok ? `verifier driver failed: ${agent.error ?? agent.stopReason ?? "error"}` : "",
      ].filter(Boolean);
      return {
        usage,
        round: baseRound(
          spec,
          args.round,
          args.iteration,
          "error",
          null,
          parts.join("\n"),
          [],
          diff.scopeViolations,
        ),
      };
    }
    if (!agent.ok) {
      return {
        usage,
        round: baseRound(
          spec,
          args.round,
          args.iteration,
          "error",
          null,
          `verifier driver failed: ${agent.error ?? agent.stopReason ?? "error"}`,
        ),
      };
    }
    if (diff.produced.length === 0) {
      return {
        usage,
        round: baseRound(
          spec,
          args.round,
          args.iteration,
          "survived",
          null,
          "verifier created or modified 0 files inside the challenge directory; prose is not falsification and the command was not run",
          [],
        ),
      };
    }
    // Read before the command so a probe that rewrites itself cannot drop the counterexample.
    let artifacts: AdversarialArtifact[];
    try {
      artifacts = readArtifacts(temp, diff.produced);
    } catch (err) {
      return {
        usage,
        round: baseRound(
          spec,
          args.round,
          args.iteration,
          "error",
          null,
          `could not read verifier artifacts: ${err instanceof Error ? err.message : String(err)}`,
        ),
      };
    }
    let classified: ChallengeCommandClassification;
    try {
      const result = await runCheckCommand(spec.command, {
        cwd: temp,
        timeoutMs: spec.timeoutMs,
        signal: args.signal,
      });
      classified = classifyChallengeCommand({
        code: result.code,
        signal: result.signal,
        timedOut: result.timedOut,
        aborted: result.aborted,
        rejectExitCodes: spec.rejectExitCodes,
        output: result.combined,
        command: spec.command,
      });
    } catch (err) {
      classified = classifyChallengeCommand({
        spawnError: err instanceof Error ? err.message : String(err),
        rejectExitCodes: spec.rejectExitCodes,
        command: spec.command,
      });
    }
    return {
      usage,
      round: baseRound(
        spec,
        args.round,
        args.iteration,
        classified.status,
        classified.exitCode,
        classified.feedback,
        classified.status === "falsified" ? artifacts : [],
      ),
    };
  } catch (err) {
    return {
      round: baseRound(
        spec,
        args.round,
        args.iteration,
        "error",
        null,
        `adversarial round failed: ${err instanceof Error ? err.message : String(err)}`,
      ),
    };
  } finally {
    if (temp) rmSync(temp, { recursive: true, force: true });
  }
}

type ReplayOutcome =
  | { ok: true }
  | { ok: false; kind: "falsified"; note: string }
  | { ok: false; kind: "error"; reason: string; note: string };

async function replayCounterexample(
  round: AdversarialChallengeRound,
  workdir: string,
  spec: Pick<ChallengeSpec, "challengeDir" | "ignore" | "nodeModules">,
  signal?: AbortSignal,
): Promise<ReplayOutcome> {
  let temp: string | undefined;
  try {
    temp = isolateCandidate(workdir, spec.challengeDir, {
      ignore: spec.ignore,
      nodeModules: spec.nodeModules,
    });
    for (const art of round.artifacts) {
      const abs = absFromRel(temp, art.path);
      mkdirSync(path.dirname(abs), { recursive: true });
      writeFileSync(abs, art.content);
    }
    let classified: ChallengeCommandClassification;
    try {
      const result = await runCheckCommand(round.command, {
        cwd: temp,
        timeoutMs: round.timeoutMs,
        signal,
      });
      classified = classifyChallengeCommand({
        code: result.code,
        signal: result.signal,
        timedOut: result.timedOut,
        aborted: result.aborted,
        rejectExitCodes: round.rejectExitCodes,
        output: result.combined,
        command: round.command,
      });
    } catch (err) {
      classified = classifyChallengeCommand({
        spawnError: err instanceof Error ? err.message : String(err),
        rejectExitCodes: round.rejectExitCodes,
        command: round.command,
      });
    }
    if (classified.status === "survived") return { ok: true };
    if (classified.status === "falsified") {
      const detail = `Prior counterexample from round ${round.round} still rejects the candidate.`;
      return { ok: false, kind: "falsified", note: counterexampleNote(round, classified.feedback, detail) };
    }
    const detail = `Prior counterexample from round ${round.round} did not pass cleanly (${classified.status}).`;
    return {
      ok: false,
      kind: "error",
      reason: `adversarial replay inconclusive: ${oneLine(classified.feedback)}`,
      note: counterexampleNote(round, classified.feedback, detail),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      kind: "error",
      reason: `adversarial replay inconclusive: ${oneLine(message)}`,
      note: counterexampleNote(round, message, `Prior counterexample from round ${round.round} could not be replayed.`),
    };
  } finally {
    if (temp) rmSync(temp, { recursive: true, force: true });
  }
}

/**
 * After primary checks pass: replay retained counterexamples (retry mode),
 * then run the next verifier round on a fresh isolated copy.
 */
export async function settleAdversarialChallenge(args: {
  challenge: ChallengeSpec;
  driver: AgentDriver;
  workdir: string;
  runId: string;
  iteration: number;
  /** True when another worker iteration is still available (`i + 1 < maxIterations`). */
  iterationsRemaining: boolean;
  rounds: readonly AdversarialChallengeRound[];
  signal?: AbortSignal;
  log: Logger;
  requirements: string;
}): Promise<AdversarialSettlement> {
  const rounds = [...args.rounds];
  try {
    if (args.challenge.onFalsified === "retry") {
      const priors = rounds.filter((round) => round.status === "falsified");
      if (priors.length) {
        const notes: string[] = [];
        const errorNotes: string[] = [];
        let firstErrorReason: string | undefined;
        for (const prior of priors) {
          const replayed = await replayCounterexample(prior, args.workdir, args.challenge, args.signal);
          if (!replayed.ok) {
            if (replayed.kind === "error") {
              errorNotes.push(replayed.note);
              if (!firstErrorReason) firstErrorReason = replayed.reason;
            } else {
              notes.push(replayed.note);
            }
          }
        }
        if (errorNotes.length) {
          return {
            action: "error",
            status: "error",
            rounds,
            reason: firstErrorReason ?? "adversarial replay inconclusive",
            note: errorNotes.join("\n\n"),
          };
        }
        if (notes.length) {
          const note = notes.join("\n\n");
          const reason = "prior adversarial counterexample still fails";
          if (args.iterationsRemaining) {
            return { action: "continue", status: "falsified", rounds, reason, note };
          }
          return { action: "falsified", status: "falsified", rounds, reason, note };
        }
      }
    }

    const executed = await executeRound({
      spec: args.challenge,
      driver: args.driver,
      workdir: args.workdir,
      runId: args.runId,
      iteration: args.iteration,
      round: rounds.length,
      signal: args.signal,
      log: args.log,
      requirements: args.requirements,
    });
    rounds.push(executed.round);
    const usage = executed.usage;
    if (executed.round.status === "survived") {
      return {
        action: "survived",
        status: "survived",
        rounds,
        reason: "adversarial challenge survived",
        usage,
      };
    }
    if (executed.round.status === "error") {
      return {
        action: "error",
        status: "error",
        rounds,
        reason: `adversarial challenge inconclusive: ${oneLine(executed.round.feedback)}`,
        usage,
      };
    }
    const note = counterexampleNote(
      executed.round,
      executed.round.feedback,
      `Adversarial counterexample from round ${executed.round.round} falsified the candidate.`,
    );
    const reason = `adversarial challenge falsified the candidate (exit ${executed.round.exitCode ?? "null"})`;
    if (args.challenge.onFalsified === "retry" && args.iterationsRemaining) {
      return { action: "continue", status: "falsified", rounds, reason, note, usage };
    }
    return { action: "falsified", status: "falsified", rounds, reason, note, usage };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    rounds.push(baseRound(args.challenge, rounds.length, args.iteration, "error", null, message));
    return {
      action: "error",
      status: "error",
      rounds,
      reason: `adversarial challenge inconclusive: ${oneLine(message)}`,
    };
  }
}
