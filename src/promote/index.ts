import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { z } from "zod";
import { isCleanWorkspaceRelativePath, loadSpecFile, parseSpec, resolveWorkspaceDir } from "../core/spec";

/**
 * Graduate a falsified counterexample into permanent files and, optionally,
 * a guarded `command` evaluator. Planning reads inputs; only `applyPromotion`
 * writes, and only after every conflict is known.
 */

const CHALLENGE_PREFIX = ".loopgen/challenges/";
const LOOPGEN_PREFIX = ".loopgen/";

export class PromotionInputError extends Error {
  readonly exitCode = 2;

  constructor(message: string) {
    super(message);
    this.name = "PromotionInputError";
  }
}

export class PromotionConflictError extends Error {
  readonly exitCode = 1;
  readonly conflicts: readonly string[];

  constructor(message: string, conflicts: readonly string[] = []) {
    super(message);
    this.name = "PromotionConflictError";
    this.conflicts = conflicts;
  }
}

export const promotableArtifactSchema = z.object({
  path: z.string(),
  content: z.string(),
});

export const promotableRoundSchema = z.object({
  round: z.number().int().nonnegative(),
  iteration: z.number().int().nonnegative(),
  status: z.enum(["survived", "falsified", "error"]),
  exitCode: z.number().int().nullable(),
  artifacts: z.array(promotableArtifactSchema),
  feedback: z.string(),
  scopeViolations: z.array(z.string()).optional(),
  command: z.string(),
  rejectExitCodes: z.array(z.number().int()),
  timeoutMs: z.number().int().positive(),
});

export const promotableChallengeSchema = z.object({
  status: z.enum(["survived", "falsified", "error"]),
  rounds: z.array(promotableRoundSchema),
});

/** Fields promotion needs from a saved `LoopReport` or `ChallengePacket`. */
export const promotableReportSchema = z.object({
  spec: z.string().min(1).optional(),
  challenge: promotableChallengeSchema,
});

export type PromotableArtifact = z.infer<typeof promotableArtifactSchema>;
export type PromotableRound = z.infer<typeof promotableRoundSchema>;
export type PromotableReport = z.infer<typeof promotableReportSchema>;

export interface PromotionPlanOptions {
  /** Destination directory. Default `test/promoted`. Resolved against `cwd`. */
  to?: string;
  /** Promote only this falsified round. Default: every falsified round with artifacts. */
  round?: number;
  /** Optional `.loop.yaml` that receives one guarded command evaluator per round. */
  specFile?: string;
  /** Slug prefix. Default: sanitized `report.spec`, then `"promoted"`. */
  name?: string;
  /** Overwrite destination files and replace an existing evaluator alias. */
  force?: boolean;
  /** Directory relative paths resolve against. Default: `process.cwd()`. */
  cwd?: string;
}

export interface PromotionApplyOptions {
  /** Compute conflicts and return a report without creating or modifying files. */
  dryRun?: boolean;
  /** Overrides `plan.force` when set. */
  force?: boolean;
  /** Report path recorded on the `PromotionReport`. */
  source?: string;
}

export interface PromoteOptions extends PromotionPlanOptions {
  dryRun?: boolean;
}

export interface PromotionFilePlan {
  round: number;
  originalPath: string;
  /** POSIX path relative to cwd when it stays inside cwd; otherwise absolute POSIX. */
  targetPath: string;
  /** Absolute path `applyPromotion` writes. */
  absoluteTarget: string;
  content: string;
  /** Workspace-relative POSIX path. Present when a spec file was supplied. */
  workspaceRelativePath?: string;
}

export interface PromotionEvaluatorPlan {
  round: number;
  alias: string;
  command: string;
  timeoutMs: number;
  guard: string[];
}

export interface PromotionPlan {
  slug: string;
  /** `--to` as given, or the default `test/promoted`. */
  to: string;
  /** Absolute destination root. */
  destinationDir: string;
  cwd: string;
  force: boolean;
  /** Absolute spec path when `--spec` was set. */
  specFile?: string;
  /** Resolved spec workspace directory when `--spec` was set. */
  workspaceDir?: string;
  promotedRounds: number[];
  files: PromotionFilePlan[];
  evaluators: PromotionEvaluatorPlan[];
}

