# loop-generator

**Give your coding agent a definition of done.**

Describe the change you want and how to check it. loop-generator gives your
agent feedback after each attempt, stops when the checks pass or a limit is
reached, and shows you the evidence before you accept the work.

**[Try the interactive workshop](https://shortstackengineer.github.io/loop-generator/course/)** ·
[Read the guide](./docs/delegation.md) · [Run it locally](#try-it-locally)

## How it works

Imagine asking an agent to double the wait between retries. A test that
counts attempts would accept a client that waits 100 ms every time.

The [retry example](./examples/retry/retry.loop.yaml) checks the actual delays.
It catches the bug, lets a scripted agent fix it, then replays the patch
in a fresh copy to confirm the waits are 100, 200 and 400 ms.

![Offline demo showing a failed delay check, the patch from a fixed wait to exponential backoff, and a successful replay.](./docs/assets/retry-demo.gif)

## Prepare a bug fix from a report

From this checkout with Node 20+, try the [scripted retry issue](./examples/prepare-retry/).
The example needs no API key or skills. Use a fresh output directory.

```sh
npm ci
npm run build
node dist/cli/index.js prepare examples/prepare-retry/issue.md --config examples/prepare-retry/prepare.yaml --out prepared
node dist/cli/index.js verify prepared/task.loop.yaml --json
```

The first draft misses an unnecessary wait before a permanent error. The
second checks for zero waits. Inspect `prepared/readiness.json` to see
both rounds and `prepared/claims.json` to see the evidence. A ready contract
still has the original bug. [Review the contract before running a fix](./docs/delegation.md#prepare-a-retry-contract).

This first adapter handles a self-contained Node retry client. Use the
[manual workflow](https://shortstackengineer.github.io/loop-generator/docs/authoring.html#goal)
for other projects. Check that your installed build lists `prepare` in
`loopgen --help`.

## Start with a conversation

Copy the [skill folders](./.agents/skills) into your agent’s project skills
directory. To use `loopgen` in another project, run `npm ci && npm run build && npm link`
from this checkout. Start a new session and try this prompt.

> Use the create-loop skill to add exponential backoff to my API client.
> Never retry permanent errors. Show me a broken implementation the checks
> reject. Verify the loop and stop for review.

Your agent writes the checks and the loop spec. Before authorizing a run,
review the starting failures, allowed edits and stopping conditions.

Prefer to practice first? The [workshop](https://shortstackengineer.github.io/loop-generator/course/)
lets you review skill proposals or build the same loop by hand in your
browser. No installation or API key required.

## Choose how much to delegate

| Profile | When to use it |
| --- | --- |
| **Explore** | Try different checks while you define success. |
| **Supervised** | Review changes the agent makes in your working directory. |
| **Autonomous** | Limit edits to specific paths in a project copy and require a fresh replay. |

**Trust boundary** — Passing checks only cover the cases you test.
Verification and agent runs execute commands with your permissions.
A project copy provides no sandbox. [Understand the safeguards](https://shortstackengineer.github.io/loop-generator/docs/trust.html)

## Try it locally

From a checkout with Node.js 20 or newer, install the dependencies and
run the offline demo. The mock driver needs no credentials.

```bash
npm ci
npm run loopgen -- verify examples/retry/retry.loop.yaml
npm run loopgen -- run examples/retry/retry.loop.yaml --report retry.loop.report.json
npm run loopgen -- review retry.loop.report.json
```

Look for `READY` before the run and `Replay checks: retry ✓` in the report.
The original example stays unchanged.

## Learn more

- [Write your own checks](https://shortstackengineer.github.io/loop-generator/docs/authoring.html) · [Test them against mistakes](./docs/check-validation.md)
- [Configure a driver](https://shortstackengineer.github.io/loop-generator/docs/getting-started.html#install) · [Use a local model](https://shortstackengineer.github.io/loop-generator/docs/getting-started.html#local-models)
- [Browse examples](./examples/README.md) · [Run a batch](https://shortstackengineer.github.io/loop-generator/docs/getting-started.html#batch) · [Debug a run](https://shortstackengineer.github.io/loop-generator/docs/debugging.html)
- [Extend loop-generator](https://shortstackengineer.github.io/loop-generator/docs/getting-started.html#extending) · [Contribute](./CONTRIBUTING.md)
