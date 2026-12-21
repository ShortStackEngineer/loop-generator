# Getting started

`loop-generator` is a definition-of-done engine for coding agents. You define the checks that are red today and go green only when the work is finished; the engine drives any coding agent inside a guarded workspace, feeds every failure back, and ends with a report you can review before accepting a single diff.

> [!TIP]
> **Prefer to learn by doing?** Open the [interactive workshop](https://shortstackengineer.github.io/loop-generator/course/#/big-picture). Watch a weak test pass a broken retry client, tighten the check, try to fool it, and download a runnable project at the end — no install or API key needed.

<!-- id: install -->
## Install

Requires Node.js 20 or newer. From a checkout of the repository:

```bash
npm ci
```

All commands in this guide use `npm run loopgen -- <args>`, which runs the CLI directly from source with no build step. To install the `loopgen` binary globally on your PATH from this checkout, build and link it once:

```bash
npm run build && npm link
```

The built-in `mock` driver is scripted and runs completely offline — no API key or external CLI is needed to try the demos below. When you are ready to run a real coding agent (Claude, Codex, Grok, GitHub Copilot, Cursor, Antigravity, an ACP agent, or a local model via OpenCode), see the [Drivers guide](./drivers.md).

<!-- id: delegate -->
## Run the offline calendar demo

In the [calendar example](../examples/calendar/calendar.loop.yaml), a coding agent fixes stale availability and a second agent challenges the fix. Both agents are scripted. The challenger controls the order of the replies, so you can reproduce the race every time.

```bash
npm run loopgen -- verify examples/calendar/calendar.loop.yaml
npm run loopgen -- run examples/calendar/calendar.loop.yaml --report calendar.loop.report.json
npm run loopgen -- review calendar.loop.report.json
```

1. **`verify`** checks that the tests accept a working calendar and reject a broken one. `READY` means the checks caught the starting bug before either agent ran. The calendar still shows Monday's availability on Tuesday.
2. **`run`** works in a temporary copy. The first fix ignores replies for other days. The tests pass, but the [challenger](./adversarial-falsification.md) switches **Monday → Tuesday → Monday**. Both Monday replies match the selected day. The older one arrives last and reopens a booked 11 AM slot. That's the failure behind `adversarial challenge: falsified`.
3. **`review`** shows the result after the agent gives each request its own ID. The original failing case passes and a second challenge finds no new failure (`survived (2 rounds)`). Look for `Replay checks: calendar ✓` to confirm the tests also pass on a fresh copy.

Look for `worker: mock (scripted), challenger: mock (scripted)` in the summary. The JSON report and the workspace's `.loopgen/challenge.json` record the configured roles under `drivers`, even if a run stops before either driver starts. Older reports may omit this field.

Inspect `challenge.rounds[0].feedback` in the report to see the stale reply change the free hours from `[12]` to `[11, 12]`. The original example stays unchanged. A content-hash warning is expected because the fixture has no `.git` directory.

Optionally, preview where [`promote`](./promote.md) would save the failing case as a regression test. This dry run writes no files.

```bash
npm run loopgen -- promote calendar.loop.report.json --dry-run --to examples/calendar/app/regressions
```

> [!NOTE]
> Want an even smaller smoke test? Run `npm run loopgen -- run examples/building-blocks/mock-demo.loop.yaml`. Run it a second time and watch it fail immediately with `baseline-vacuous` after zero agent turns — the answer is already there, so there is nothing left to earn. Reset with `rm -rf examples/building-blocks/.workspace`.

### Try a supervised loop in your project

From the Loop Generator checkout, replace `path/to/project` with your project root.

```bash
npm run loopgen -- init path/to/project
```

This creates a supervised draft in `loop-contract/`. [Implement the check and fill in the working and broken examples](./delegation.md#design-the-check) before running `verify`. If you only need a YAML template for an existing test suite, see [`generate --workspace`](./authoring-loops.md#4-generate-the-skeleton-then-edit).

<!-- id: concepts -->
## Core concepts

Everything in `loop-generator` snaps onto five small building blocks:

| Piece | What it does | Built-ins |
| --- | --- | --- |
| **Driver** | Wraps a coding agent behind one interface | `claude-agent-sdk`, `codex`, `grok`, `github-copilot`, `cursor`, `antigravity`, `acp`, `opencode`, `mock` |
| **Checks (`evaluators:`)** | Runs a check against the workspace and returns pass/fail plus feedback | `command`, `experiment` |
| **Task type** | Frames the prompt and default check scaffolding for a class of work | `function`, `api`, `webapp`, `experiment`, `generic` |
| **Observer** | Records run telemetry (outcomes and step-by-step tool logs) without affecting verdicts | `jsonl`, `otlp` |
| **Success criteria** | Declarative rule over check results | `all-pass`, `pass`, `score`, `all` / `any` / `not` |

The `command` check covers anything with a CLI and an exit code — test suites, type checkers, linters, builds, and custom scripts. The `experiment` check parses a numeric metric (from JSON output or a file) and compares it against thresholds or baselines for performance and A/B tuning.

List everything registered in your build, or test any driver against the behavioral conformance suite:

```bash
npm run loopgen -- list
npm run loopgen -- verify-driver mock
```

<!-- id: spec -->
## The spec

A single `.loop.yaml` holds the entire contract — versioned, code-reviewable, and decoupled from whichever agent runs it:

```yaml
version: 1
name: add-retry-to-fetchUser
task:
  type: function
stack:
  language: typescript
  packageManager: npm
workspace:
  dir: ./target          # directory the agent may edit (relative to this file)
  snapshot: none         # none (default) | git — writes checkpoint refs under refs/loopgen/<run>/
  ignore: []             # extra globs excluded from change detection
requirements: |
  Add exponential backoff (max 3 retries) to fetchUser(). Keep the signature.
driver:
  uses: claude-agent-sdk
  options:
    model: claude-opus-4-8
    maxTurns: 30
evaluators:
  - uses: command
    as: tests
    guard: [test, package.json]
    options: { command: npm test }
  - uses: command
    as: typecheck
    options: { command: npx tsc --noEmit }
success:
  type: all-pass         # every check must pass
limits:
  maxIterations: 6
  baseline: strict       # strict (default) | true | false — confirm checks start RED
  specGuard: error       # error (default) | warn | off — editing this spec fails the run
  evaluatorGuard: error  # error (default) | warn | off — editing watched test files fails the run
  maxCostUsd: 5.0        # optional — stop with budget-exceeded past this cumulative cost
  maxTokens: 2000000     # optional — cumulative input + output token ceiling
evaluation:
  concurrency: 1         # sequential by default (safe for shared databases/state)
observability:           # optional — record step-by-step tool logs & telemetry
  observers:
    - uses: jsonl        # or otlp; see Observing runs
      options: { file: trace.jsonl }
```

To add stronger up-front and post-pass assurance to any spec, see:

- **Choose how much control to give** (`profile: explore | supervised | autonomous`) in [Delegation & profiles](./delegation.md).
- **Test your checks first** (`checkValidation.manifest`) in [Testing checks inside a loop](./check-validation-integration.md).
- **Challenge a passing run** (`challenge:`) in [Challenge a passing run](./adversarial-falsification.md) and [save caught bugs as regression tests (`loopgen promote`)](./promote.md).
- **Field-by-field guidance** in [Authoring a loop](./authoring-loops.md) and [Observing runs](./observing-runs.md).

<!-- id: examples -->
## Examples

The [examples directory](../examples/README.md) is a guided tour ordered from the smallest offline loop up to multi-stage patterns:

- **[Calendar demo](../examples/calendar/calendar.loop.yaml) (`examples/calendar/`)** — a challenger catches a race after the tests pass.
- **[Retry walkthrough](../examples/retry/retry.loop.yaml) (`examples/retry/`)** — the workshop backoff example plus ready-to-run variants for Codex, ACP, Antigravity, and Cursor.
- **Building blocks (`examples/building-blocks/`)** — `mock-demo` (offline), one spec per driver, `function` / `api` / `experiment` task types, and a batch manifest.
- **Loop patterns (`examples/patterns/`)** — established agentic patterns expressed as guarded specs: the Ralph Wiggum loop, evaluator-optimizer, and a `discover → implement → verify` harness.
- **Check validation (`examples/check-validation/`)** — strong vs. weak `.checks.yaml` manifests and an integrated offline loop.
- **Self-contained projects (`examples/projects/`)** — end-to-end eval projects that run without pointing at your own repo.

<!-- id: batch -->
## Batch runs (punch lists)

To run many small, independently checkable tasks across one or more repositories, list them in a `.batch.yaml` manifest:

```yaml
# punch-list.batch.yaml
version: 1
concurrency: 2          # up to 2 distinct workspaces in parallel
continueOnError: true   # a failure in one branch does not stop unrelated items
defaults:
  maxIterations: 6      # merged into every item (item-level values win)
items:
  - name: add-retry
    spec: loops/add-retry.loop.yaml
    base: /repos/service-a
  - name: fix-pagination
    spec: loops/fix-pagination.loop.yaml
    base: /repos/service-a
    needs: [add-retry]              # runs only after add-retry succeeds
  - name: dark-mode
    spec: loops/dark-mode.loop.yaml
    base: /repos/web
```

```bash
npm run loopgen -- batch punch-list.batch.yaml --report batch-report.json

# offline demo:
npm run loopgen -- batch examples/building-blocks/punch-list.batch.yaml
```

The scheduler honors `needs` dependencies and the `concurrency` cap while automatically serializing any items that resolve to the same workspace — so parallel runs across separate repos never collide inside one working tree. A failed or skipped dependency cascades to its dependents. Items can also declare `inline:` specs instead of separate files.

<!-- id: extending -->
## Extending it

The engine exposes four typed plug-in registries — **drivers**, **evaluators**, **task types**, and **observers**. Register your own and pass them to `LoopEngine`; adding a plug-in never requires editing the engine or its trust guards. (Custom observers are covered in [Observing runs](./observing-runs.md#writing-a-custom-observer).)

### Write a custom evaluator

```ts
import { type Evaluator } from "loop-generator";

export const coverageEvaluator: Evaluator = {
  type: "coverage",
  async evaluate(ctx) {
    const pct = await measureCoverage(ctx.workdir);
    return {
      passed: pct >= 0.9,
      score: pct,
      feedback: `coverage ${(pct * 100).toFixed(1)}% (need >= 90%)`,
    };
  },
};
```

### Add a new driver and test conformance

Implement `AgentDriver`, then verify it against the exported behavioral conformance suite:

```ts
import { runDriverConformance, formatConformanceReport } from "loop-generator/testing";
import { myDriver } from "./my-driver";

const report = await runDriverConformance({ makeDriver: () => myDriver });
console.log(formatConformanceReport(report)); // pass/fail per behavioral contract
```

The harness drives your backend in temporary workspaces and checks that it reports a name, creates a requested file, applies feedback across iterations, and handles aborts. You can run it from the CLI too:

```bash
npm run loopgen -- verify-driver claude-agent-sdk
```

The in-repo `add-driver` skill ([`.agents/skills/add-driver/`](../.agents/skills/add-driver/)) scaffolds a new backend and iterates on `verify-driver` one scenario at a time.

### Embed the engine as a library

```ts
import { LoopEngine, createDefaultRegistries, parseSpec } from "loop-generator";

const engine = new LoopEngine(createDefaultRegistries());
const report = await engine.run(parseSpec(spec), { baseDir: process.cwd() });
console.log(report.outcome, report.reason);
```

<!-- id: development -->
## Development

Standard inner-loop commands from a checkout:

```bash
npm run typecheck
npm test
npm run build
```

CI quality gates and documentation build:

```bash
npm run coverage         # vitest + v8 (gate: 85% lines/functions/statements, 80% branches)
npm run mutation         # Stryker mutation testing (gate: 70% mutation score)
npm run test:acceptance  # end-to-end tests against the built CLI
npm run docs:build       # regenerate site/docs/*.html from docs/*.md
```

See [CONTRIBUTING.md](../CONTRIBUTING.md) for workshop and preparation-fixture checks.