export interface PromotionFileReport {
  round: number;
  originalPath: string;
  targetPath: string;
}

export interface PromotionEvaluatorReport {
  round: number;
  alias: string;
  command: string;
  guard: string[];
}

export interface PromotionReport {
  source: string;
  dryRun: boolean;
  promotedRounds: number[];
  files: PromotionFileReport[];
  evaluators: PromotionEvaluatorReport[];
  specUpdated: boolean;
}

interface WrittenFile {
  path: string;
  previous: Buffer | null;
}

/** Lowercase `[a-z0-9-]+`, collapsing invalid runs to a single `-`. */
export function sanitizePromotionSlug(input: string | undefined | null): string {
  const collapsed = (input ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return collapsed.length > 0 ? collapsed : "promoted";
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const where = issue.path.map(String).join(".");
      return `  • ${where.length > 0 ? where : "(root)"}: ${issue.message}`;
    })
    .join("\n");
}

function assertCleanArtifactPath(artifactPath: string, round: number): void {
  if (!isCleanWorkspaceRelativePath(artifactPath)) {
    throw new PromotionInputError(
      `Unsafe artifact path "${artifactPath}" in round ${round}: paths must be workspace-relative and must not contain "..", absolute roots, or empty segments`,
    );
  }
}

/**
 * Read a `LoopReport` or `ChallengePacket` JSON file and require at least one
 * falsified round that captured artifacts. Every artifact path is checked
 * before anything is returned.
 */
export function loadPromotableReport(file: string): PromotableReport {
  const abs = path.resolve(file);
  let raw: string;
  try {
    raw = readFileSync(abs, "utf8");
  } catch (err) {
    throw new PromotionInputError(`Could not read report "${abs}": ${errorText(err)}`);
  }

  let data: unknown;
  try {
    data = JSON.parse(raw) as unknown;
  } catch (err) {
    throw new PromotionInputError(`Could not parse "${abs}" as JSON: ${errorText(err)}`);
  }

  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new PromotionInputError(`Report "${abs}" must be a JSON object (a LoopReport or ChallengePacket)`);
  }

  const record = data as Record<string, unknown>;
  if (!record.challenge || typeof record.challenge !== "object" || Array.isArray(record.challenge)) {
    throw new PromotionInputError(
      `Report "${abs}" has no challenge.rounds. Promote needs a falsified round with captured artifacts.`,
    );
  }

  const parsed = promotableReportSchema.safeParse(data);
  if (!parsed.success) {
    throw new PromotionInputError(`Invalid report "${abs}":\n${formatIssues(parsed.error)}`);
  }

  for (const round of parsed.data.challenge.rounds) {
    for (const artifact of round.artifacts) {
      assertCleanArtifactPath(artifact.path, round.round);
    }
  }

  const promotable = parsed.data.challenge.rounds.some(
    (round) => round.status === "falsified" && round.artifacts.length > 0,
  );
  if (!promotable) {
    throw new PromotionInputError(
      `Report "${abs}" has no falsified rounds with artifacts to promote`,
    );
  }

  return parsed.data;
}

function stripLoopgenPrefix(artifactPath: string): string {
  // The longer prefix must win so `.loopgen/challenges/probe.cjs` becomes `probe.cjs`.
  if (artifactPath.startsWith(CHALLENGE_PREFIX)) return artifactPath.slice(CHALLENGE_PREFIX.length);
  if (artifactPath.startsWith(LOOPGEN_PREFIX)) return artifactPath.slice(LOOPGEN_PREFIX.length);
  return artifactPath;
}

function toPosixPath(value: string): string {
  return value.split(path.sep).join("/");
}

function displayPath(cwd: string, abs: string): string {
  const rel = path.relative(cwd, abs);
  // `path.relative` is absolute only across Windows drives; keep that path intact.
  if (rel.startsWith("..") || path.isAbsolute(rel)) return toPosixPath(abs);
  return toPosixPath(rel);
}

function workspacePosix(workspaceDir: string, absTarget: string): string {
  const posix = toPosixPath(path.relative(workspaceDir, absTarget));
  if (!isCleanWorkspaceRelativePath(posix)) {
    throw new PromotionInputError(
      `Promoted file "${absTarget}" is outside the spec workspace "${workspaceDir}". Choose --to inside that workspace.`,
    );
  }
  return posix;
}

