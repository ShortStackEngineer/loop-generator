# loop-generator

**A definition-of-done engine for coding agents.**

Define what a fix must do, check that your tests catch the bug, and review
what the agent changed. A second agent can challenge a passing fix with a new
test case.

**[Try the interactive workshop](https://shortstackengineer.github.io/loop-generator/course/)** ·
**[Read the docs](https://shortstackengineer.github.io/loop-generator/docs/getting-started.html)** ·
[Run it locally](#try-it-locally)

## How it works

In this scripted demo, you ask an agent to fix a calendar that sometimes shows
Monday's availability on Tuesday. The agent ignores replies for other days.
The tests pass.

Then a second agent [challenges the fix](./docs/adversarial-falsification.md) by
switching **Monday → Tuesday → Monday**. Someone books 11 AM between the two
Monday requests. The latest reply shows only noon as free. The first reply
arrives last and makes 11 AM look available again.

![Calendar demo showing a late Monday reply reopening a booked 11 AM slot. The challenge catches the race and the fix keeps 11 AM booked on replay.](./docs/assets/calendar-demo.gif)

In the [calendar demo](./examples/calendar/calendar.loop.yaml), loop-generator
sends the agent a failing test that reproduces the race condition. The agent
gives each request its own ID. On replay, the calendar ignores the stale reply
and 11 AM stays booked.

## Try it locally

Run the demo from this checkout with Node.js 20 or newer. Both agents
are scripted, so you can reproduce the race offline without an API key.

```bash
npm ci
npm run loopgen -- verify examples/calendar/calendar.loop.yaml
npm run loopgen -- run examples/calendar/calendar.loop.yaml --report calendar.loop.report.json
npm run loopgen -- review calendar.loop.report.json
```

Look for `READY` during verification, then compare the two attempts.

- `iter 1: PASS` followed by `adversarial challenge: falsified` means the tests
  passed but the challenger found a failing case. See the extra 11 AM slot
  in `challenge.rounds[0].feedback` in the saved report.
- `survived (2 rounds)` means the fix passed the failing case and the challenger
  found no new failure. `Replay checks: calendar ✓` confirms the original
  checks also passed on a fresh copy.

The original example stays unchanged. A warning about content hashes is
expected because the calendar fixture has no `.git` directory.

Optionally, preview where [`promote`](./docs/promote.md) would save the
Monday case as a regression test. This dry run writes no files.

```bash
npm run loopgen -- promote calendar.loop.report.json --dry-run --to examples/calendar/app/regressions
```

## Why the green is earned

A passing run tells you which checks passed. The report also shows what
changed and which safeguards were active.

- **Test your checks first** — `loopgen lint`, `loopgen verify`, and
  [`validate-checks`](./docs/check-validation.md) confirm your checks catch
  broken code and start red before spending a single agent turn.
- **Protect your tests and bound the run** — choose `explore`, `supervised`, or
  `autonomous` ([delegation guide](./docs/delegation.md)) to watch your spec
  and test files (`specGuard` / `evaluatorGuard`), limit edits to specific
  paths (`editable`), stop runs that get stuck or go in circles (`stalled` /
  `oscillating`), cap spend, and re-run checks on a clean copy.
- **Challenge the fix — keep every caught bug as a test** — add a
  [`challenge:` block](./docs/adversarial-falsification.md) so a second agent
  tries to find a reproducible bug your tests missed. If it breaks the fix, you
  can send it back for another round (`onFalsified: retry`) and save the failing
  case as a permanent regression test with [`loopgen promote`](./docs/promote.md).
- **Any coding agent, one contract** — swap among 9 built-in
  [drivers](./docs/drivers.md) (`claude-agent-sdk`, `codex`, `grok`,
  `github-copilot`, `cursor`, `antigravity`, `acp`, `opencode` for LM Studio /
  Ollama local models, and offline `mock`) without changing the spec.
- **Scale & observe** — run dependency-ordered multi-repo punch lists via
  [`.batch.yaml`](./docs/getting-started.md#batch-runs-punch-lists), record
  step-by-step tool logs as JSONL or standard OTLP spans
  ([Observing runs](./docs/observing-runs.md)), or embed `LoopEngine` as a
  TypeScript library.

## Choose how much to delegate

| Profile | When to use it |
| --- | --- |
| **Explore** *(default)* | Iterate on checks in place while shaping a task. |
| **Supervised** | Review agent diffs in your working directory with red-first checks, protected tests, and stall/duration limits. |
| **Autonomous** | Audit edits against declared paths in a project copy, require tested check fixtures, check reported spending, and re-run checks on a clean copy. |

> **Trust boundary:** Passing checks only prove what you test. Project copies
> isolate normal file edits, not host OS permissions — run only reviewed specs
> and commands, and use an external sandbox for untrusted code. Timeouts
> depend on driver cooperation. One turn can exceed a spending limit.
> [Read the full trust model](./docs/lint-and-trust.md#execution-and-security-boundary).

## Start with a conversation

Copy the skill folders from [`.agents/skills/`](./.agents/skills/) into your
agent's project skills directory (with `loopgen` linked via
`npm run build && npm link`), start a new session, and try:

> Use the create-loop skill to fix stale availability in my calendar.
> Only the latest request should update the displayed slots. Show me a
> broken implementation the checks reject. Verify the loop and stop for review.

Your agent drafts the checks and `.loop.yaml`, runs `loopgen verify`, and stops
so you can review the starting failures, protected paths, and limits before
authorizing a run.

Prefer to practice first? The
[interactive workshop](https://shortstackengineer.github.io/loop-generator/course/)
lets you review skill proposals or build the retry loop by hand in your browser
— ~35 minutes, no install or API key required.

## Learn more

- **Core guides:** [Getting started](./docs/getting-started.md) · [Drivers & local models](./docs/drivers.md) · [Why the green is earned](./docs/lint-and-trust.md) · [Authoring a loop](./docs/authoring-loops.md) · [Debugging a run](./docs/debugging-loops.md) · [Observing runs](./docs/observing-runs.md)
- **Verification & workflows:** [Delegation & profiles](./docs/delegation.md) · [Test your checks first](./docs/check-validation.md) · [Challenge a passing run](./docs/adversarial-falsification.md) · [Save caught bugs as regression tests](./docs/promote.md) · [Experimental `loopgen prepare`](./docs/authoring-loops.md#experimental-prepare-a-contract-from-an-issue-loopgen-prepare)
- **Essays:** [So you put an agent in a while loop. So what?](./docs/blog-agentic-loops-so-what.md) · [What should a leader actually do about agent loops?](./docs/blog-agentic-loops-so-what-leaders.md)
- **Examples & contributing:** [Browse examples](./examples/README.md) · [Roadmap](./docs/ROADMAP.md) · [Contributing](./CONTRIBUTING.md) · [MIT license](./LICENSE)
