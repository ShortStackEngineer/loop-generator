# loop-generator

**Delegate a coding task. Check the result before you accept it.**

Describe the behavior you need, give the agent a workspace, and choose checks
that distinguish a real fix from a plausible mistake. loop-generator runs those
checks before work begins, gives the agent feedback after each turn, and
records the evidence behind its decision.

## Choose how to learn

| [Read the guide](./docs/delegation.md) | [Take the interactive workshop](https://shortstackengineer.github.io/loop-generator/course/) |
| --- | --- |
| Follow the CLI examples, compare profiles and look up individual settings. | Build a retry loop by hand or review skill proposals in eight browser exercises. Catch faulty patches and download your working project. Allow about 35 minutes. No installation or API key required. |

## Try an unattended run offline

A client retries a transient error three times but waits the same amount each
time. The [retry example](./examples/retry/retry.loop.yaml) requires delays of
100, 200 and 400 ms. It also checks that permanent errors still propagate
immediately. From a checkout with Node 20 or newer, run

```bash
npm install
npm run loopgen -- verify examples/retry/retry.loop.yaml
npm run loopgen -- run examples/retry/retry.loop.yaml --report retry.loop.report.json
npm run loopgen -- review retry.loop.report.json
```

**What to look for** — verification accepts a known-good fixture, rejects a
constant-delay implementation and finds the expected failure in the starting
code. A scripted mock makes the edit in a temporary project copy. The engine
replays the patch against the original checks in another copy. Review the
candidate path in the report. The source stays untouched, so you can rerun
this example.

The result covers the supplied cases. The example uses a fake clock and
leaves real network behavior untested.

## Write a loop for your own project

### Describe it to Codex or Grok

Open this checkout in either assistant. In another project, copy the six
folders from [`.agents/skills/`](./.agents/skills) into `.agents/skills/`
for Codex or `.grok/skills/` for Grok. Preserve any existing skills. Start
a new session with the matching loopgen CLI available.

Try this in Codex. In Grok, replace `$create-loop` with `Use the create-loop skill.`

> $create-loop Retry transient failures up to three times. Double the wait
> from a configurable starting delay. Fail immediately on permanent errors.
> Show me a plausible broken patch the checks reject. Verify the loop and
> stop for review.

`create-loop` plans the work, writes checks and a spec, and reports what
verification established. Review the failures, allowed edits and limits.
Verification runs host commands with zero agent turns. Running the loop
is a separate decision. Grok is also a supported execution driver. Codex
can author loops for any registered driver.

[Practice with **Delegate with skills**](https://shortstackengineer.github.io/loop-generator/course/)
offline or follow the manual steps below.

### Build it yourself

1. Run `loopgen init path/to/project` to draft a supervised loop. Fill in
   the acceptance check, good and bad fixtures, and expected diagnostic.
   Choose a real driver or script the mock.
2. Run `loopgen verify path/to/project/loop-contract/task.loop.yaml`.
   Confirm that the acceptance check fails for the intended reason and
   regression checks pass. Review the protected files and effective limits.
3. Run `loopgen run path/to/project/loop-contract/task.loop.yaml --report run.loop.report.json`.
   Supervised runs edit the workspace directly. Start from a clean checkout.
4. Run `loopgen review run.loop.report.json` to inspect the outcome, changes,
   limitations and remaining failures.

After `npm run build && npm link`, use `loopgen` directly. From this checkout,
`npm run loopgen --` runs the source CLI.

## Choose how much to delegate

| Profile | Use it for | What the engine requires |
|---|---|---|
| `explore` or omitted | Iterating on a check | Configurable baseline and guards, strict by default |
| `supervised` | A task you can review in place | Strict baseline, named failure evidence, integrity guards and progress limits |
| `autonomous` | A self-contained task in a project copy | Supervised controls, explicit edit scope, protected and fixture-validated commands, timeouts and clean replay |

**Trust boundary** — commands and drivers run with your host permissions.
A project copy separates normal edits from your checkout. Use a separate
sandbox for untrusted code. Cost and token thresholds are checked after a
turn and depend on driver reporting. A turn can overshoot.

Read the [delegation guide](./docs/delegation.md) for exact limits, recovery
and promotion, the [authoring guide](https://shortstackengineer.github.io/loop-generator/docs/authoring.html)
for check design, and the [spec reference](https://shortstackengineer.github.io/loop-generator/docs/getting-started.html#spec)
for driver and evaluator options.

## Configure a driver

```bash
# The Claude Agent SDK, Grok Build CLI, GitHub Copilot CLI, and opencode are optional backends.
# For real agent runs, set credentials for the driver you use:
export ANTHROPIC_API_KEY=...   # for claude-agent-sdk (or Claude login / Bedrock / Vertex)
export XAI_API_KEY=...         # for the grok driver (or run `grok` interactive login)
# github-copilot: install the `copilot` CLI and run it once to authenticate
# opencode: install the `opencode` CLI; runs against local models, no key needed
```

### Local models (LM Studio / Ollama)

LM Studio and Ollama are inference servers, not coding agents. Use the
existing `opencode` driver and point `driver.options.model` at a
**tool-calling** local model in `provider/model` form:

```yaml
driver:
  uses: opencode
  options:
    model: lmstudio/qwen/qwen3-coder-next   # prefix required
    dangerouslySkipPermissions: true
```

Confirm ids with `curl http://127.0.0.1:1234/v1/models` and `opencode models`,
then run `examples/building-blocks/opencode-feature.loop.yaml` (after
`loopgen init-target opencode-feature`). A missing prefix or a stopped LM
Studio shows up as a preflight warning. loop-generator will not grow an
in-tree HTTP coding agent — if you need to own the tool loop, that is a
separate project.

## More offline examples

Run the offline demo (no API key needed; it uses the scripted `mock` driver):

```bash
npm run loopgen -- run examples/building-blocks/mock-demo.loop.yaml
```

Then run it again. The second run fails with `baseline-vacuous` after zero
agent iterations: the answer is already in the workspace, so the check is green
before any work and there is nothing for the agent to earn. That's the strict
baseline doing its job — and it's why a green you didn't watch is still worth
something. Reset with `rm -rf examples/building-blocks/.workspace`.

Ask the same question of the checks themselves, offline, with a known-good
fixture and a deliberately wrong one:

```bash
npm run loopgen -- validate-checks examples/check-validation/strong.checks.yaml --report /tmp/strong.json
npm run loopgen -- validate-checks examples/check-validation/weak.checks.yaml --report /tmp/weak.json
```

The strong check rejects the faulty fixture (`validated`). The weak check
accepts everything, so the counterexample escapes (`gaps`). A crash that
exits `1` looks like a rejection under the default `rejectExitCodes: [1]`;
use a distinct code (for example `10`) if you need unexpected exits to
classify as errors. Details: [Validating the checks](./docs/check-validation.md). To require that
evidence before an ordinary `loopgen run`, set `checkValidation.manifest` on
the spec ([inside a loop](./docs/check-validation-integration.md)).

## The contract

The [runnable spec](./examples/retry/retry.loop.yaml) uses this evaluator.

```yaml
evaluators:
  - uses: command
    as: retry
    guard: [check.cjs]
    expectedFailure: expected delays 100,200,400
    options: { command: node check.cjs, timeoutMs: 5000 }
```

The guard watches the named file. A suite command like `npm test` alone
doesn't identify the tests, package scripts or configuration it runs. List
those inputs explicitly. The [fixture manifest](./examples/retry/checks.yaml)
uses exit code 10 for a rejected implementation so a crash exiting 1 is
treated as an error during validation.

## From one loop to a whole app

One loop delivers one checkable outcome. An application is a graph of them, and
the same discipline scales: cut the app into the smallest slices a check can
observe ("a coach can sign in", "a client cannot see coach-only pages"), order
them by what each needs built first, give every slice its own RED checks, and
run the graph as a `.batch.yaml` — the scheduler respects `needs`, caps
concurrency, and never lets two loops edit the same workspace at once.

The [six project skills](./.agents/skills) work in Codex and Grok. Start with
[`create-loop`](#write-a-loop-for-your-own-project) or use a specialist directly.

- **`frame-app`** — decompose an app spec into a dependency-ordered graph of
  RED-able slices and emit the buildable frontier.
- **`frame-checks`** — turn one request into falsifiable acceptance checks:
  new behavior fails for the intended reason and existing regressions pass.
- **`author-loop`** — interview the goal, inspect the repo for the real
  commands, and hand back a spec that lints clean and starts RED.
- **`debug-loop`** — diagnose a failed, stalled, or suspiciously-green run by
  its `outcome` without spending agent budget.
- **`add-driver`** — scaffold a new agent backend and drive it through the
  conformance harness.

It has been run end to end: [`test-runs/leadership-coaching-portal-v2`](./test-runs/leadership-coaching-portal-v2)
builds a ten-slice coaching portal from a plan, per-slice checks, and a batch
manifest — 10/10 trustworthy greens under `baseline: strict` with the
evaluator guard armed, for about $1.77 and nine minutes of agent time. The
run's README also records what the experiment *didn't* show, which is how a
case study should read. The in-repo [`loops/`](./loops) library applies the
same workflow to changes to loop-generator itself.

## When to use it

Use it where success is mechanically checkable and the run is unattended:
a failing test to make green (while keeping the rest green), a measurable
target (p95 under X ms, coverage ≥ 90%), or a concrete check applied across
many call sites. If you can't write a check that's RED before the work and
turns GREEN only when the requirement is met, the task isn't ready for a loop —
"improve the architecture" and other judgment-heavy work will only tell you the
checks were the wrong contract. The guards make bad checks, gamed metrics, and
agent drift *visible*; they don't eliminate them. The full fit guide is in
[when a loop fits](https://shortstackengineer.github.io/loop-generator/docs/authoring.html#fit).

## Going deeper

- **[Why the green is earned](https://shortstackengineer.github.io/loop-generator/docs/trust.html)** —
  how each guard works (change detection, baseline, tamper guards, budget
  ceilings) and where each has honest limits.
- **[Lint before you run](https://shortstackengineer.github.io/loop-generator/docs/trust.html#lint)** —
  `loopgen lint` catches a misconfigured spec in milliseconds, before any agent
  turn: wrong workspace, missing binaries, destructive checks, racy parallelism.
- **[Observing a run](https://shortstackengineer.github.io/loop-generator/docs/observing.html)** —
  the checks tell you *what* failed; the trace tells you *why the agent didn't
  fix it*. `--trace file.jsonl` for JSONL, or declare `jsonl` / `otlp` observers
  in the spec (standard OTLP spans, zero OTel dependency).
- **[Authoring](https://shortstackengineer.github.io/loop-generator/docs/authoring.html)
  and [debugging](https://shortstackengineer.github.io/loop-generator/docs/debugging.html) workflows** —
  interview the goal into something checkable and prove the spec RED before
  spending budget; diagnose a failed or suspiciously-green run by its `outcome`.
- **[Validating the checks](./docs/check-validation.md)** —
  `loopgen validate-checks` runs your checks against a known-good fixture and
  explicit faulty ones (a fresh copy per check, not one shared copy). A weak
  check shows up as an escaped counterexample; a broken harness is an error,
  never a catch — but exit codes alone cannot distinguish an assertion
  failure from a crash when both exit `1`. This does not change how existing
  `.loop.yaml` runs succeed. Opt in on a spec with `checkValidation.manifest`
  to run the same gate before baseline or any agent turn
  ([inside a loop](./docs/check-validation-integration.md)).
- **[Batch runs](https://shortstackengineer.github.io/loop-generator/docs/getting-started.html#batch)** —
  a `.batch.yaml` punch list runs many specs with `needs` ordering, a
  concurrency cap, and same-workspace auto-serialization.
- **[Extending it](https://shortstackengineer.github.io/loop-generator/docs/getting-started.html#extending)** —
  the whole system is four typed plug-in points (drivers, evaluators, task
  types, observers) plus declarative success criteria. Register your own and
  pass them in; the engine — and its guards — never change. New drivers are
  gated by a conformance harness (`loopgen verify-driver`).
- **[The interactive workshop](https://shortstackengineer.github.io/loop-generator/course/)** —
  follow one retry task from an already-passing test to an autonomous
  contract with protected inputs, counterexamples and a runnable ZIP.
  [Run the workshop locally](./course/README.md).

## Examples

The [`examples/`](./examples) directory is a guided tour, ordered from the
offline `mock-demo` (no API key) up to full loop patterns — the Ralph Wiggum
loop, the evaluator-optimizer, and Osmani's discover → implement → verify
harness — plus self-contained projects. The
[examples index](./examples/README.md) is the map.

## Development

```bash
npm run typecheck
npm test
npm run test:acceptance       # build + black-box CLI acceptance checks
npm run build
npm run coverage   # vitest + v8 coverage (gate: 85% lines/functions/statements, 80% branches)
npm run mutation   # Stryker mutation testing (gate: 70% mutation score)
```

## Status

v1 is the full framework: a working engine, the four extension points, the
conformance harness, five drivers (`mock`, `claude-agent-sdk`, `grok`,
`github-copilot`, `opencode`), the `command` + `experiment` evaluators, the
`jsonl` + `otlp` observers, and five task types (`function`, `api`, `webapp`,
`experiment`, `generic`). Task types beyond `function` ship with prompt
scaffolding and recommended evaluators; deepen them as you go.
