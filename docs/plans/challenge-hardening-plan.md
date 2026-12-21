# Challenge isolation and timeout hardening

Addresses two practical gaps in `LoopEngine` timeout handling and adversarial challenge isolation on real repositories.

## Fix 1: Separate `iterationTimeoutMs` from post-turn evaluator cancellation (`src/core/engine.ts`)

Previously, `LoopEngine` created one `signal = iterationSignal(opts.signal, spec.limits.iterationTimeoutMs)` and passed it to both `driver.run(...)` and post-turn `runEvaluators(...)`. When an agent hit `iterationTimeoutMs` after writing partial edits, the evaluators received an already-aborted signal (`aborted before start`), which under `profile: supervised` immediately ended the run as `environment-error` even when iterations remained.

### Required behavior
- Pass `driverSignal = iterationSignal(opts.signal, spec.limits.iterationTimeoutMs)` to `driver.run(...)` (preserving existing per-iteration driver timeout tests).
- Pass run-level `evalSignal = opts.signal` (which already carries `maxDurationMs` and external abort) to `runEvaluators`, autonomous replay, and `settleAdversarialChallenge` — each of which already has its own `timeoutMs`.
- On line-of-verdict check, inspect `evalSignal?.aborted || evaluations.some(executionFailed)` instead of `driverSignal?.aborted`.
- If `driverSignal?.aborted && !opts.signal?.aborted`, record an honest iteration warning (`"agent timed out after iterationTimeoutMs; evaluating partial workspace changes"`) and still evaluate the workspace so partial progress feeds cleanly into the next iteration (or passes with the existing incomplete-agent caveat/autonomous `needs-review` guard).

## Fix 2: Real-repo `challenge:` isolation (`challenge.ignore` + `challenge.nodeModules`)

Previously, `isolateCandidate` delegated straight to `copyCandidate`, which (a) threw on tracked tool symlinks like `.claude/skills` / `.grok/skills` and (b) excluded `node_modules`, breaking ESM probes (`node dist/cli/index.js`, `vitest`, package imports) inside the isolated copy.

### Required behavior
- Keep `copyCandidate` in `src/core/policy.ts` strict and untouched (autonomous profile guarantees stay intact).
- Extend `challengeSpecSchema` (`src/core/spec.ts`) with two opt-in fields (preserving 100% backwards-compatible defaults):
  - `ignore`: `z.array(z.string().min(1).refine(isCleanWorkspaceRelativePath, ...)).default([])` — workspace-relative files/directories omitted from the isolated challenge copy *before* `lstat` rejects symlinks/special files.
  - `nodeModules`: `z.enum(["omit", "symlink"]).default("omit")` — when `"symlink"`, if `<source>/node_modules` exists, symlink `<temp>/node_modules -> <source>/node_modules` after copying the workspace (and ignore that top-level `node_modules` entry during verifier diff/snapshot so it is never flagged as an unsafe verifier file or scope violation).
- Pass `challenge.ignore` and `challenge.nodeModules` into `isolateCandidate` for both verifier rounds and retry counterexample replays.
- Document both options (and note honestly that `nodeModules: "symlink"` is convenience isolation, not a security sandbox) in `docs/adversarial-falsification.md`.
