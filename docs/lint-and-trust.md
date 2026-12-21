# Why the green is earned

A run ends in a report, not a claim. This page explains how `loop-generator` proves the checks were real, the agent did genuine work, nothing off-limits was touched, and the solution survived scrutiny — plus where each safeguard has honest limits.

> [!TIP]
> **Test the protections live.** In the workshop's [Delegate responsibly](https://shortstackengineer.github.io/loop-generator/course/#/trust-model) lesson, switch profiles, restrict editable paths, and try rewriting an acceptance check mid-run.

<!-- id: profiles -->
## Delegation profiles

Choose how tightly to constrain a run with `profile:` in your `.loop.yaml`:

| Profile | Workspace | What it enforces | Best for |
| --- | --- | --- | --- |
| `explore` *(default)* | Edits in place | Standard guards (`baseline: strict`, `specGuard: error`, `evaluatorGuard: error`), all configurable | Iterating on checks while shaping a task |
| `supervised` | Edits in place | Requires at least one `expectedFailure`; forces preflight, strict baseline, error-level guards, and stall/duration limits (30 min, 3 stagnant turns, 2 driver errors) | Reviewing diffs interactively in your working directory |
| `autonomous` | Isolated project copy + fresh replay | Everything in `supervised`, plus explicit `editable` scope, a [check-validation manifest](./check-validation-integration.md) covering every evaluator, clean evaluator runs, strict budget stops, and fresh-copy patch replay | Unattended runs, CI, and batch queues |

See the [Delegation & profiles guide](./delegation.md) for the full configuration details and promotion checklist.

<!-- id: trust -->
## Layered trust guards

"All checks passed" only means something if the checks actually test the requirement and the agent actually solved it. The engine verifies that claim in layers:

### Real files changed — change detection

Every iteration is diffed non-destructively using a throwaway Git index. The report includes a `git diff --stat`, and a green run that changed no source files is flagged as likely vacuous. Build and runtime artifacts (logs, databases, compile caches, generated assets) are excluded automatically so running the test suite cannot masquerade as agent work; add custom globs under `workspace.ignore`.

When a workspace is not a Git repository (or is git-ignored), the engine falls back to an independent content-hash walk of the working tree so a driver that omits or fabricates `changedFiles` still cannot silence the vacuous-success guard. That fallback carries a persistent warning: no unified diff, and very large trees are capped.

### Checks started red — baseline evaluation

Before the agent's first turn, the engine evaluates your checks on the starting workspace. If they already pass, there is nothing left for the agent to earn. Under the default (`limits.baseline: strict`), the run stops immediately with `baseline-vacuous` after zero agent turns.

Set `baseline: true` to downgrade an already-passing baseline to a warning, or `baseline: false` only when your checks have side effects (such as database migrations) that cannot run twice.

### Checks do not race — sequential evaluation

Evaluators run one at a time by default (`evaluation.concurrency: 1`) so stateful checks sharing a database or server cannot race into spurious failures. Increase `evaluation.concurrency` only for genuinely independent checks.

### Success criteria were not rewritten — spec guard

If a `.loop.yaml` lives inside `workspace.dir`, an agent could edit its own contract to pass. The engine hashes the spec, excludes it from the work diff, and fails the run with `spec-tampered` (`specGuard: error`, default) if it changes. Best practice is still to store specs outside the target repository.

### Tests were not weakened — evaluator guard

For `command` checks, the test files themselves *are* the contract. The engine hashes test paths auto-detected from each command (for example, `bin/rails test test/foo_test.rb`) plus any explicit `evaluators[].guard` paths, excludes them from the work diff, and fails the run with `evaluator-tampered` (`evaluatorGuard: error`, default) if any change.

