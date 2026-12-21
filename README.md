# loop-generator

**A definition-of-done engine for coding agents.**

Write the checks that define done. Prove they catch broken code before a token
is spent, let any coding agent grind toward green inside a guarded workspace,
and review an auditable report before accepting a diff.

**[Try the interactive workshop](https://shortstackengineer.github.io/loop-generator/course/)** ·
**[Read the docs](https://shortstackengineer.github.io/loop-generator/docs/getting-started.html)** ·
[Run it locally](#try-it-locally)

## How it works

Imagine asking an agent to add exponential backoff to a retry client. A naive
test that only counts attempts would pass a client stuck on a 100 ms fixed wait.

The [retry example](./examples/retry/retry.loop.yaml) checks the actual delays
(100, 200, and 400 ms) and verifies permanent errors propagate immediately. It
proves the checks fail before spending a turn, lets a scripted agent patch the
bug in a temporary copy, and replays the net patch in a fresh copy before
declaring victory.

![Offline demo showing a failed delay check, the patch from a fixed wait to exponential backoff, and a successful replay.](./docs/assets/retry-demo.gif)

## Try it locally

Requires Node.js 20 or newer. The built-in `mock` driver runs completely offline
with no API key:

```bash
npm ci
npm run loopgen -- verify examples/retry/retry.loop.yaml
npm run loopgen -- run examples/retry/retry.loop.yaml --report retry.loop.report.json
npm run loopgen -- review retry.loop.report.json
```

Look for `READY` before the run and `Replay checks: retry ✓` in the review
summary. Because the retry fixture intentionally omits `.git`, seeing a
non-Git content-hash fallback warning is expected. Your checkout stays
untouched. To install `loopgen` on your PATH from this checkout, run
`npm run build && npm link`.

## Why the green is earned

Most agent loops stop at a shell `while` loop and take the model's word that
it finished. `loop-generator` treats every green as a claim to be verified:

- **Prove checks up front** — `loopgen lint`, `loopgen verify`, and
  [executable check validation](./docs/check-validation.md) catch bad paths,
  vacuous baselines, and weak checks against faulty fixtures before spending a
  single agent turn.
- **Bound execution with profiles** — choose `explore`, `supervised`, or
  `autonomous` ([delegation guide](./docs/delegation.md)) to enforce strict
  baselines, hash-watched specs and tests (`specGuard` / `evaluatorGuard`),
  explicit `editable` paths, stall/oscillation stops, spend ceilings, and
  fresh-copy patch replay.
- **Challenge passing code and compound tests** — add a
  [`challenge:` block](./docs/adversarial-falsification.md) to run an
  independent verifier agent after checks turn green, then graduate any caught
  counterexample into a permanent guarded test with
  [`loopgen promote`](./docs/promote.md).
- **Any coding agent, one contract** — swap among 9 built-in
  [drivers](./docs/drivers.md) (`claude-agent-sdk`, `codex`, `grok`,
  `github-copilot`, `cursor`, `antigravity`, `acp`, `opencode` for LM Studio /
  Ollama local models, and offline `mock`) without changing the spec.
- **Scale & observe** — run dependency-ordered multi-repo punch lists via
  [`.batch.yaml`](./docs/getting-started.md#batch-runs-punch-lists), stream JSONL or standard
  OTLP traces ([Observing runs](./docs/observing-runs.md)), or embed
  `LoopEngine` as a TypeScript library.

## Choose how much to delegate

| Profile | When to use it |
| --- | --- |
| **Explore** *(default)* | Iterate on checks in place while shaping a task. |
| **Supervised** | Review agent diffs in your working directory with strict baseline, guards, and stall/duration limits. |
| **Autonomous** | Isolate edits to declared paths in a project copy, require validated fixtures, enforce strict budgets, and replay the net patch in a fresh copy. |

> **Trust boundary:** Passing checks only prove what you test. Project copies
> isolate normal file edits, not host OS permissions — run only reviewed specs
> and commands, and use an external sandbox for untrusted code.
> [Read the full trust model](./docs/lint-and-trust.md#execution-and-security-boundary).

## Start with a conversation

Copy the skill folders from [`.agents/skills/`](./.agents/skills/) into your
agent's project skills directory (with `loopgen` linked via
`npm run build && npm link`), start a new session, and try:

> Use the create-loop skill to add exponential backoff to my API client.
> Never retry permanent errors. Show me a broken implementation the checks
> reject. Verify the loop and stop for review.

Your agent drafts the checks and `.loop.yaml`, runs `loopgen verify`, and stops
so you can review the starting failures, protected paths, and limits before
authorizing a run.

Prefer to practice first? The
[interactive workshop](https://shortstackengineer.github.io/loop-generator/course/)
lets you review skill proposals or build the retry loop by hand in your browser
— ~35 minutes, no install or API key required.

## Learn more

- **Core guides:** [Getting started](./docs/getting-started.md) · [Drivers & local models](./docs/drivers.md) · [Why the green is earned](./docs/lint-and-trust.md) · [Authoring a loop](./docs/authoring-loops.md) · [Debugging a run](./docs/debugging-loops.md) · [Observing runs](./docs/observing-runs.md)
- **Verification & workflows:** [Delegation & profiles](./docs/delegation.md) · [Check validation](./docs/check-validation.md) · [Adversarial falsification](./docs/adversarial-falsification.md) · [Promoting counterexamples](./docs/promote.md) · [Experimental `loopgen prepare`](./docs/authoring-loops.md#experimental-prepare-a-contract-from-an-issue-loopgen-prepare)
- **Essays:** [So you put an agent in a while loop. So what?](./docs/blog-agentic-loops-so-what.md) · [What should a leader actually do about agent loops?](./docs/blog-agentic-loops-so-what-leaders.md)
- **Examples & contributing:** [Browse examples](./examples/README.md) · [Roadmap](./docs/ROADMAP.md) · [Contributing](./CONTRIBUTING.md)
