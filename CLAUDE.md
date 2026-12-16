# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

`loop-generator` is a **definition-of-done engine for coding agents**: a spec
(`.loop.yaml`) describes a task, a stack, an agent backend, and the checks that
must go from RED to GREEN; the engine invokes the agent, runs the checks, folds
the results into feedback, and re-invokes — until the checks pass or the budget
runs out — then ends in a `LoopReport` whose outcome the guards, not the agent,
decide. The CLI is `loopgen`; the package also ships as a library.

The public story (README, site) is: *write the definition of done, any agent
does the work, you get the receipt.* Keep new prose outcome-first — mechanisms
(hash-watching, baselines, budgets) belong in the trust docs, not in headlines.

## Commands

```bash
npm run dev -- <args>          # run the CLI from source (tsx), e.g. `npm run dev -- run examples/building-blocks/mock-demo.loop.yaml`
npm run loopgen -- <args>      # alias for the same thing
npm run typecheck              # tsc --noEmit (strict)
npm test                       # vitest run (whole suite)
npm run build                  # tsup → dist/ (then the `loopgen` bin works directly)
npm run coverage               # vitest + v8 coverage; gate 85% lines/functions/statements, 80% branches
npm run mutation               # Stryker mutation testing; gate 70% (break), 80% high
```

Single test / focused run (no dedicated script — call vitest directly):

```bash
npx vitest run test/engine.test.ts            # one file
npx vitest run -t "spec-tamper"               # by test name
npm run test:watch                            # watch mode
```

`loopgen` subcommands: `prepare` (author and validate a retry contract), `generate` (scaffold a spec, `-i` for interactive),
`run` (`-d`/`--driver` overrides `driver.uses`), `batch` (same `--driver`),
`lint`, `list`, `verify-driver`, `init-target` (RED `./target` scaffolds for
illustrative examples). The offline smoke path that needs no API key is
`npm run dev -- run examples/building-blocks/mock-demo.loop.yaml` (scripted
`mock` driver).

## Architecture

The system is a small core with **four plug-in points**. Everything else is
built on them.

```
LoopSpec (.loop.yaml) → parseSpec → LoopEngine.run() → loop until success/maxIterations
                                          │
              ┌────────────────┬──────────┴─────────┬────────────────────┐
          AgentDriver       Evaluator[]          TaskType            Observer[]
       (the coding agent) (the feedback tools) (prompt scaffolding) (run telemetry)
```

- **`src/core/engine.ts`** — `LoopEngine`. The whole control flow lives here:
  resolve plug-ins → preflight → optional baseline eval → per-iteration loop
  (drive agent → snapshot/diff workspace → run evaluators → `evaluateCriteria` →
  `buildFeedback`) → terminal report. Read this first; `LoopReport.outcome` is
  the canonical list of how a run can end (`success | max-iterations |
  preflight-failed | aborted | error | baseline-vacuous | spec-tampered |
  evaluator-tampered | budget-exceeded`). Each iteration's `buildFeedback` also
  carries a bounded, ignore-respecting diff of what the agent changed last turn
  (git-enabled runs only) so the next prompt reminds the agent of its own work.
- **`src/core/registry.ts` + `src/registry.ts`** — `Registry<T>` is a typed
  name→plug-in map. `createDefaultRegistries()` wires the built-ins; the engine
  takes the registries as a constructor arg, so adding a plug-in is
  register-and-pass, never editing the engine.