> [!WARNING]
> **Guard bare test runners explicitly.** A command with no file arguments (like `npm test` or `pytest`) names no specific files on the command line. Add `guard: [test, package.json]` (or your project's actual test and config paths) so the engine watches them, and inspect what is covered with `loopgen verify`.

When both spec and evaluator guards fire on the same turn, `spec-tampered` takes precedence.

### Honest agent outcomes

Drivers report a structured `stopReason` (`completed | max_turns | aborted | error`). Under in-place profiles (`explore` / `supervised`), if checks pass on a turn where the agent errored or ran out of turns, the run still reports `success` with a caveat in `report.warnings` — and a `signal` record when [observing runs](./observing-runs.md). Under `profile: autonomous`, passing checks require confirmed completed agent work (`agent.ok`, `stopReason: completed`, and net file changes); an incomplete turn or empty diff fails closed as `needs-review` instead of `success`. Drivers with session IDs can resume after `max_turns` when `driver.options.resume: true` is set.

<!-- id: beyond-green -->
## Beyond static checks: validation, falsification, and promotion

Static guards catch tampering and vacuous baselines, but a green run can still hide weak checks or subtle edge cases. Three opt-in mechanisms close that gap:

1. **Prove checks before the agent starts (`validate-checks` / `checkValidation.manifest`).** Run your checks against a known-good control and explicit faulty counterexamples before any agent turn is spent. Escaped faults stop the run with `preflight-failed`, and all manifest/fixture inputs are SHA-256 verified across the run. See [Validating checks](./check-validation.md) and [Check validation inside a loop](./check-validation-integration.md).
2. **Try to break the green result (`challenge:`).** After primary checks pass, launch an independent verifier agent on a fresh copy of the candidate to find a deterministic failing counterexample. Prose opinions never fail or approve a candidate — only a reproducible artifact inside `challengeDir` that exits with a declared rejection code (`outcome: falsified`). See [Adversarial falsification](./adversarial-falsification.md).
3. **Graduate caught edge cases into permanent tests (`loopgen promote`).** Turn any falsified counterexample artifact into a guarded regression file and wire it directly into your `.loop.yaml` so the bug can never recur. See [Promoting counterexamples](./promote.md).

<!-- id: lint -->
## Linting before you run

A misconfigured spec can waste minutes and tokens before failing for a reason unrelated to the task. `loopgen lint` catches common traps statically in milliseconds:

```bash
npm run loopgen -- lint my-feature.loop.yaml
npm run loopgen -- lint punch-list.batch.yaml   # lints the manifest and every item spec
npm run loopgen -- lint my.loop.yaml --strict   # exit non-zero on warnings too
npm run loopgen -- lint my.loop.yaml --json     # machine-readable findings
```

Key rules (see [`src/lint/rules.ts`](../src/lint/rules.ts) and [`src/lint/index.ts`](../src/lint/index.ts) for the complete catalog, including advisory/info rules such as `SPEC-WORKDIR-MISSING`, `SPEC-EVAL-CWD-MIXED`, `SPEC-PRIOR-LESSON`, `SPEC-REQ-UNVERIFIED-ARTIFACT`, and `SPEC-BASELINE-RECOMMENDED`):

| Rule | Severity | What it catches |
| --- | --- | --- |
| `SPEC-WORKDIR-NOT-PROJECT` | <span class="pill red">error</span> | Resolved workspace is neither a Git repo nor contains stack markers (catches compounded relative paths like `../..` applied twice). |
| `SPEC-DRIVER-UNKNOWN`<br>`SPEC-CHALLENGE-DRIVER-UNKNOWN`<br>`SPEC-EVAL-UNKNOWN`<br>`SPEC-NO-EVALUATORS` | <span class="pill red">error</span> | Unknown driver or evaluator name, or a spec with no evaluators declared. |
| `SPEC-EVAL-BINARY-MISSING` | <span class="pill red">error</span> | A project-local binary (`./script.sh`, `bin/foo`) does not exist where the check will run. |
| `SPEC-EVAL-FILE-MISSING` | <span class="pill amber">warn</span> | A script or file referenced in an evaluator command does not exist in the workspace. |
| `SPEC-EVAL-DESTRUCTIVE-ENV` | <span class="pill amber">warn</span> | A check mutates a database without a test environment configured. |
| `SPEC-EVAL-SHARED-RESOURCE` | <span class="pill amber">warn</span> | Multiple stateful checks configured with `evaluation.concurrency > 1` may race on shared state. |
| `SPEC-SMOKE-SELF-FULFILLING` | <span class="pill amber">warn</span> | A smoke test seeds its own data without calling a real entrypoint, risking false greens. |
| `BATCH-INVALID` | <span class="pill red">error</span> | Malformed batch manifest or broken item spec reference. |
| `BATCH-MAXITER-OVERRIDE`<br>`BATCH-NEEDS-AS-ORDERING`<br>`BATCH-FAILFAST-CHAIN` | <span class="pill amber">warn</span> | Batch manifest pitfalls: item overrides, unnecessary `needs` chains, and fail-fast cascades. |

Exit codes: `2` on any error, `1` on warnings with `--strict`, `0` otherwise. Error-severity workspace rules also run automatically during preflight on every `loopgen run` (skip only with `--skip-preflight`).

<!-- id: budget -->
## Budget ceilings

Optional `limits.maxCostUsd` and `limits.maxTokens` (input + output combined) enforce post-turn spending thresholds on driver-reported usage:

- When a non-converging iteration pushes cumulative spend past a limit, the engine stops with `budget-exceeded` rather than funding another turn.
- On a **passing** turn that crosses the threshold, in-place profiles (`explore` / `supervised`) report `success` with a warning, whereas `profile: autonomous` fails closed with `budget-exceeded`.
- If a driver reports no usage metrics, in-place runs cannot trip a budget; `profile: autonomous` flags the run as `needs-review` whenever a spend limit is configured but usage is missing.
- Because limits are checked after each turn, a single turn can overshoot; pair them with provider-side billing caps for hard ceilings.

<!-- id: boundary -->
## Execution and security boundary

> [!CAUTION]
> **Isolation is not a security sandbox.** Temporary project copies (`profile: autonomous`, `validate-checks`, and `challenge:`) prevent accidental file mutations to your source checkout, and hash guards detect tampered specs and tests at checkpoints. However, evaluator commands, drivers, and plugins execute with your **host OS permissions** — they can reach the network, environment variables, and files outside the workspace.
>
> - Run only reviewed specs, commands, and plugins.
> - Keep production credentials out of workspaces, specs, and logs.
> - Use an external container or VM sandbox for untrusted repositories or code.

<!-- id: prepare -->
## Preparation boundaries (`loopgen prepare`)

When using the experimental [`loopgen prepare`](./authoring-loops.md#experimental-prepare-a-contract-from-an-issue-loopgen-prepare) workflow, authoring turns execute trusted project code and real drivers may send the supplied source and control directories to a model provider. Run preparation in a disposable environment without production credentials, use a reviewed working implementation as `controlDir`, and remember that fake-clock tests leave real network timing unverified.
