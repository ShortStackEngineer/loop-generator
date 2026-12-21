# Debugging a run

When a loop run stalls, fails, gets falsified, or returns a green with warnings, the root cause is usually in the **spec, checks, or workspace** — not the agent. The engine names every failure precisely in `report.outcome` and attaches honest warnings even to passing runs. This guide turns that vocabulary into a diagnosis and fix **without re-spending agent budget** wherever possible.

> [!TIP]
> **Practice the stop conditions.** In the workshop's [Know when to stop](https://shortstackengineer.github.io/loop-generator/course/#/engine-mechanics) lesson, compare an idle agent, oscillating patches, and a missing human decision. (The in-repo `debug-loop` skill runs this workflow for you.)

<!-- id: mindset -->
## The mindset

- **A warning on a green run is a finding.** A run only truly passes when checks exercise the requirement, real work happened, and no guards fired.
- **Reproduce cheaply first.** Wrong commands, missing binaries, bad working directories, and vacuous checks can all be confirmed in seconds with `loopgen lint`, `loopgen verify`, or running the check command by hand — zero agent turns.
- **Never re-run blindly.** Earn every budget-spending re-run with static and manual evidence first.

<!-- id: evidence -->
## 1. Gather the evidence

Collect the deepest layer of evidence you have before guessing:

1. **Start with `loopgen review` (if you saved `--report`).** Run `npm run loopgen -- review run.json` for a compact summary of the outcome, changed files, replay checks, blockers, and warnings — then inspect the raw JSON for per-iteration evaluator feedback, `stopReason`, and diff stats.
2. **Best for agent behavior: the trace (`--trace trace.jsonl`).** Traces record every model message, tool call, tool result, and trust-guard `signal` per iteration — the only evidence that shows what the agent *did*, not just what it left behind. See [Observing runs](./observing-runs.md).
3. **Otherwise: terminal output.** Focus on `workspace:`, `outcome:`, `baseline:`, each `iter N:` line, and the trailing warnings block (which prints even on `success`).

If there is no report and the failure happened before any agent turn (`preflight-failed`, `invalid-baseline`, `baseline-vacuous`, or `error`), run `npm run loopgen -- verify <spec> --json` rather than re-running `loopgen run`. `verify` never invokes an agent — even if the earlier failure has cleared — so it cannot spend model tokens.

<!-- id: classify -->
## 2. Classify by outcome

`LoopReport.outcome` defines 18 distinct states. Start from the group your run landed in:

### Success & readiness

