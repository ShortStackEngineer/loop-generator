import { readFileSync } from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { successCriteriaSchema } from "./criteria";

/**
 * The LoopSpec is the reusable, declarative artifact the generator emits and the
 * runner consumes. `driver.uses`, `evaluators[].uses`, and `task.type` are
 * intentionally plain strings resolved against registries at run time, so the
 * schema never needs to change when you add a new plug-in.
 */

const optionsSchema = z.record(z.string(), z.unknown());

export const specEvaluatorSchema = z.object({
  /** Evaluator type to resolve from the registry. */
  uses: z.string(),
  /** Optional instance alias (so two `command` checks can be named distinctly). */
  as: z.string().optional(),
  options: optionsSchema.default({}),
  /**
   * Files this check depends on, watched by the evaluator-integrity guard
   * (`limits.evaluatorGuard`) in addition to the test files auto-detected from a
   * `command`. Each entry is a workspace-relative path to a file or a directory
   * (directories watch their test-like files recursively). Use this when the
   * check's contract isn't obvious from the command alone.
   */
  expectedFailure: z.string().min(1).optional(),
  guard: z.array(z.string()).optional(),
});

export const specObserverSchema = z.object({
  /** Observer to resolve from the observer registry (e.g. `jsonl`, `otlp`). */
  uses: z.string(),
  /** Optional instance alias (so two observers of the same type stay distinct). */
  as: z.string().optional(),
  options: optionsSchema.default({}),
});

/**
 * A workspace-relative path with no absolute root, no `"."` / `".."` segments,
 * and no empty segments (`foo//bar`, trailing slash). Used for `challengeDir`.
 */
export function isCleanWorkspaceRelativePath(input: string): boolean {
  if (input.length === 0 || input.includes("\\") || input.includes("\0")) return false;
  if (input.startsWith("/") || path.posix.isAbsolute(input) || path.win32.isAbsolute(input)) return false;
  if (/^[A-Za-z]:/.test(input)) return false;
  const segments = input.split("/");
  return segments.length > 0 && segments.every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

export const challengeSpecSchema = z.object({
  driver: z.object({
    uses: z.string().min(1, "challenge.driver.uses must be nonempty"),
    options: optionsSchema.default({}),
  }),
  /** Deterministic command run in the isolated copy after the verifier writes files. */
  command: z.string().min(1, "challenge.command must be nonempty"),
  /**
   * Directory the verifier may write. Defaults to `.loopgen/challenges`.
   * Must stay inside the workspace: no absolute paths, `"."`, or `".."` segments.
   */
  challengeDir: z
    .string()
    .min(1, "challengeDir must be nonempty")
    .refine(isCleanWorkspaceRelativePath, {
      message: "challengeDir must be a clean workspace-relative path (no absolute path, '.', or '..')",
    })
    .default(".loopgen/challenges"),
  /**
   * Exit codes that falsify the candidate. Empty lists and codes outside 1..125
   * are invalid. 0 is survival; 126+ (shell/signal) is always an error.
   */
  rejectExitCodes: z
    .array(z.number().int().min(1).max(125))
    .min(1, "rejectExitCodes must be a nonempty list of integers in 1..125")
    .default([1]),
  timeoutMs: z.number().int().positive().default(30_000),
  onFalsified: z.enum(["fail", "retry"]).default("fail"),
  /** Extra instructions appended to the verifier prompt. Prose alone cannot falsify. */
  prompt: z.string().optional(),
  /**
   * Workspace-relative files or directories left out of the isolated challenge
   * copy. Checked before symlink and special-file rejection, so a tool link
   * such as `.claude/skills` can be skipped without weakening that default.
   */
  ignore: z
    .array(
      z.string().min(1).refine(isCleanWorkspaceRelativePath, {
        message:
          "challenge.ignore entries must be clean workspace-relative paths (no absolute path, '.', or '..')",
      }),
    )
    .default([]),
  /**
   * `omit` (default) leaves `node_modules` out of the isolated copy.
   * `symlink` points `<temp>/node_modules` at `<source>/node_modules` when that
   * path exists. The link shares the host tree; it is not a security sandbox.
   */
  nodeModules: z.enum(["omit", "symlink"]).default("omit"),
}).superRefine((value, ctx) => {
  if (
    value.nodeModules === "symlink" &&
    (value.challengeDir === "node_modules" || value.challengeDir.startsWith("node_modules/"))
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["challengeDir"],
      message: `challengeDir "${value.challengeDir}" cannot overlap symlinked node_modules`,
    });
  }
});

