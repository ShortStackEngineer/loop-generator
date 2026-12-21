# Delegation, profiles, and review

This guide covers the complete lifecycle of delegating a task safely: designing checks that catch real mistakes, verifying readiness before spending tokens, picking the right delegation profile (`explore`, `supervised`, or `autonomous`), bounding retries and spend, and reviewing the diff before merging.

<!-- id: design-the-check -->
## Design the check

Start with a specific, observable behavior. In the [retry example](../examples/retry/retry.loop.yaml), the starting client already retries three times — so a naive test that only counts calls would accept the broken code. The acceptance check records the actual wait schedule (100, 200, and 400 ms) and also confirms that permanent errors propagate immediately without retrying.

To scaffold a supervised contract and fixture layout in your own repository:

```bash
npm run loopgen -- init path/to/project
```

`loopgen init` creates a new `loop-contract/` directory (refusing to overwrite an existing one) containing:

- A failing check stub (throws until you replace it with your real assertion).
- `good/` and `bad/` fixture directories for a known-good reference and a plausible mistake.
- A starter `.loop.yaml` and check-validation manifest.

Two practices make check evidence much sharper:

- **Use identical check logic** across the target project and both fixtures. The manifest binds the command, alias, and timeout, but it cannot prove separate copied scripts stay equivalent.
- **Reserve a distinct rejection exit code** (such as `10`) for assertion failures, and set `expectedFailure` to a literal substring near the end of that failure output. Leave `expectedFailure` unset on regression checks that must already pass.

<!-- id: verify-before-delegating -->
## Verify before delegating

Before spending a single agent turn, run `verify`:

```bash
npm run loopgen -- verify examples/retry/retry.loop.yaml
npm run loopgen -- verify examples/retry/retry.loop.yaml --json
```

`verify` runs static linting (add `--strict` to fail on warnings), any configured check-validation fixtures, driver preflight, and the starting baseline — with **zero agent invocations**.

| Verdict | Meaning | Next action |
| --- | --- | --- |
| **Ready** | Success rule is unmet, checks ran cleanly, and declared `expectedFailure` diagnostics matched | Inspect the actual failure lines and guarded paths, then run. |
| **Already satisfied** | Success rule passes right now | Check for prior work or weak assertions before relaxing `baseline`. |
| **Broken** | A check failed to launch, timed out, or returned a shell execution error | Fix the command or environment first. |
| **Inconclusive** | Expected failure text or metric score was missing | Tighten the check or narrow the claim. |

Always inspect the listed protected paths. Automatic detection watches test-like paths named directly in commands (up to a 5,000-file directory scan); for bare test runners like `npm test`, declare explicit `guard:` entries covering tests, scripts, and config.

<!-- id: choose-a-profile -->
## Choose a profile

Set `profile:` in your `.loop.yaml` to match how closely you plan to supervise the run:

### `profile: explore` *(default)*

Edits your workspace in place with standard configurable defaults. A strict baseline rejects an already-passing success rule, while a broken or inconclusive baseline stops even in warning mode. Use `explore` while iterating on checks and shaping a task.

### `profile: supervised`

Edits in place with tighter guardrails for human-reviewed runs:

- Requires at least one `expectedFailure` diagnostic.
- Forces preflight, `baseline: strict`, `specGuard: error`, and `evaluatorGuard: error`.
- Sets default safety caps: 30 minutes (`maxDurationMs`), 3 stagnant turns (`maxStagnantIterations`), and 2 consecutive driver errors (`maxDriverErrors`). You can still tune the numeric limits.

### `profile: autonomous`

Built for unattended execution, CI, and batch queues. Adds strict isolation, edit scope, and clean-copy re-check requirements on top of `supervised`:

- **Tested checks** — requires a [check-validation manifest](./check-validation-integration.md) covering every check, `all-pass` success criteria, and `command` checks with explicit timeouts and protected inputs.
- **Explicit edit scope** — declare `editable` as literal workspace-relative files or directories (e.g., `[src, README.md]`, no globs). Any edit outside `editable` fails the audit.
- **Clean copy & re-check** — runs inside a temporary copy (omitting `.git`, `.loopgen`, and `node_modules`; symlinks, special files, and oversized trees are rejected; dependencies are not installed automatically). Checks must leave the workspace clean. Once the agent completes and passes, the engine applies the net patch to a *second* clean copy of the original checkout and re-runs every check. Any change to the original checkout invalidates the re-check.
- **Candidate preservation** — the winning candidate remains in the temporary directory printed in the report (re-check and verification copies are removed). Save the patch before the OS cleans up temporary directories.

