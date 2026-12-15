# debug-loop reference

Lookup tables for triaging a loopgen run: the report shape, common `outcome`
value, the agent stop reasons, and the engine's warning strings (with fixes). The
workflow lives in `SKILL.md`.

Source of truth: `src/core/engine.ts` (outcomes, warnings, report shape),
`src/cli/run.ts` (terminal formatting), `src/drivers/types.ts` (stop reasons),
`src/evaluators/types.ts` (evaluation result). Code wins over this doc.

## Getting the evidence

Two sources, in order of usefulness:

1. **The JSON report** — best. If the run used `--report <file>`, read that file:
   it has every iteration, each evaluator's `feedback`/`error`, the agent
   `stopReason`/`summary`/`error`, `changedFiles`, `diffStat`, and run `warnings`.
   For missing evidence use `loopgen verify <spec> --json` after reviewing commands.
2. **The terminal output** of `loopgen run` — enough to classify. Key lines:
   - `outcome: <outcome> — <reason>` ← the triage spine.
   - `baseline: checks ALREADY PASS ⚠ (likely vacuous) — …` ← vacuity signal.
   - `iter N: PASS|retry — agent <status> (…) — ✓ tests ✗ typecheck=… · <changed>`
   - per-iter `error:` / `summary:` / `⚠ <warning>` lines.
   - the `⚠ warnings:` block at the end (present even on SUCCESS).

## `LoopReport` field map

| Field | Use in triage |
|-------|---------------|
| `outcome` | The category (table below). Start here. |
| `success` | Boolean. Can be `true` *with* warnings — see "false-positive" rows. |
| `reason` | One-line why. For `error`/`preflight-failed` it carries the detail. |
| `baseline` | `{ satisfied, reason, evaluations }` if a baseline ran. `satisfied: true` = vacuous checks. |
| `iterations[]` | Per-turn detail; the **last** one usually explains a `max-iterations` fail. |
| `iterations[].evaluations[]` | `{ name, passed, score?, feedback?, error? }` — which check failed and why. |
| `iterations[].agent` | `{ ok, stopReason, summary?, error?, usage }` — what the agent did. |
| `iterations[].changed` / `.changedFiles` | `false`/empty on a green run ⇒ vacuous. |
| `warnings[]` | Run-level caveats; **read these even when `success: true`**. |
| `error` | Set when the driver/evaluator threw or a typo failed resolution. |
| `preflight` | Merged preflight `{ ok, errors[], warnings[] }`. |

## `outcome` → meaning → likely cause → fix

| `outcome` | Means | Likely cause | Fix |
|-----------|-------|--------------|-----|
| `ready` | Verification passed | Baseline evidence matched | Review gaps and permissions before delegating. |
| `invalid-baseline` | Starting evidence failed | Broken command or missing diagnostic | Inspect baseline.status and per-check output. |
| `blocked` / `needs-review` | Decision needed | Blocker or insufficient evidence | Read reason, preserve the candidate and surface the decision. |
| `stalled` / `oscillating` | No progress | Repeated or alternating states | Compare fingerprints, diffs and feedback. |
| `environment-error` | Driver failures | Environment or provider unavailable | Inspect the first error and verify the configuration. |
| `evaluator-tampered` | Protected input changed | Check or fixture writes | Preserve evidence and compare to a trusted original. |
| `verification-inconclusive` | Independent evidence insufficient | Replay or integrity issue | Inspect replay, scope and original files. |
| `budget-exceeded` | Run reached a limit | Time or reported usage | Report consumption and remaining work. |
| `success` *(no warnings)* | Criteria met, work detected, agent completed | — | Inspect coverage, candidate diff and replay. |
| `success` *(with warnings)* | Criteria met **but** a guard fired — possible false positive | Green-no-diff or green-while-incomplete (see warnings glossary) | Treat as suspect: confirm a check actually tests the requirement; don't trust until resolved. |
| `max-iterations` | Budget exhausted without satisfying criteria | A check never went green | Read the **last** iteration's failing evaluator `feedback`. Then split causes below. |
| `preflight-failed` | A pre-run check failed before any agent work | Bad workdir, missing binary, driver not ready | Read `reason` bullets / `preflight.errors`; map via the preflight table below. |
| `error` | Engine couldn't run | Unknown `driver.uses`/evaluator `uses` (typo), task `validate()` failed, or driver threw | Read `reason`/`error`. Fix the `uses` name (`loopgen list`), or the validation message. |
| `baseline-vacuous` | Checks already passed before the agent (strict baseline) | Prior work or weak coverage | Check existing behavior and try a faulty fixture. See `author-loop` for the "RED for the right reason" contract. |
| `spec-tampered` | Agent edited the spec mid-run (`specGuard: error`) | Spec lives inside `workspace.dir` | Move the spec outside the target repo; re-verify the on-disk spec. |
| `aborted` | Run cancelled | Ctrl-C or external abort | Check cancellation. Worker timeouts allow evaluation of partial changes. |
| `falsified` | Probe rejected | Configured exit code | Review the failing assertion and captured files. |
| `verification-inconclusive` | Verification failed | Replay, timeout, scope or command error | Inspect reason and round feedback before retry. |