export const loopSpecSchema = z
  .object({
    version: z.literal(1).default(1),
    name: z.string().min(1),
    description: z.string().optional(),

    task: z
      .object({ type: z.string().min(1) })
      .catchall(z.unknown())
      .default({ type: "function" }),

    stack: z
      .object({
        language: z.string().min(1),
        framework: z.string().optional(),
        packageManager: z.string().optional(),
      })
      .catchall(z.unknown())
      .optional(),

    workspace: z
      .object({
        /** Directory the agent edits, relative to the spec file (or --base). */
        dir: z.string().default("."),
        /**
         * `git`: checkpoint the workspace into `refs/loopgen/<run>/*` before the
         * run and after each iteration (git repos only), so a failed run can be
         * inspected (`git log <ref>`) and reset (`git checkout <ref> -- .`, then
         * `git clean -fd` to drop files the agent added). The exact, paste-safe
         * commands are returned on `LoopReport.snapshot` (reset/inspect) — treat
         * those as the source of truth. Non-destructive — never moves
         * HEAD/branches. `none` (default) writes no checkpoints; git-backed
         * change detection stays on regardless when the workspace is a git repo.
         */
        snapshot: z.enum(["none", "git"]).default("none"),
        /**
         * Extra glob patterns to exclude from change detection and diffs, on top
         * of the built-in artifact defaults (logs, tmp, sqlite, build output, …).
         * Keeps runtime churn from masking a no-op or inflating the diff.
         */
        ignore: z.array(z.string()).default([]),
      })
      .default({ dir: ".", snapshot: "none", ignore: [] }),

    profile: z.enum(["explore", "supervised", "autonomous"]).optional(),
    editable: z.array(z.string().min(1)).min(1).optional(),
    requirements: z.string().min(1),

    driver: z.object({
      uses: z.string(),
      options: optionsSchema.default({}),
    }),

    evaluators: z.array(specEvaluatorSchema).default([]),

    success: successCriteriaSchema.default({ type: "all-pass" }),

    limits: z
      .object({
        maxIterations: z.number().int().positive().default(5),
        maxDurationMs: z.number().int().positive().max(2147483647).optional(),
        maxStagnantIterations: z.number().int().positive().optional(),
        maxRepeatedFailures: z.number().int().positive().optional(),
        maxDriverErrors: z.number().int().positive().optional(),
        maxFeedbackChars: z.number().int().min(512).optional(),
        iterationTimeoutMs: z.number().int().positive().optional(),
        /**
         * Post-turn cost threshold for the whole run, in USD. When cumulative
         * driver-reported cost exceeds this, the loop stops with outcome
         * `budget-exceeded` instead of starting another iteration. Only
         * enforceable when the driver reports `usage.costUsd`.
         */
        maxCostUsd: z.number().positive().optional(),
        /**
         * Post-turn token threshold for the whole run, counted as cumulative input +
         * output tokens. When exceeded, the loop stops with outcome
         * `budget-exceeded`. Only enforceable when the driver reports token usage.
         */
        maxTokens: z.number().int().positive().optional(),
        /**
         * Run the evaluators once before any agent work. If they already pass,
         * the checks don't verify the requirement, so there is nothing for the
         * agent to earn. `"strict"` (default) fails the run before any agent
         * turn (outcome `baseline-vacuous`); `true` only surfaces a warning;
         * `false` skips the pre-agent run — set it when your checks have side
         * effects (db migrate/seed) that must not run twice.
         */
        baseline: z.union([z.boolean(), z.literal("strict")]).default("strict"),
        /**
         * What to do if the agent edits the loop spec file during the run (only
         * watched when the spec lives inside the workspace). `"error"` (default)
         * fails the run (outcome `spec-tampered`) so an altered success contract
         * can't report green; `"warn"` only surfaces a caveat; `"off"` disables
         * the check.
         */
        specGuard: z.enum(["off", "warn", "error"]).default("error"),
        /**
         * What to do if the agent edits a file an evaluator depends on (the test
         * files a `command` check runs, plus any `evaluators[].guard` paths). The
         * real success criteria live in those files, so editing them can fake a
         * green. `"error"` (default) fails the run (outcome `evaluator-tampered`);
         * `"warn"` only surfaces a caveat; `"off"` disables the check.
         */
        evaluatorGuard: z.enum(["off", "warn", "error"]).default("error"),
      })
      .default({ maxIterations: 5, baseline: "strict", specGuard: "error", evaluatorGuard: "error" }),

    /**
     * How the engine runs a spec's evaluators. `concurrency` defaults to 1
     * (fully sequential) so checks that share external state — several
     * `bin/rails` checks hitting one database, say — can't race and deadlock
     * into false failures. Raise it only for genuinely independent checks.
     */
    evaluation: z
      .object({ concurrency: z.number().int().positive().default(1) })
      .default({ concurrency: 1 }),

    /**
     * Telemetry consumers attached to the run. Each entry names an observer
     * (resolved from the observer registry) plus its options — e.g. write a JSONL
     * or OTLP execution trace. Advisory to the outcome: observers only watch,
     * never change success/failure, and a broken observer never fails a run.
     */
    observability: z
      .object({ observers: z.array(specObserverSchema).default([]) })
      .default({ observers: [] }),

    /**
     * Opt-in: validate the spec's command evaluators against a known-good
     * control and explicit faulty fixtures before any baseline or agent turn.
     * Relative `manifest` paths resolve against `RunOptions.baseDir`.
     * Absent on old specs — they keep their current behavior.
     */
    checkValidation: z
      .object({
        manifest: z.string().min(1, "manifest must be nonempty"),
      })
      .optional(),

    /**
     * Optional post-green adversarial falsification. Absent on old specs —
     * they keep their current success behavior. The verifier may only falsify
     * a candidate by writing an executable counterexample; prose is not a verdict.
     */
    challenge: challengeSpecSchema.optional(),

    /** Optional overrides for the task type's generated prompts. */
    prompts: z
      .object({
        system: z.string().optional(),
        initial: z.string().optional(),
        iteration: z.string().optional(),
      })
      .optional(),
  })
  .catchall(z.unknown());

