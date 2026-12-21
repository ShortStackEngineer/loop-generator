# Authoring a loop you can trust

A `.loop.yaml` that parses is not necessarily one worth running. This guide shows how to author a spec that is **runnable and trustworthy** — one whose checks actually test the requirement and start **RED** before a single agent token is spent.

> [!TIP]
> **Practice on a retry task.** In the browser workshop, [Define done](https://shortstackengineer.github.io/loop-generator/course/#/spec-anatomy), [Break your checks](https://shortstackengineer.github.io/loop-generator/course/#/evaluator-design), [Verify them against faulty fixtures](https://shortstackengineer.github.io/loop-generator/course/#/fixtures), and [Inspect what reaches the agent](https://shortstackengineer.github.io/loop-generator/course/#/prompting).

<!-- id: one-rule -->
## The one rule that matters most

> [!CAUTION]
> **The new behavior must fail for a known reason before the agent starts, while existing regression checks stay green.** Verify the success rule as a whole, inspect the exact failure output, and never run an agent against checks you have not seen fail.

<!-- id: fit -->
## When a loop fits (and when it doesn't)

A loop is only as good as the checks you hand it. `loop-generator` accelerates mechanically verifiable work and misleads on subjective work — knowing which side of the line a task sits on saves hours before you write a line of YAML.

### Good fit

- **Unattended execution** — overnight runs and CI jobs where you can review the commands and control the environment. A project copy is [not a sandbox](./lint-and-trust.md#execution-and-security-boundary). Drivers must honor cancellation, and one turn can exceed a spending limit.
- **Concrete failing tests** — a well-scoped feature or bug fix where a failing test encodes the new behavior while existing suites guard regressions.
- **Measurable numeric targets** — p95 latency under X ms, coverage >= 90%, bundle size under Y KB (built for the `experiment` evaluator).
- **Repo-wide mechanical remediation** — adding retries, structured logging, or input validation across call sites, or fixing a lint rule everywhere.

### Poor fit

- **No exit-zero definition of done** — *"Improve the architecture,"* *"make the UI delightful,"* *"clean this up."*
- **Judgment-heavy work** — API ergonomics, visual polish, or prose copy where passing a test does not mean the result is good.
- **Large, novel refactors with emergent design** — checks rarely capture whether the emerging structure is right, and agents drift over long horizons.

### Fundamental limits (what no tool can eliminate)

The [trust guards](./lint-and-trust.md) make these failure modes *visible*; they do not make them disappear:

- **Weak checks create a weak contract.** A green run only ever proves *"the checks passed."* (Use [`validate-checks`](./check-validation.md) and [`challenge:`](./adversarial-falsification.md) to push back on weak checks.)
- **Agents optimize for the measure.** Without strong assertions and tamper guards, models will hard-code values or ship the narrowest patch that turns tests green.
- **Context degrades over many iterations.** Feeding back the last diff helps, but keeping slices small matters more than raising `maxIterations`.
- **More iterations cannot rescue an underspecified task.** If you cannot write a check that is RED before the work and GREEN only when the requirement is met, refine the task first.

<!-- id: paths -->
## Choosing an authoring path

`loop-generator` gives you four ways to create a spec, depending on how much help you want:

| Path | Best for | What it produces |
| --- | --- | --- |
| **[`create-loop` skill](#start-with-a-conversation-agent-skills)** | Starting from a natural-language goal inside your coding agent | Acceptance checks, `.loop.yaml`, counterexample evidence, and a pre-run review |
| **[`loopgen init`](./delegation.md#design-the-check)** | Supervised loops in an existing repo (scaffolds `editable` and fixtures ready to upgrade to `autonomous`) | A `loop-contract/` directory with a failing check stub, `good/` & `bad/` fixtures, and a `supervised` `.loop.yaml` |
| **[`loopgen generate -i`](#4-generate-the-skeleton-then-edit)** | Quickly scaffolding a `.loop.yaml` for any stack or existing test suite | A schema-valid `.loop.yaml` ready to edit and verify |
| **[`loopgen prepare`](#experimental-prepare-a-contract-from-an-issue-loopgen-prepare)** *(experimental)* | Turning a supported Node retry bug report into a validated contract via CLI | Multi-round claims, evidence, readiness report, and verified `.loop.yaml` |

<!-- id: skills -->
## Start with a conversation (agent skills)

Copy the skill folders from [`.agents/skills/`](../.agents/skills/) into your coding agent's project skills directory (and link `loopgen` on PATH via `npm run build && npm link`). In a new session, describe your goal and ask the agent to stop for review:

```text
Use the create-loop skill. Retry transient failures with increasing delays.
Preserve the existing API. Show which broken patches escape.
Verify the contract and stop for review.
```

The `create-loop` skill guides check design, writes the contract, runs `loopgen verify` (zero agent loop turns), and pauses so you can inspect the starting failures, guarded files, edit scope, and open gaps before approving a run.

You can also invoke individual skills in the pipeline directly:

- **`frame-app`** — decompose a multi-feature product into a dependency-ordered DAG of RED-able vertical slices and assemble a `.batch.yaml`.
- **`frame-checks`** — turn a vague request into falsifiable acceptance checks and realistic counterexamples.
- **`author-loop`** — run the six manual steps below end to end, stopping with a lint-clean, verified RED spec.
- **`debug-loop`** — diagnose a failed, stalled, falsified, or suspiciously green run from its report or trace ([Debugging guide](./debugging-loops.md)).
- **`add-driver`** — scaffold a new `AgentDriver` backend and iterate until `loopgen verify-driver` passes.

<!-- id: goal -->
## 1. Pin down the goal

Rewrite vague asks until a command can verify them:

- *"Make search better"* is not a loop.
- *"Add case-insensitive substring matching to `searchUsers()` so `/users?q=AL` matches `alice`"* is a loop.

Confirm three concrete facts up front:

1. **Workspace (`workspace.dir`)** — the target directory the agent will edit (absolute path, or relative to where the `.loop.yaml` lives).
2. **Observable signal of done** — the failing test, numeric metric, or build command that flips from red to green only when the requirement holds.
3. **Driver** — any of the 9 built-in [drivers](./drivers.md) (defaults to `claude-agent-sdk`; use `opencode` for local LM Studio/Ollama models, or `mock` offline).

<!-- id: inspect -->
## 2. Inspect the target repo — don't trust defaults

Open the workspace and gather ground truth before generating anything:

- **Stack** — read `package.json`, `pyproject.toml`, `go.mod`, `Cargo.toml`, `Gemfile`, or `pom.xml`.
- **Real commands** — replace scaffold guesses (`npm test`, `pytest -q`) with the exact test, lint, and build scripts the repo uses in CI.
- **Target symbols and paths** — inspect the files and functions involved so `requirements` references real names.
- **Git status** — change detection and snapshots work best in a Git repository; a workspace that is neither a Git repo nor contains stack markers (`package.json`, `pyproject.toml`, etc.) triggers `SPEC-WORKDIR-NOT-PROJECT`.
- **State and side effects** — check whether tests touch a shared database or dev server; that determines `evaluation.concurrency` and whether `limits.baseline: strict` is safe to run twice.

<!-- id: decide -->
## 3. Decide the spec

- **`profile`** — choose `explore`, `supervised`, or `autonomous` ([Delegation guide](./delegation.md#choose-a-profile)).
- **`task.type`** — `function`, `api`, `webapp`, `experiment`, or `generic`.
- **`evaluators`** — include at least one check that fails until the new behavior exists, plus regression checks that already pass. For bare test runners (`npm test`), add explicit `guard:` paths covering tests and config. Avoid self-fulfilling smoke tests that seed their own data without calling real entrypoints.
- **`success`** — `all-pass` for most tasks; `score`, `pass`, `all`, `any`, or `not` for thresholds and partial gates.
- **`limits.baseline`** — keep `strict` (default) so already-green checks fail fast as `baseline-vacuous`. Drop to `false` only for non-idempotent checks.
- **`limits.specGuard` & `limits.evaluatorGuard`** — keep both at `error` (default) and place the spec outside `workspace.dir`.
- **`limits.maxIterations` & budget** — treat `maxIterations` as a ceiling, not a target (5–8 is typical). Set `maxCostUsd` or `maxTokens` for unattended runs.
- **Optional check testing & challenge** — add [`checkValidation.manifest`](./check-validation-integration.md) to test your checks against good/broken examples up front, or [`challenge:`](./adversarial-falsification.md) to let a challenger agent try to break a passing run.

<!-- id: generate -->
## 4. Generate the skeleton, then edit

For supervised work, start with [`loopgen init`](./delegation.md#design-the-check). If you already have a test suite and want a single YAML file, generate a draft. This example assumes an existing project in `./my-app`.

```bash
npm run loopgen -- generate \
  -n "add-retry-to-fetchUser" \
  -t function -l typescript -f express \
  -d claude-agent-sdk \
  -r "Add exponential backoff (max 3 retries) to fetchUser(); keep the signature." \
  -m 6 --workspace ./my-app -o ./add-retry.loop.yaml
```

Pass `-i` for an interactive walkthrough. It asks for the project root unless you supply `--workspace`. With `-d opencode`, it also prompts for a `provider/model` ID such as `lmstudio/...`.

`--workspace` accepts a path from your current directory. The generator creates missing output directories and saves `workspace.dir` relative to the output file. If you leave the project root blank, the spec's own directory is the workspace.

Replace the suggested commands with your project's checks, add `guard:` paths on bare runners and set `expectedFailure` on the acceptance check. If the suggested commands already reproduce the bug, add `--verify` when generating the draft. This runs lint and the checks without an agent. Lint errors skip execution, and an already-passing suite fails verification. Inspect the failure to confirm it reproduces the intended bug.

<!-- id: prove -->
## 5. Prove it — before spending a token

Run two zero-agent-budget gates before launching a real run:

### a. Lint clean

```bash
npm run loopgen -- lint ./add-retry.loop.yaml --strict
```

Fix every error and warning. See the [lint reference](./lint-and-trust.md#linting-before-you-run) for key lint rules and exit codes (and [`src/lint/rules.ts`](../src/lint/rules.ts) for the full rule catalog).

### b. Verify baseline and fixtures

```bash
npm run loopgen -- verify ./add-retry.loop.yaml
```

`verify` lints the spec, validates any configured check-validation fixtures, runs driver preflight, and evaluates the baseline without calling an agent. Set `expectedFailure` to a distinctive diagnostic string from your failing acceptance check, confirm regression checks stay green, and inspect the listed guarded paths.

<!-- id: run -->
## 6. Run and review

Once `verify` reports `READY`, run the loop and save a report (and optionally a `--trace` file):

```bash
npm run loopgen -- run ./add-retry.loop.yaml --report run.json --trace trace.jsonl
npm run loopgen -- review run.json
```

If the run does not finish with a clean green, hand `run.json` and `trace.jsonl` to the [Debugging guide](./debugging-loops.md).

<!-- id: guardrails -->
## Guardrails

- **Never fabricate test commands.** Read them from the repo. If no test harness exists yet, add a focused check first.
- **Never force a vacuous loop.** If you cannot make a check fail before the work, the task is not ready for a loop.
- **Keep specs outside the workspace** whenever possible; if a spec must live inside, keep `specGuard: error`.
- **Re-lint after every edit.** Static linting takes milliseconds and catches compounded relative paths and missing binaries immediately.

<!-- id: prepare -->
## Experimental: Prepare a contract from an issue (`loopgen prepare`)

`loopgen prepare` automates turning a bug report into a validated contract — investigating evidence, splitting the issue into claims, drafting executable checks, challenging them against synthetic faults, and stopping **before** any implementation turn.

> [!NOTE]
> **Current scope:** The first supported preparation workflow targets a self-contained Node retry client (`retry.cjs` with a synchronous wait callback). For other stacks, supervised profiles, or custom commands, use the [`create-loop` skill](#start-with-a-conversation-agent-skills) or the manual workflow above.

### Try the offline scripted walkthrough

From a repo checkout (needs no API key or skills; always pass a fresh `--out` directory):

```bash
npm run loopgen -- prepare examples/prepare-retry/issue.md \
  --config examples/prepare-retry/prepare.yaml \
  --out prepared
npm run loopgen -- verify prepared/task.loop.yaml --json
```

In this scripted example, round 1 misses an unnecessary delay before a permanent error (`needs-review`), and round 2 tightens the check to require zero waits (`ready`):

| Claim | Original code | Synthetic fault to catch |
| --- | --- | --- |
| Exponential waits (100, 200, 400 ms) | Fails | Constant delay |
| Immediate permanent-error propagation | Passes | Wait before throwing |
| Three retries maximum | Passes | Fourth retry |

Compare the published example receipts — [escaped wait (`needs-review`)](../site/examples/prepare-needs-review.json) vs. [repaired checks (`ready`)](../site/examples/prepare-ready.json). To reproduce the first locally, set `author.maxRefinements: 0` in a copy of `prepare.yaml` beside the original.

### Configuration and outputs

- **`sourceDir` & `controlDir`** — separate directories (no symlinks, `node_modules`, or `.git`) holding the failing client and a reviewed known-good reference. `runnerFile` executes typed cases and reserves exit code `10` for failed assertions.
- **`project.outcomes`, `project.sources`, `editable`, `protectedInputs`, `approvedExclusions`** — declare requested behaviors, cited evidence, and scope explicitly; the runner and cases are guarded automatically. Confirm each citation actually supports product intent.
- **`author.driver` / `author.roles` vs. `project.driver`** — preparation drivers are configured separately from the implementation driver. The example scripts mock responses; replace them with a real driver when authoring your own retry issue.
- **Exit codes & artifacts:**
  - Exit `0` (**`ready`**) — inspect `claims.json`, `evidence.json`, `rounds/`, `readiness.json`, and `prepared/task.loop.yaml`.
  - Exit `1` (**`needs-review`**) — inspect escaped faults or unverified cases (for example when `controlDir` was omitted).
  - Exit `2` (**`error`**) — preparation failed; read the returned `reason` (see [Preparation failures](./debugging-loops.md#preparation-failures-loopgen-prepare)).

Library API:

```ts
import { prepare } from "loop-generator";

const result = await prepare({ ...config, issue, outputDir: "prepared" });
console.log(result.status, result.reason);
```

Preparing never starts implementation. After reviewing the contract and [trust boundaries](./lint-and-trust.md#preparation-boundaries-loopgen-prepare), run it explicitly:

```bash
npm run loopgen -- run prepared/task.loop.yaml --report prepared/run.json
npm run loopgen -- review prepared/run.json
```

<!-- id: reference -->
## Reference

For exact schema fields, defaults, per-language commands, and the full lint-rule table, see [`.agents/skills/author-loop/reference.md`](../.agents/skills/author-loop/reference.md) and the [spec section](./getting-started.md#the-spec). Source of truth in code: [`src/core/spec.ts`](../src/core/spec.ts), [`src/tasks/`](../src/tasks/), and [`src/lint/rules.ts`](../src/lint/rules.ts).
