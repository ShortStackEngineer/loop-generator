# Post-green adversarial falsification: Slice 1

The goal is to move `loop-generator` from purely static post-turn checks to **active, deterministic falsification** without ever trusting an LLM's prose verdict.

## Core principle: deterministic falsification

An adversarial verifier agent can **never** approve a patch or fail a patch by prose alone. Its only power is to **falsify** a green candidate by writing an executable counterexample inside an isolated copy of the candidate workspace and having a deterministic command reject the candidate with an explicit rejection exit code.

## Scope of Slice 1

Add an optional `challenge` block to `.loop.yaml` (`loopSpecSchema`) and integrate post-green adversarial falsification into `LoopEngine`:

```yaml
challenge:
  driver:
    uses: mock
    options: {}
  command: "node .loopgen/challenges/probe.cjs"
  challengeDir: ".loopgen/challenges"   # optional, default ".loopgen/challenges"
  rejectExitCodes: [1]                  # optional, default [1], nonempty ints in 1..125
  timeoutMs: 30000                      # optional, positive int, default 30000
  onFalsified: fail                     # optional, "fail" (default) | "retry"
  prompt: "Try to break edge cases."    # optional extra verifier instructions
```

### Schema and lint rules

- `challenge` is optional; specs without `challenge` behave identically to `master`.
- `challenge.driver.uses` must be a nonempty string; `challenge.driver.options` defaults to `{}`.
- `challenge.command` must be a nonempty string.
- `challenge.challengeDir` defaults to `".loopgen/challenges"`. Must be a relative path inside the workspace (reject absolute paths, `"."`, or paths with `".."` segments).
- `challenge.rejectExitCodes` defaults to `[1]`. Explicit `[]` or codes outside `1..125` are invalid.
- `challenge.timeoutMs` defaults to `30000` (must be a positive integer).
- `challenge.onFalsified` is `"fail"` (default) or `"retry"`.
- Preflight resolves `challenge.driver.uses` against `registries.drivers` and invokes `challengeDriver.preflight` (unless `skipPreflight`). Unknown driver fails preflight (`preflight-failed`).
- Static lint (`lintSpec`) flags an unknown `challenge.driver.uses` as an `error`.

### Execution semantics

When primary evaluators satisfy `spec.success` on iteration `i` (and after autonomous replay, if `profile: autonomous`):

1. **Isolate the candidate:** Copy `workdir` into a fresh OS temporary directory (rejecting symlinks/special files, excluding `.git`, `.loopgen`, and `node_modules`—consistent with `copyCandidate`), ensuring `challengeDir` does not leak pre-existing files into the verifier's starting state. Always remove the temp directory in `finally`. Never mutate the worker's `workdir` during verification.
2. **Invoke the verifier driver:** Snapshot the temp copy before invoking `challenge.driver.run({ ..., workdir: challengeWorkdir, iteration: challengeRoundIndex, prompt: verifierPrompt, options: challenge.driver.options, signal })`. Accumulate verifier usage into `totalUsage`.
3. **Enforce verifier scope:** Diff the temp copy after the verifier runs.
   - Any file created, modified, or deleted outside `challengeDir` is a **scope violation** → round `status: "error"`, `scopeViolations: [...]`. Never treat it as `"survived"` or `"falsified"`.
   - If the verifier driver itself fails (`!agent.ok`), round `status: "error"`.
4. **Enforce deterministic falsification:**
   - **Prose is not falsification:** If the verifier created/modified **zero** files inside `challengeDir`, the candidate **`survived`** (`status: "survived"`, `exitCode: null`) without running `challenge.command` (preventing missing-file exit `1` from masquerading as a counterexample).
   - Otherwise, run `challenge.command` in the temp copy with `timeoutMs` and `signal` (killing the process group/tree on timeout/abort, bounding captured output).
   - **Exit classification:**
     - `exitCode === 0` (and no timeout/abort/spawn error) → `status: "survived"`.
     - `exitCode` in `challenge.rejectExitCodes` (and no timeout/abort/spawn error) → `status: "falsified"`. Capture every verifier-created/modified file inside `challengeDir` as `{ path, content }` in `round.artifacts`.
     - Anything else (unexpected exit code, timeout, abort, spawn error) → `status: "error"`. Never count an error as survived or falsified.
5. **Control flow after a challenge round:**
   - `"survived"` → run succeeds (`outcome: "success"`, `success: true`).
   - `"error"` → stop with `outcome: "verification-inconclusive"`, `success: false`, preserving `report.challenge`.
   - `"falsified"`:
     - If `onFalsified === "fail"` OR no worker iterations remain (`i + 1 >= maxIterations`) → stop with `outcome: "falsified"`, `success: false`, preserving `report.challenge` (including captured counterexample `artifacts`).
     - If `onFalsified === "retry"` AND worker iterations remain (`i + 1 < maxIterations`):
       - Retain the captured counterexample (`command`, `rejectExitCodes`, `timeoutMs`, `artifacts`) in memory for the rest of the run.
       - Feed the counterexample (artifact path/content, command, and failing output) into the next worker iteration's feedback prompt.
       - On subsequent iterations, once primary evaluators pass, replay **all** previously captured counterexamples against fresh isolated copies of the updated candidate (overlaying their immutable `artifacts` into the copy). If any prior counterexample still fails, do **not** run a new verifier round yet—treat the iteration as unsatisfied and feed that failure back to the worker. Only when primary evaluators **and** all prior counterexamples pass does the next verifier round (`round + 1`) execute.

### Reporting and public API

- Add `"falsified"` to `LoopOutcome`.
- Attach `challenge?: AdversarialChallengeReport` to `LoopReport` and `ChallengePacket` when `spec.challenge` ran (`{ status: "survived" | "falsified" | "error", rounds: AdversarialChallengeRound[] }`).
- Print a concise `adversarial challenge: ...` summary line in `formatReport` (`src/cli/run.ts`).
- Export the challenge runner helper and types from `src/index.ts`.
- Keep existing specs without `challenge` 100% unchanged.

## Verification plan

1. Black-box CLI acceptance suite at `test/acceptance/adversarial-falsification.test.ts` exercising survival, falsification, prose-only non-falsification, verifier scope enforcement, crash/timeout error classification, `onFalsified: "retry"` replay, and spec/lint validation.
2. Unit tests at `test/adversarial-falsification.test.ts` covering schema, path containment, isolation, snapshots, exit classification, and engine budget/feedback integration.
3. Full `typecheck`, `test:acceptance`, `coverage`, and targeted Stryker mutation testing before merge.

## Later slice (out of scope here)

- Slice 2: `loopgen promote <report>` to graduate captured `report.challenge` counterexamples into permanent regression tests and `.checks.yaml` manifests.