### Splitting a `max-iterations` failure (read the last iteration)

| What the last iteration shows | Diagnosis | Fix |
|-------------------------------|-----------|-----|
| Same check `✗` every iteration, agent `completed` | The implementation, check or requirement may be wrong | Run the check's command by hand (below). Fix the command, inspect the assertion, or sharpen `requirements`. |
| `agent max_turns` each iteration | Agent ran out of turns before finishing | Check progress and propose a smaller task or a bounded continuation. |
| `agent ✗ error` / `agent.error` set | Driver/backend failure (not the code) | Read `agent.error`: missing credentials, network, CLI not installed. Fix the environment, not the spec. |
| Check `error` field set (evaluator threw) | The evaluator command itself is broken | Fix the command/cwd; confirm the binary exists. |
| A check fails every iteration with non-zero exit (e.g. *command not found*, exit 127) | Wrong command — a bare binary not on PATH, or wrong `cwd`. Lint/preflight only catch *project-local* binary paths, not bare commands, so this slips through to runtime | Run the command by hand (step 5); fix `options.command`/`options.cwd` or install the tool. |
| Agent changes files but the *wrong* check fails | A regression in another check | The agent is weakening one thing to fix another; tighten `requirements` ("don't break X"). |

## `agent.stopReason` (per iteration)

| stopReason | Meaning |
|------------|---------|
| `completed` | Agent decided it was done. Verify the implementation against actual failures. |
| `max_turns` | Hit its turn budget — incomplete work, not a crash. Check progress before any budget change. |
| `error` | Real backend failure. `ok: false`, see `agent.error`. |
| `aborted` | Cancelled or timed out. |
| `unknown` | Backend didn't report. Record completion as unconfirmed. |

## Warning glossary (engine `warnings[]`) — appear even on SUCCESS

| Warning text (substring to match) | Meaning | Fix |
|------------------------------------|---------|-----|
| `success criteria already pass BEFORE any agent work` | Baseline was green ⇒ checks don't verify the requirement | Make the check RED until the requirement is met (or it's a `baseline-vacuous` fail under strict). |
| `criteria satisfied but the agent changed no files` | Green with zero diff ⇒ checks may be vacuous (just running the suite counts as nothing) | Confirm a check exercises the new behavior; add `workspace.ignore` if generated artifacts masked the diff. |
| `criteria satisfied, but the agent did not complete (max_turns/error)` | Green rests on the checks alone; the agent didn't finish | Verify the checks are sufficient; consider raising `maxTurns`. |
| `the agent modified the loop spec file … during the run` | Spec tampering (warn mode) | Move the spec out of the workspace; under `specGuard: error` this becomes a `spec-tampered` failure. |
| `workspace.snapshot is "git" but … is not a git repo` | Change detection disabled | Init git in the workspace or drop `snapshot: git`; no-op detection falls back to driver-reported files. |

## Preflight failure → fix (mirrors the lint rules)

| Bullet in `reason` / `preflight.errors` | Fix |
|------------------------------------------|-----|
| workspace not a git repo / no stack markers (`SPEC-WORKDIR-NOT-PROJECT`) | Fix `workspace.dir`; watch for compounded relative paths (`../..` twice → `$HOME`). |
| project-local binary missing (`SPEC-EVAL-BINARY-MISSING`) | A command whose leading binary is a **local path** (`./script.sh`, `bin/foo`) doesn't exist. Fix the path/cwd. **Note:** bare PATH commands (`npm`, `pytest`, a typo'd tool) are *not* preflight-checked — a wrong bare command instead fails its check every iteration and surfaces as `max-iterations` (see below). |
| referenced script/file missing (`SPEC-EVAL-FILE-MISSING`) | Create the file or fix the path. |
| driver preflight (SDK not installed / API key missing) | Install the optional dep; set `ANTHROPIC_API_KEY` / `XAI_API_KEY` (or use the driver's login). |

## Reproduce without spending agent budget

```bash
# 1. Static config issues the run may have only warned on:
loopgen lint <spec> --strict

# 2. Run a failing check by hand, in the resolved workspace, to see the real error:
cd <workspace.dir> && <the evaluator's command>     # inspect exit code + output

# 3. Verify readiness without agent turns
loopgen verify <spec> --json
```

## Challenge and promotion

After primary checks and any autonomous replay, `challenge.driver` writes
under `challengeDir` (default `.loopgen/challenges`). Use a trusted
`challenge.command`, `rejectExitCodes: [10]` for assertions and a bounded
`timeoutMs` for the command. Copies retain host permissions. The optional
`nodeModules: symlink` shares writable packages. With `onFalsified: retry`
prior probes must pass on fresh copies before another verifier round.

Inspect `report.challenge.rounds` even on eventual success. For an app/
workspace preview `loopgen promote run.json --round 0 --to app/test --spec task.loop.yaml --dry-run`.
Check imports after relocation. Promotion changes the spec and files only
when applied. Add matching check IDs, commands and timeouts to checks.yaml,
associate claims, mirror the probe in all fixtures, add a faulty fixture
and rerun verify. An unmapped evaluator blocks autonomous preflight.