/**
 * Replace artifact paths in one left-to-right pass, longest match first, and
 * do not rescan text that was just inserted (a promoted path can contain the
 * original filename).
 */
export function rewriteCommand(command: string, pairs: readonly { from: string; to: string }[]): string {
  const sorted = pairs.filter((pair) => pair.from.length > 0).sort((a, b) => b.from.length - a.from.length);
  let out = "";
  let index = 0;
  while (index < command.length) {
    const match = sorted.find((pair) => command.startsWith(pair.from, index));
    if (match) {
      out += match.to;
      index += match.from.length;
    } else {
      out += command.charAt(index);
      index += 1;
    }
  }
  return out;
}

function selectRounds(report: PromotableReport, round: number | undefined): PromotableRound[] {
  if (!report.challenge || !Array.isArray(report.challenge.rounds)) {
    throw new PromotionInputError("Report has no challenge.rounds with a falsified counterexample");
  }
  const rounds = report.challenge.rounds;

  if (round !== undefined) {
    if (typeof round !== "number" || !Number.isInteger(round) || round < 0) {
      throw new PromotionInputError(`Invalid round ${String(round)}: expected a non-negative integer`);
    }
    const matches = rounds.filter((entry) => entry.round === round);
    if (matches.length === 0) {
      const known = [...new Set(rounds.map((entry) => entry.round))].join(", ");
      throw new PromotionInputError(`Unknown round ${round}. Report rounds: ${known.length > 0 ? known : "(none)"}`);
    }
    const promotable = matches.filter((entry) => entry.status === "falsified" && entry.artifacts.length > 0);
    if (promotable.length === 0) {
      const sample = matches[0]!;
      throw new PromotionInputError(
        `Round ${round} is not a falsified round with artifacts (status: ${sample.status}, artifacts: ${sample.artifacts.length})`,
      );
    }
    return promotable;
  }

  const promotable = rounds.filter((entry) => entry.status === "falsified" && entry.artifacts.length > 0);
  if (promotable.length === 0) {
    throw new PromotionInputError("Report has no falsified rounds with artifacts to promote");
  }
  return promotable;
}

/** Pure planner: no directories are created and no files are written. */
export function planPromotion(report: PromotableReport, options: PromotionPlanOptions = {}): PromotionPlan {
  if (options.to !== undefined && options.to.trim() === "") {
    throw new PromotionInputError("Destination --to must be a non-empty path");
  }

  const cwd = path.resolve(options.cwd ?? process.cwd());
  const to = options.to ?? "test/promoted";
  const destinationDir = path.resolve(cwd, to);
  const slug = sanitizePromotionSlug(options.name ?? report.spec ?? "promoted");
  const force = options.force === true;

  let specFile: string | undefined;
  let workspaceDir: string | undefined;
  if (options.specFile !== undefined) {
    if (options.specFile.trim() === "") {
      throw new PromotionInputError("Spec file --spec must be a non-empty path");
    }
    const specPath = path.resolve(cwd, options.specFile);
    try {
      const loaded = loadSpecFile(specPath);
      specFile = loaded.file;
      workspaceDir = resolveWorkspaceDir(loaded.spec, loaded.baseDir);
    } catch (err) {
      throw new PromotionInputError(errorText(err));
    }
  }

  const selected = selectRounds(report, options.round).sort((a, b) => a.round - b.round || a.iteration - b.iteration);
  const files: PromotionFilePlan[] = [];
  const evaluators: PromotionEvaluatorPlan[] = [];
  const seenTargets = new Set<string>();
  const seenAliases = new Set<string>();

  for (const round of selected) {
    const replacements: { from: string; to: string }[] = [];
    for (const artifact of round.artifacts) {
      assertCleanArtifactPath(artifact.path, round.round);
      const subpath = stripLoopgenPrefix(artifact.path);
      const roundDir = path.resolve(destinationDir, `${slug}-round-${round.round}`);
      const absoluteTarget = path.resolve(roundDir, ...subpath.split("/"));
      if (seenTargets.has(absoluteTarget)) {
        throw new PromotionInputError(
          `Duplicate promotion destination "${displayPath(cwd, absoluteTarget)}" for artifact "${artifact.path}"`,
        );
      }
      seenTargets.add(absoluteTarget);

      const workspaceRelativePath = workspaceDir ? workspacePosix(workspaceDir, absoluteTarget) : undefined;
      if (workspaceRelativePath) replacements.push({ from: artifact.path, to: workspaceRelativePath });
      files.push({
        round: round.round,
        originalPath: artifact.path,
        targetPath: displayPath(cwd, absoluteTarget),
        absoluteTarget,
        content: artifact.content,
        ...(workspaceRelativePath ? { workspaceRelativePath } : {}),
      });
    }

    if (specFile && workspaceDir) {
      const alias = `promoted-${slug}-r${round.round}`;
      if (seenAliases.has(alias)) {
        throw new PromotionInputError(`Duplicate evaluator alias "${alias}"`);
      }
      seenAliases.add(alias);
      evaluators.push({
        round: round.round,
        alias,
        command: rewriteCommand(round.command, replacements),
        timeoutMs: round.timeoutMs,
        guard: replacements.map((item) => item.to),
      });
    }
  }

  return {
    slug,
    to,
    destinationDir,
    cwd,
    force,
    ...(specFile ? { specFile } : {}),
    ...(workspaceDir ? { workspaceDir } : {}),
    promotedRounds: [...new Set(selected.map((round) => round.round))],
    files,
    evaluators,
  };
}