- **Plug-in contracts** are the `types.ts` in each plug-in dir — read these
  before implementing one:
  - `src/drivers/types.ts` — `AgentDriver` (`name`, optional `preflight`, `run`).
    Built-ins: `mock`, `claude-agent-sdk`, `grok`, `acp`, `codex`, `github-copilot`, `opencode`, `antigravity`, `cursor`.
    `run` returns an `AgentRunResult` with a `stopReason`
    (`completed|max_turns|aborted|error`) that the engine turns into honest
    warnings on otherwise-green runs. Drivers may also emit `AgentEvent`s (the
    inner trajectory: turn markers, model messages, tool calls/results, usage,
    errors) via `invocation.emit` — the engine forwards them crash-proofed to
    `RunOptions.onAgentEvent` and to observers, tagged `{runId, iteration}`.
    The Claude SDK and ACP drivers emit live, turn-stamped events. The CLI drivers
    (grok/codex/copilot/opencode/antigravity/cursor) emit a coarser post-parse trajectory. New CLI
    drivers should build on **`src/drivers/cli.ts`** (shared binary resolution,
    spawn/collect with abort handling, JSON(L) parsing, text shaping) instead of
    hand-rolling spawn plumbing.
  - `src/evaluators/types.ts` — `Evaluator` (a "feedback tool": measure the
    workspace, return `passed` + actionable `feedback`). Built-ins: `command`
    (anything with a CLI + exit code) and `experiment` (numeric metric vs
    threshold/baseline).
  - `src/tasks/types.ts` — `TaskType` (prompt scaffolding + recommended
    evaluators per category). **Advisory**: an unregistered `task.type` falls
    back to `genericTask`, so it never breaks a run. Built-ins: `function`,
    `api`, `webapp`, `experiment`, `generic`.
  - `src/observers/types.ts` — `Observer` (`name`, optional `preflight`,
    `begin(info)` → per-run session with optional `onIteration` /
    `onAgentEvent` / `onRunEnd`, the last awaited so exports can flush).
    Referenced from the spec via `observability.observers[].uses`. Built-ins:
    `jsonl` (JSONL execution trace) and `otlp` (OTLP/JSON span tree —
    run → iteration → turn → tool, warnings as span events, zero OTel
    dependency, optional HTTP push via `endpoint` or the standard
    `OTEL_EXPORTER_OTLP_*` env vars). **Observers never affect outcomes**:
    every hook is isolated, a broken observer degrades telemetry only.
    `src/observability/` holds the underlying `TraceRecord` model
    (`run.start | agent.event | iteration.end | signal | run.end`; warnings
    become deduped `signal` records) + `createTraceRecorder` / sinks;
    `loopgen run --trace <file>` is the CLI shortcut, `runWithTrace()` the
    library one.
- **`src/core/spec.ts`** — the zod schema, `parseSpec`/`loadSpecFile`, and
  `resolveWorkspaceDir`. The `.loop.yaml` shape is defined here.
- **`src/core/criteria.ts`** — declarative success rules (`all-pass`, `pass`,
  `score`, `all`/`any`/`not`) over evaluator results.

### Trust guards (false-positive defense)

"All checks passed" is only meaningful if the checks exercise the requirement
and the agent did work. The engine has layered defenses — when touching the
engine, preserve them:

- **Change detection** (`src/core/workspace.ts`): each iteration is diffed via a
  throwaway git index (`snapshotTree`/`diffTrees`). A green run that changed no
  files is flagged. Build/runtime artifacts are excluded (`DEFAULT_IGNORE_GLOBS`
  + `workspace.ignore`). When the workspace isn't a git repo (or is git-ignored),
  falls back to a content-hash walk (`snapshotContent`/`diffContent`) so a
  driver that omits `changedFiles` can't produce a false vacuous-success
  warning; driver-reported files are secondary. The run still carries a
  persistent caveat (no unified diff; large trees are capped).
- **Baseline eval** (`limits.baseline: "strict"|true|false`, default `"strict"`):
  runs checks before any agent work; if already green, the checks don't test the
  requirement, so `"strict"` fails the run (`baseline-vacuous`) before any agent
  turn; `true` only warns; `false` skips it (side-effecting checks).
- **Sequential evaluators** (`evaluation.concurrency`, default 1): evaluators
  run one at a time so checks sharing external state (one DB) can't race.
- **Spec-integrity guard** (`limits.specGuard: off|warn|error`, default `error`): the spec file
  is always excluded from the work diff; when it lives in the workspace it's
  hash-watched, and `error` mode turns a mid-run spec edit into a
  `spec-tampered` failure.
- **Evaluator-integrity guard** (`limits.evaluatorGuard: off|warn|error`, default
  `error`, `src/core/evaluator-guard.ts`): the same shape as `specGuard`, applied to the
  test files an evaluator runs (the real success criteria). `resolveGuardedFiles`
  collects test-like files named in a `command` (a bare runner like `npm test`
  names none) plus explicit `evaluators[].guard` paths; they're hash-watched and
  excluded from the work diff, and `error` mode turns a mid-run edit of them into
  an `evaluator-tampered` failure (`warn` just surfaces it; spec-tamper takes
  precedence when both fire).

### Cost/token budget ceiling

