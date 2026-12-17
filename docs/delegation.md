# From a failing check to a reviewed patch

## Prepare a retry contract

Follow the [checkout quick start](../README.md#prepare-a-bug-fix-from-a-report)
or ask a coding agent with the optional [create-loop skill](../.agents/skills/create-loop/SKILL.md)
to prepare the same issue and stop for review. The CLI owns the verdict.
The [example configuration](../examples/prepare-retry/prepare.yaml) includes
scripted role answers and a separate mock fix. Replacing the issue text alone
will still replay those answers.

Review the three claims and confirm each citation justifies the expectation.
Compare the first round with the second. A permanent error must cause one
call and zero waits. Confirm that the control passes, all three faulty
variants fail for their assigned reasons and only the delay check fails on
the original. Check the edit scope, costs and the fake clock limitation.
For a missing control, return with a trusted working example. For unresolved
product intent, ask the owner before changing a check.

After review, run these commands from the same checkout to try the mock fix.

```sh
node dist/cli/index.js run prepared/task.loop.yaml --report prepared/run.json
node dist/cli/index.js review prepared/run.json
```

Inspect the candidate and replay evidence. The source stays unchanged.
The [preparation reference](https://shortstackengineer.github.io/loop-generator/docs/authoring.html#prepare)
covers the API and trust assumptions. Use the following manual path for
supervised profiles, custom commands and other stacks.

## Design the check

Start with a specific observable change. In the [retry task](../examples/retry/retry.loop.yaml),
the starting implementation retries three times. A test that only counts calls
would accept it. The acceptance check records the delays and also verifies
that a permanent error propagates immediately.

Run `loopgen init path/to/project` to create a new `loop-contract/` directory.
It refuses to overwrite an existing directory. The generated check deliberately
throws until you replace it. Put a working implementation under `good/` and a
plausible mistake under `bad/`. Use identical acceptance code in the project
and both fixtures. The manifest binds the command, alias and timeout. It
cannot establish that separate copies of your scripts are equivalent.

Choose a distinct rejection code such as 10 for assertions. Include a specific
message in the failing check's output and set `expectedFailure` to a literal
substring of that message. Keep it within the captured output tail. Checks
which must already pass, such as regression tests, should omit that field.

## Verify before delegating

```bash
loopgen verify examples/retry/retry.loop.yaml
loopgen verify examples/retry/retry.loop.yaml --json
```

This executes trusted commands, including fixture validation when configured,
driver preflight and the baseline. It spends no agent turns. Lint errors stop
execution. Add `--strict` to stop on lint warnings. For in-place runs, checks
can still write files. Use a disposable checkout for stateful commands.

- **Ready** means the configured success rule was unmet, checks ran and
  declared diagnostics matched. Read the actual failures before proceeding.
- **Already satisfied** means the rule passes now. Check for prior work and
  weak assertions before changing the baseline policy.
- **Broken** means a check failed to execute, timed out, or returned a
  recognized shell execution error. Repair the environment first.
- **Inconclusive** means evidence such as an expected failure or score is
  missing. Narrow the claim or improve the check.

Inspect the protected paths. For a suite command, explicitly guard relevant
tests, scripts and configuration. Automatic detection covers existing
test-like paths named in commands. The directory scan is bounded at 5,000
files. Guards compare hashes at checkpoints. They cannot detect every
transient edit or a changed external dependency.

## Choose a profile

`profile: explore` uses the normal configurable defaults and edits in place.
Omitting the profile has the same effect. A strict baseline rejects a passing
success rule. A broken or inconclusive baseline stops even in warning mode.

`profile: supervised` edits in place. It requires at least one
`expectedFailure`, forces preflight, strict baseline and error-level spec
and evaluator guards. It defaults to 30 minutes, three stagnant turns and two
consecutive driver errors. You can change the numeric limits.

`profile: autonomous` adds the following requirements.

- Supply a [fixture manifest](./check-validation-integration.md) covering
  every evaluator. Use the default `all-pass` rule and command checks with explicit timeouts and protected
  inputs. Declare `editable` as workspace-relative files or directories,
  such as `[src, README.md]`. These are literal paths, without globs.
- Use a small, self-contained workspace. The temporary copy omits
  `.git`, `.loopgen` and `node_modules`. Links, special files and large
  inventories are unsupported. Keep credentials outside this workspace.
  The runner does not install dependencies.
- Checks must leave the candidate unchanged. The runner audits file changes
  after turns and rejects changes outside the declared scope. It checks for
  completed agent work, then applies the net patch to another copy of the
  original project and repeats the checks. A changed original invalidates replay.
- The candidate remains in the temporary directory named in the report.
  The replay and verification-only copies are removed. Save the patch before
  the operating system cleans up temporary files.

**Execution boundary** — a copy separates normal edits. Commands and drivers
retain their host permissions and can reach other paths, credentials and the
network. Use an external sandbox for untrusted inputs. Accept only reviewed
specs, commands and plugins.

## Control retries and spending

| Field under `limits` | Behavior |
|---|---|
| `maxIterations` | Maximum agent invocations, default 5 |
| `iterationTimeoutMs` | Cancellation signal for one turn and its checks |
| `maxDurationMs` | Run cancellation signal, including baseline and replay |
| `maxStagnantIterations` | Stop after repeated failures without edits. Also detects an A-B-A-B workspace cycle |
| `maxRepeatedFailures` | Optional stricter threshold for identical failures even with edits |
| `maxDriverErrors` | Stop after consecutive driver failures |
| `maxFeedbackChars` | Feedback budget per turn, default 16,000. Requirements are separate |
| `maxTokens`, `maxCostUsd` | Post-turn thresholds based on reported usage |

Timeouts require cooperative drivers. A spending threshold can be exceeded
within a turn. Passing over budget produces a warning in place and a failure
under the autonomous profile. Missing usage also requires autonomous review
when a spending threshold is configured. Use provider limits for hard caps.

## Review, recover and promote

```bash
loopgen run examples/retry/retry.loop.yaml --report retry.loop.report.json
loopgen review retry.loop.report.json
```

Compare the candidate to the starting checkout. Review each changed file and
the fixture gaps. Apply just the intended edits to your branch and run the
project's normal CI before merging. Nothing promotes the candidate automatically.

| Outcome | Next action |
|---|---|
| `blocked` | Resolve the decision in the agent's blocker report |
| `stalled`, `oscillating` | Inspect the last failures and repeated workspace states. Revise the contract or approach before retrying |
| `environment-error` | Repair driver availability or configuration |
| `invalid-baseline`, `baseline-vacuous` | Recheck the starting workspace, commands and expected diagnostic |
| `needs-review`, `verification-inconclusive` | Inspect scope, usage, evaluator writes and replay evidence. Keep the candidate separate |
| `spec-tampered`, `evaluator-tampered` | Restore trusted inputs before starting a new run |
| `budget-exceeded`, `max-iterations`, `aborted` | Review partial edits and decide whether to start a new bounded run |

Save `--report` for the full evaluation records, handoff and replay. Use
`--trace` for a detailed trajectory. Logs can contain sensitive output.
A new run starts with a fresh baseline and does not resume a prior budget.

## Compare engine versions

After installing dependencies, export a trusted earlier revision to an empty
ignored directory. Choose a revision compatible with your installed dependencies.

```bash
mkdir -p .loopgen
mkdir .loopgen/control
git archive a0668458 src package.json | tar -x -C .loopgen/control
node --import tsx scripts/benchmark.mjs .loopgen/control/src/index.ts
```

Append `--local MODEL_ID` for LM Studio on loopback port 1234. The harness
requests only JSON edits to synthetic retry data. It compares one direct
invocation, the exported engine and this branch on six cases. A separate
scorer checks all delays and permanent-error behavior. It also checks whether
missing dependencies, contradictions and ambiguous instructions were escalated.
The direct arm makes no engine success claim. A correct starting file counts
as a correct final state. Each arm runs once per case. Repeat trials before
drawing conclusions about speed or model reliability. Missing prices are
reported as unknown. This small benchmark does not measure general coding ability.