> [!CAUTION]
> **A project copy is not a sandbox.** Drivers and check commands still run with your OS permissions and network access. Timeouts depend on driver cooperation, and a turn can overshoot a spending limit. See [Execution and security boundary](./lint-and-trust.md#execution-and-security-boundary).

<!-- id: control-retries-and-spending -->
## Control retries and spending

| Field under `limits` | Behavior |
| --- | --- |
| `maxIterations` | Maximum agent invocations (default `5`). |
| `iterationTimeoutMs` | Cancellation signal for one agent driver turn only; the engine still evaluates partial edits after a driver timeout and can continue or succeed. |
| `maxDurationMs` | Whole-run duration limit across baseline, turns, checks, and clean-copy re-runs (stops with `budget-exceeded`). |
| `maxStagnantIterations` | Stops runs that get stuck (repeated failures with no edits) or go in circles (an A-B-A-B workspace cycle, `oscillating`). |
| `maxRepeatedFailures` | Optional stricter stop for identical failures even when edits occur. |
| `maxDriverErrors` | Stops with `environment-error` after consecutive driver failures. |
| `maxFeedbackChars` | Per-turn feedback budget (default `16,000`; requirements are separate). |
| `maxTokens`, `maxCostUsd` | Post-turn spending thresholds on reported usage. |

Timeouts rely on cooperative drivers, and a single turn can overshoot a spend cap before the post-turn check runs. Crossing a budget on a passing turn logs a warning in `explore`/`supervised` and stops with `budget-exceeded` in `autonomous` (missing usage under a budget triggers `needs-review` in `autonomous`). Pair these limits with provider-level billing caps.

<!-- id: review-recover-and-promote -->
## Review, recover, and promote

```bash
npm run loopgen -- run examples/retry/retry.loop.yaml --report retry.loop.report.json
npm run loopgen -- review retry.loop.report.json
```

Nothing promotes a candidate automatically. Compare the candidate to your starting checkout, review every changed file and any open fixture gaps, apply only the intended edits to your branch, and run your project's normal CI before merging.

Quick outcome triage (see the [full 18-outcome reference](./debugging-loops.md#2-classify-by-outcome) in Debugging):

| Outcome | Next action |
| --- | --- |
| `blocked` | Resolve the decision in the agent's blocker report. |
| `stalled`, `oscillating` | Stuck or going in circles — inspect last failures and repeated states; tighten requirements or split the task. |
| `environment-error` | Repair driver CLI availability or credentials. |
| `invalid-baseline`, `baseline-vacuous` | Checks didn't start red as expected — recheck the starting workspace, commands, and `expectedFailure`. |
| `needs-review`, `verification-inconclusive` | Inspect scope, usage, check writes, and clean-copy re-check evidence; keep candidate separate. |
| `spec-tampered`, `evaluator-tampered` | Restore protected spec or test files before starting a new run. |
| `falsified` | A challenger agent found a failing case — inspect it and save it as a regression test with [`loopgen promote`](./promote.md). |
| `budget-exceeded`, `max-iterations`, `aborted` | Review partial edits before starting a new bounded run. |

Save `--report` for full check records, handoff, and clean-copy re-check evidence, and `--trace` for the step-by-step tool log. Remember that logs can capture sensitive command output. Each new run starts from a fresh baseline and budget.

<!-- id: prepare-a-retry-contract -->
## Prepare a retry contract (`loopgen prepare`)

For the supported Node retry workflow, `loopgen prepare` automates drafting and challenging a contract from an issue file before you review and run it. See [Experimental: Prepare a contract from an issue](./authoring-loops.md#experimental-prepare-a-contract-from-an-issue-loopgen-prepare) for the full configuration and walkthrough.

After reviewing `prepared/readiness.json`, `prepared/claims.json`, edit scope, and open gaps (confirming all three synthetic faults are caught and only the delay check fails on the original code), run the mock fix explicitly:

```bash
npm run loopgen -- run prepared/task.loop.yaml --report prepared/run.json
npm run loopgen -- review prepared/run.json
```

<!-- id: compare-engine-versions -->
## Compare engine versions (benchmark harness)

To benchmark this branch against a trusted earlier Git revision on synthetic retry tasks:

```bash
mkdir -p .loopgen/control
git archive a0668458 src package.json | tar -x -C .loopgen/control
node --import tsx scripts/benchmark.mjs .loopgen/control/src/index.ts
```

Append `--local MODEL_ID` to test against LM Studio on `127.0.0.1:1234`. The harness compares one direct invocation, the exported control engine, and this branch across six synthetic JSON-edit cases — scoring delay schedules, permanent-error behavior, and escalation on missing dependencies, contradictions, or ambiguity. Each arm runs once per case (repeat trials before drawing conclusions about speed or model reliability), and missing price metadata is reported as unknown.