`limits.maxCostUsd` / `limits.maxTokens` (both optional) cap a run's cumulative
driver-reported usage. The engine sums `AgentRunResult.usage` across iterations
and, when a non-converging iteration pushes the total past a limit, stops with
outcome `budget-exceeded` rather than funding another turn. A satisfied
iteration always reports `success` first (getting the result is never penalized;
only further spend is capped), and an un-instrumented driver that reports no
usage can never trip a budget. `maxTokens` counts input + output combined.

### Layer 0: lint (`src/lint/`)

Static pre-execution checks that catch a misconfigured spec in milliseconds
before any agent turn (`loopgen lint`). Rules live in `src/lint/rules.ts`;
those marked `preflight: true` ALSO run inside `engine.run()` preflight via
`workspacePreflight` (`src/lint/spec-lint.ts`). So a single rule can serve both
static lint and runtime validation — check that flag before assuming a rule is
lint-only.

### Batch (`src/batch/`)

`.batch.yaml` manifests run many specs with a dependency-aware scheduler
(`needs` ordering, `concurrency` cap, and a guarantee that two items resolving
to the same workspace never run concurrently — same-repo items auto-serialize).

### Conformance harness (`src/testing/`)

`runDriverConformance` drives a candidate `AgentDriver` against temp workspaces
and asserts the behavioral contract (reports a name, creates a requested file,
applies feedback across iterations, handles aborts). Exposed three ways: the
exported `loop-generator/testing` entry, the `loopgen verify-driver <name>` CLI,
and `test/conformance.test.ts`. This is the gate for any new driver.

## Conventions & constraints

- **ESM only** (`"type": "module"`), Node ≥ 20, TypeScript strict with
  `noUncheckedIndexedAccess` and `verbatimModuleSyntax` (use `import type` for
  type-only imports).
- **zod is pinned to v4** (`^4.0.0`). This is a peer-dependency constraint from
  `@anthropic-ai/claude-agent-sdk` — do not downgrade to v3.
- **`@anthropic-ai/claude-agent-sdk` is an `optionalDependency`**, imported
  dynamically, and marked `external` in `tsup.config.ts` — never bundle it or
  make it a hard import. The package must install and run without it (that's
  what the `mock` driver and offline examples are for).
- **Public API is the barrel `src/index.ts`** (plus `src/testing/index.ts`).
  When you add an exportable plug-in or type, add it there; the README's
  "Extending it" section documents the contract users rely on.
- **Coverage/mutation exclude** `src/cli/**` (commander/inquirer wiring,
  smoke-tested via the built binary, not unit-coverable), barrel files, and
  `**/types.ts` (type-only). Don't chase coverage on those; do test core logic.

## In-repo skills (`.agents/skills/`)

The six shared skills are optional conversational guides. The CLI and library
use the versioned prompts in `src/prepare/prompts/` and enforce policy in
TypeScript. They require no skill installation. Only the self-contained Node
retry.cjs adapter is supported for preparation. Check `loopgen prepare --help`.
Run the scripted example with a fresh output path and stop before implementation.

```sh
loopgen prepare examples/prepare-retry/issue.md --config examples/prepare-retry/prepare.yaml --out prepared --json
```

Review claims and limitations in the output. Keep needs-review and error
verdicts intact. Manual authoring remains available for other stacks,
custom runners, supervised work, and older CLIs.

- **create-loop** — choose the supported preparation path or the manual workflow. Stop for review unless execution is explicitly authorized.
- **frame-app** — decompose a whole app spec into a dependency-ordered DAG of
  RED-able vertical slices (a "loop of loops"): sort fragments into
  node/artifact/cross-cutting/gate, wire setup-dependency edges, name the two
  kinds of invariants, and emit only the buildable frontier — feeding each
  frontier to frame-checks and promoting verified loops into a `.batch.yaml`.
- **frame-checks** — turn one request into falsifiable acceptance checks (each
  RED now for the right reason, hard to fake), then hand them to author-loop.
- **author-loop** — create a verified `.loop.yaml` (interview → inspect repo for
  real commands → prove it's lint-clean and starts RED).
- **debug-loop** — diagnose a failed/stalled/suspicious run by its
  `LoopReport.outcome` and reproduce the failing check without spending agent
  budget.
- **add-driver** — scaffold a new `AgentDriver` and drive it to green against
  `loopgen verify-driver`.