export type LoopSpec = z.infer<typeof loopSpecSchema>;
export type SpecEvaluator = z.infer<typeof specEvaluatorSchema>;
export type SpecObserver = z.infer<typeof specObserverSchema>;
export type ChallengeSpec = z.infer<typeof challengeSpecSchema>;

export interface SpecIssue {
  path: PropertyKey[];
  message: string;
}

export class SpecValidationError extends Error {
  constructor(
    message: string,
    readonly issues: SpecIssue[],
  ) {
    super(message);
    this.name = "SpecValidationError";
  }
}

/** Parse + validate an already-loaded object into a LoopSpec. */
export function parseSpec(input: unknown): LoopSpec {
  const result = loopSpecSchema.safeParse(input);
  if (!result.success) {
    const issues = result.error.issues;
    const detail = issues
      .map((i) => `  • ${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("\n");
    throw new SpecValidationError(`Invalid loop spec:\n${detail}`, issues);
  }
  return result.data;
}

export interface LoadedSpec {
  spec: LoopSpec;
  /** Absolute path to the spec file. */
  file: string;
  /** Directory the spec's relative paths resolve against. */
  baseDir: string;
}

/** Read and validate a `.loop.yaml` / `.loop.json` file from disk. */
export function loadSpecFile(file: string): LoadedSpec {
  const abs = path.resolve(file);
  let raw: string;
  try {
    raw = readFileSync(abs, "utf8");
  } catch (err) {
    throw new Error(`Could not read spec file "${abs}": ${(err as Error).message}`);
  }
  let data: unknown;
  try {
    data = parseYaml(raw); // YAML is a superset of JSON, so this handles both.
  } catch (err) {
    throw new Error(`Could not parse "${abs}" as YAML/JSON: ${(err as Error).message}`);
  }
  return { spec: parseSpec(data), file: abs, baseDir: path.dirname(abs) };
}

/** Resolve the absolute workspace directory for a spec. */
export function resolveWorkspaceDir(spec: LoopSpec, baseDir: string): string {
  return path.resolve(baseDir, spec.workspace.dir);
}