function aliasOf(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const alias = (value as { as?: unknown }).as;
  return typeof alias === "string" && alias.length > 0 ? alias : undefined;
}

function evaluatorNode(evaluator: PromotionEvaluatorPlan): Record<string, unknown> {
  return {
    uses: "command",
    as: evaluator.alias,
    options: {
      command: evaluator.command,
      timeoutMs: evaluator.timeoutMs,
    },
    guard: [...evaluator.guard],
  };
}

function isPassClause(value: unknown): value is { type: "pass"; evaluators: string[] } {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (value as { type?: unknown }).type === "pass" &&
    Array.isArray((value as { evaluators?: unknown }).evaluators)
  );
}

/**
 * Ensure explicit `success` criteria require every promoted evaluator.
 * Leaves omitted and `all-pass` criteria unchanged (`all-pass` already checks
 * every evaluator and is required by `profile: autonomous`).
 */
function mergeSuccessCriteria(existing: unknown, promotedAliases: readonly string[]): unknown {
  if (promotedAliases.length === 0 || existing === undefined) return existing;
  if (!existing || typeof existing !== "object" || Array.isArray(existing)) return existing;
  const record = existing as Record<string, unknown>;
  if (record.type === "all-pass") return existing;

  if (isPassClause(existing)) {
    const missing = promotedAliases.filter((alias) => !existing.evaluators.includes(alias));
    if (missing.length === 0) return existing;
    return { ...record, evaluators: [...existing.evaluators, ...missing] };
  }

  if (record.type === "all" && Array.isArray(record.of)) {
    const covered = new Set<string>();
    for (const clause of record.of) {
      if (isPassClause(clause)) {
        for (const name of clause.evaluators) covered.add(name);
      }
    }
    const missing = promotedAliases.filter((alias) => !covered.has(alias));
    if (missing.length === 0) return existing;
    return {
      ...record,
      of: [...record.of, { type: "pass", evaluators: missing }],
    };
  }

  return {
    type: "all",
    of: [existing, { type: "pass", evaluators: [...promotedAliases] }],
  };
}