| Outcome | What it means | Next step |
| --- | --- | --- |
| `success` *(no warnings)* | Criteria passed, work detected, agent completed, replay/challenge clean | Trustworthy green — review the diff and merge. |
| `success` *(with warnings)* | Criteria passed, **but** a caveat or warning fired (for example, non-Git content-hash fallback in any profile, or an incomplete agent turn under `explore` / `supervised`) | Review warnings to confirm they are expected → [Step 4 (suspicious success)](#4-investigate-a-suspicious-success-or-needs-review). |
| `ready` | Returned by `loopgen verify` when baseline starts RED as expected | Ready to run `loopgen run`. |

### Integrity, verification & post-green checks

| Outcome | What it means | Next step |
| --- | --- | --- |
| `baseline-vacuous` | Checks already passed before any agent work (`baseline: strict`) — nothing left to earn | Checks do not test the requirement — repair them so they start RED ([Authoring](./authoring-loops.md)). |
| `invalid-baseline` | Starting checks failed to execute, timed out, or missed `expectedFailure` | Run `loopgen verify` and fix the command, environment, or expected diagnostic. |
| `spec-tampered` | The agent edited its own `.loop.yaml` mid-run (`specGuard: error`) | Move the spec outside `workspace.dir` and restore the on-disk contract. |
| `evaluator-tampered` | The agent edited watched test files or check fixtures (`evaluatorGuard: error`) | Restore the tests/fixtures and keep `evaluatorGuard: error`. |
| `falsified` | A challenger agent (`challenge:`) found a reproducible failing test case after checks passed | Inspect `report.challenge` / `.loopgen/challenge.json`; save it as a regression test with [`loopgen promote`](./promote.md) or enable `onFalsified: retry`. |
| `verification-inconclusive` | Clean-copy re-check, check testing, or challenger crashed, timed out, or violated scope | Treat as incomplete evidence — fix the harness/environment before accepting edits. |
| `needs-review` | Autonomous run completed with an audit gap (out-of-scope edits, incomplete agent turn, missing usage under a budget, or no net changes) | Inspect the candidate copy and report carefully; keep candidate changes separate. |

### Convergence, blockers & budget

| Outcome | What it means | Next step |
| --- | --- | --- |
| `max-iterations` | Hit `limits.maxIterations` without satisfying criteria | A check never went green → [Step 3](#3-drill-into-max-iterations-stalled-and-oscillating). |
| `stalled` | Got stuck (`maxStagnantIterations` repeated failures with no edits, or `maxRepeatedFailures`) | Inspect the blocked failure; sharpen requirements or fix the environment before retrying. |
| `oscillating` | Went in circles (detected an A-B-A-B repeating workspace cycle) | The agent is trading one check against another — tighten requirements or split the task. |
| `blocked` | The agent escalated a missing decision, contradiction, or external blocker | Read the blocker report, resolve the decision in `requirements`, and start a new run. |
| `budget-exceeded` | Cumulative spend (`maxCostUsd` / `maxTokens`) or wall-clock duration (`maxDurationMs`) limit reached | Diagnose the last iteration like `max-iterations` before raising the spend or duration cap. |
| `aborted` | Cancelled via Ctrl-C or an external `AbortSignal` (`iterationTimeoutMs` times out only the driver turn and still evaluates partial edits; `maxDurationMs` reports `budget-exceeded`) | Expected on manual interrupt. |

### Setup & environment

| Outcome | What it means | Next step |
| --- | --- | --- |
| `preflight-failed` | Static workspace, driver preflight, or `checkValidation` gate failed before any agent turn | See [Preflight failures](#preflight-failures). |
| `environment-error` | Consecutive driver failures hit `limits.maxDriverErrors` | Repair CLI installation, credentials, or provider connectivity. |
| `error` | Engine could not start (unknown driver/evaluator name or invalid task config) | Check `loopgen list` for registered names and read `report.reason`. |

<!-- id: max-iterations -->
## 3. Drill into `max-iterations`, `stalled`, and `oscillating`

Open the **last** iteration in the report and inspect four things:

1. **Which evaluator never passed**, and its `feedback` / `error`. That check is what blocked convergence.
2. **The agent's `stopReason`:**
   - `completed` — the agent believed it was done, yet a check still fails. The *check or the requirement* is misaligned, not the budget. Run the check by hand ([Step 5](#5-reproduce-the-root-cause-zero-agent-budget)).
   - `max_turns` — the agent ran out of turns mid-work. Raise `driver.options.maxTurns`, and set `driver.options.resume: true` where supported.
   - `error` (with `agent.error`) — backend, CLI, or credential failure, not a code bug. Fix the environment.
3. **File changes (`changed` / `changedFiles`).** Edits that fix one check while breaking another indicate under-specified constraints — add explicit *"do not break X"* requirements or split the slice.
4. **Trajectory (if you captured `--trace`).** Repeated failing tool calls point to an environment problem; edits to the right file while the wrong check fails point to a requirements gap; long tool-free text blocks mean the agent is guessing at a decision the prompt should have stated.

> [!WARNING]
> **Exit 127 ("command not found"):** Lint and preflight validate *project-local* binary paths (`./script.sh`, `bin/foo`), not bare PATH commands like `npm` or a typo'd tool name. If a check exits `127` every iteration, confirm the command and working directory by hand in Step 5.

<!-- id: suspicious -->
## 4. Investigate a suspicious success or `needs-review`

If `success: true` with non-empty `warnings[]`, do not merge yet. The most common findings:

- **"changed no files"** — the checks went green on an untouched workspace. Run the check on a clean checkout; if it passes without edits, the check is vacuous. If build artifacts masked a real diff, add their globs to `workspace.ignore`.
- **"the agent did not complete"** — the checks passed even though the agent hit `max_turns` or errored. Verify the checks actually cover the requirement before accepting the diff.
- **Unmapped evaluators / missing usage / non-git workspace** — the report explicitly names what could not be verified (`checkValidationUnmappedEvaluators`, missing token/cost data, or content-hash fallback without a unified diff). Review those gaps manually.

<!-- id: reproduce -->
## 5. Reproduce the root cause (zero agent budget)

Confirm the diagnosis deterministically before touching the agent budget:

```bash
# 1. Surface any warnings the run only logged:
npm run loopgen -- lint <spec> --strict

# 2. Re-run the full zero-agent readiness gate:
npm run loopgen -- verify <spec>

# 3. Run the failing evaluator command directly in the resolved workspace:
cd <resolved workspace> && <evaluator command>
```

<!-- id: fix -->
## 6. Map the root cause to a fix, then re-verify

| Root cause | Fix |
| --- | --- |
| Wrong or placeholder test command | Replace `options.command` with the repo's real command. |
| Missing binary or wrong `cwd` | Install the tool or fix `options.command` / `options.cwd`. |
| Wrong workspace (`SPEC-WORKDIR-NOT-PROJECT`) | Fix `workspace.dir` (watch for compounded relative paths like `../..` applied twice). |
| Check passes before any work (vacuous) | Rewrite the check so it starts RED ([Authoring](./authoring-loops.md)). |
| Agent out of turns | Raise `driver.options.maxTurns`; enable `resume: true` if supported. |
| Credential or backend failure | Fix provider auth/CLI ([Drivers](./drivers.md)) — not a spec bug. |
| Spec or test tampering | Move the spec outside `workspace.dir`, restore tests, keep guards at `error`. |
| Adversarial counterexample (`falsified`) | Promote the counterexample with [`loopgen promote`](./promote.md) or set `onFalsified: retry`. |
| Diff masked by build artifacts | Add the artifact globs to `workspace.ignore`. |

Re-verify in the same cheap order — **re-lint → `loopgen verify` → manual check** — and only then launch a fresh bounded run:

```bash
npm run loopgen -- run <spec> --strict-baseline --report run.json
```

<!-- id: preflight -->
## Preflight failures

Preflight runs error-severity workspace checks, driver readiness, and any configured `checkValidation.manifest` before invoking the agent:

| Preflight error | Fix |
| --- | --- |
| Workspace not a Git repo / no stack markers (`SPEC-WORKDIR-NOT-PROJECT`) | Fix `workspace.dir`; check compounded relative paths in batch manifests. |
| Local binary missing (`SPEC-EVAL-BINARY-MISSING`) | Fix the relative path or `cwd` (bare PATH commands are checked at runtime). |
| Referenced script/file missing (`SPEC-EVAL-FILE-MISSING`) | Create the missing file or correct the path. |
| Driver preflight failure | Install the optional CLI/SDK or set credentials ([Drivers](./drivers.md)). |
| Check validation `gaps` or `error` | Inspect which faulty counterexample escaped or which control check errored ([Validating checks](./check-validation.md)). |

<!-- id: prepare -->
## Preparation failures (`loopgen prepare`)

When [`loopgen prepare`](./authoring-loops.md#experimental-prepare-a-contract-from-an-issue-loopgen-prepare) returns `needs-review` (exit `1`) or `error` (exit `2`), read the JSON output and `readiness.json` first:

- **Missing control implementation** — supply a reviewed known-good `controlDir` before trusting drafted checks.
- **Escaped fault (such as `unwanted-wait`)** — open the mapped case in `cases.json` and tighten the assertion (for example, assert zero waits on permanent errors).
- **Broken runner (exit `127`, timeout, or crash)** — inspect preflight, paths, and actual exit codes; a crash or missing binary never counts as catching a fault.

Reproduce into a fresh `--out` directory with the same approved settings, and never treat a failed preparation as approval to start implementation.

<!-- id: guardrails -->
## Guardrails

- **Diagnose from evidence, not guesses.** If you have not read the failing evaluator output, you have not found the cause yet.
- **Separate environment failures from spec bugs.** `agent.ok === false` / `environment-error` is a backend issue — do not twist the spec to work around it.
- **Treat warnings on green runs as findings.** Surface them clearly instead of reporting a clean pass.
- **Keep reference docs close.** Full `LoopReport` field maps and warning glossaries live in [`.agents/skills/debug-loop/reference.md`](../.agents/skills/debug-loop/reference.md); code truth is [`src/core/engine.ts`](../src/core/engine.ts) and [`src/drivers/types.ts`](../src/drivers/types.ts).