function lstatOrNull(target: string): ReturnType<typeof lstatSync> | null {
  try {
    return lstatSync(target);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

function isWithinResolved(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/**
 * Reject symlinks anywhere along `boundaryRoot` -> `targetPath` (including
 * dangling symlinks at the target itself) and verify the deepest existing
 * ancestor resolves inside `boundaryRoot`.
 */
function assertSafeDestinationPath(targetPath: string, boundaryRoot: string): void {
  const root = path.resolve(boundaryRoot);
  const target = path.resolve(targetPath);
  const rel = path.relative(root, target);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new PromotionInputError(`Promoted target "${target}" escapes destination root "${root}"`);
  }

  const rootStat = lstatOrNull(root);
  if (rootStat?.isSymbolicLink()) {
    throw new PromotionInputError(`Refusing to write through symlink "${root}"`);
  }

  const segments = rel.split(path.sep);
  let cur = root;
  let deepestExisting: string | undefined = rootStat ? root : undefined;
  for (let i = 0; i < segments.length; i++) {
    cur = path.join(cur, segments[i]!);
    const st = lstatOrNull(cur);
    if (!st) break;
    if (st.isSymbolicLink()) {
      throw new PromotionInputError(`Refusing to write through symlink "${cur}"`);
    }
    deepestExisting = cur;
    if (!st.isDirectory()) break;
  }

  if (rootStat && deepestExisting) {
    const realRoot = realpathSync(root);
    const realAncestor = realpathSync(deepestExisting);
    if (!isWithinResolved(realRoot, realAncestor)) {
      throw new PromotionInputError(
        `Promoted target "${target}" resolves outside "${root}" (real path "${realAncestor}")`,
      );
    }
  }
}

function prepareSpecWrite(
  plan: PromotionPlan,
  force: boolean,
): { yaml?: string; aliasConflicts: string[] } {
  if (!plan.specFile) return { aliasConflicts: [] };

  let raw: string;
  try {
    raw = readFileSync(plan.specFile, "utf8");
  } catch (err) {
    throw new PromotionInputError(`Could not read spec file "${plan.specFile}": ${errorText(err)}`);
  }

  let data: unknown;
  try {
    data = parseYaml(raw);
  } catch (err) {
    throw new PromotionInputError(`Could not parse spec "${plan.specFile}" as YAML/JSON: ${errorText(err)}`);
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new PromotionInputError(`Spec file "${plan.specFile}" is not a YAML mapping`);
  }

  const doc = data as Record<string, unknown>;
  const existing = Array.isArray(doc.evaluators) ? doc.evaluators : [];
  const next = [...existing];
  const aliasConflicts: string[] = [];

  for (const evaluator of plan.evaluators) {
    const idx = next.findIndex((entry) => aliasOf(entry) === evaluator.alias);
    if (idx >= 0 && !force) {
      aliasConflicts.push(evaluator.alias);
      continue;
    }
    const node = evaluatorNode(evaluator);
    if (idx >= 0) next[idx] = node;
    else next.push(node);
  }

  if (!force && aliasConflicts.length > 0) return { aliasConflicts };

  const promotedAliases = plan.evaluators.map((evaluator) => evaluator.alias);
  const nextSuccess = mergeSuccessCriteria(doc.success, promotedAliases);
  const updated: Record<string, unknown> = {
    ...doc,
    evaluators: next,
    ...(nextSuccess !== undefined ? { success: nextSuccess } : {}),
  };
  let yaml: string;
  try {
    yaml = stringifyYaml(updated, { lineWidth: 0 });
  } catch (err) {
    throw new PromotionInputError(`Could not serialize spec "${plan.specFile}": ${errorText(err)}`);
  }
  yaml = yaml.replace(/\n?$/, "\n");

  let reparsed: unknown;
  try {
    reparsed = parseYaml(yaml);
  } catch (err) {
    throw new PromotionInputError(`Promoted spec is not valid YAML: ${errorText(err)}`);
  }
  try {
    parseSpec(reparsed);
  } catch (err) {
    throw new PromotionInputError(errorText(err));
  }
  return { yaml, aliasConflicts: [] };
}

function conflictMessage(fileConflicts: readonly string[], aliasConflicts: readonly string[], specFile?: string): string {
  const lines = ["Promotion conflict. No files were written."];
  if (fileConflicts.length > 0) {
    lines.push("Destination already exists:");
    for (const file of fileConflicts) lines.push(`  • ${file}`);
  }
  if (aliasConflicts.length > 0) {
    lines.push(`Evaluator alias already exists in ${specFile}:`);
    for (const alias of aliasConflicts) lines.push(`  • ${alias}`);
  }
  lines.push("Re-run with --force to overwrite destination files and replace existing aliases.");
  return lines.join("\n");
}

/** Same directory as the target so `rename` replaces the spec atomically. */
function atomicWrite(file: string, contents: string): void {
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.promote.tmp`;
  try {
    writeFileSync(tmp, contents, "utf8");
    renameSync(tmp, file);
  } catch (err) {
    try {
      unlinkSync(tmp);
    } catch {
      /* temp file may not exist; the original error is the one that matters */
    }
    throw err;
  }
}

function rollbackWrites(written: readonly WrittenFile[]): void {
  for (const entry of [...written].reverse()) {
    try {
      if (entry.previous === null) unlinkSync(entry.path);
      else writeFileSync(entry.path, entry.previous);
    } catch {
      /* best effort: the caller still reports the original failure */
    }
  }
}

function writePlannedFile(file: PromotionFilePlan, boundaryRoot: string, written: WrittenFile[]): void {
  assertSafeDestinationPath(file.absoluteTarget, boundaryRoot);
  const previous = existsSync(file.absoluteTarget) ? readFileSync(file.absoluteTarget) : null;
  mkdirSync(path.dirname(file.absoluteTarget), { recursive: true });
  writeFileSync(file.absoluteTarget, file.content, "utf8");
  written.push({ path: file.absoluteTarget, previous });
}

function toReport(plan: PromotionPlan, source: string, dryRun: boolean, specUpdated: boolean): PromotionReport {
  return {
    source,
    dryRun,
    promotedRounds: [...plan.promotedRounds],
    files: plan.files.map((file) => ({
      round: file.round,
      originalPath: file.originalPath,
      targetPath: file.targetPath,
    })),
    evaluators: plan.evaluators.map((evaluator) => ({
      round: evaluator.round,
      alias: evaluator.alias,
      command: evaluator.command,
      guard: [...evaluator.guard],
    })),
    specUpdated,
  };
}

function resolveBoundaryRoot(plan: PromotionPlan): string {
  if (plan.workspaceDir) return plan.workspaceDir;
  const rel = path.relative(path.resolve(plan.cwd), path.resolve(plan.destinationDir));
  if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) {
    return plan.cwd;
  }
  return plan.destinationDir;
}

/**
 * Check every destination and spec alias, then write. A conflict or a dry run
 * leaves the filesystem untouched. A write failure rolls back files this call
 * created or overwrote; the spec is replaced only after those files succeed.
 */
export function applyPromotion(plan: PromotionPlan, options: PromotionApplyOptions = {}): PromotionReport {
  const force = options.force ?? plan.force;
  const dryRun = options.dryRun === true;
  const source = options.source ?? "";
  const boundaryRoot = resolveBoundaryRoot(plan);

  const fileConflicts: string[] = [];
  for (const file of plan.files) {
    assertSafeDestinationPath(file.absoluteTarget, boundaryRoot);
    if (existsSync(file.absoluteTarget)) fileConflicts.push(file.absoluteTarget);
  }

  const prepared = prepareSpecWrite(plan, force);
  const aliasConflicts = prepared.aliasConflicts;
  if (!force && (fileConflicts.length > 0 || aliasConflicts.length > 0)) {
    const conflicts = [...fileConflicts, ...aliasConflicts];
    throw new PromotionConflictError(conflictMessage(fileConflicts, aliasConflicts, plan.specFile), conflicts);
  }

  if (dryRun) return toReport(plan, source, true, false);

  const written: WrittenFile[] = [];
  try {
    for (const file of plan.files) writePlannedFile(file, boundaryRoot, written);
    if (plan.specFile) atomicWrite(plan.specFile, prepared.yaml as string);
  } catch (err) {
    rollbackWrites(written);
    if (err instanceof PromotionInputError) throw err;
    throw new PromotionInputError(`Failed to write promotion: ${errorText(err)}`);
  }

  return toReport(plan, source, false, Boolean(plan.specFile));
}

/** Load, plan, and apply. `source` on the report is the absolute report path. */
export function promoteFromReportFile(file: string, options: PromoteOptions = {}): PromotionReport {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const source = path.resolve(cwd, file);
  const report = loadPromotableReport(source);
  const plan = planPromotion(report, { ...options, cwd });
  return applyPromotion(plan, { dryRun: options.dryRun === true, force: options.force, source });
}
