# Post-green adversarial falsification

Passing static checks only proves a candidate cleared the checks you thought of up front. Add a `challenge:` block to a `.loop.yaml` to run an independent verifier agent after the primary checks turn green.

The rule is **deterministic falsification**:

- The verifier **cannot** approve or fail a candidate with prose.
- The verifier runs on a fresh isolated copy of the candidate and may write files only inside `challengeDir`.
- The candidate is falsified **only** when the verifier produces files inside `challengeDir` and `challenge.command` exits with one of `rejectExitCodes`.
- Crashes, timeouts, unexpected exit codes, or verifier edits outside `challengeDir` classify as `verification-inconclusive`, never as survival or falsification.

## Spec configuration

```yaml
challenge:
  driver:
    uses: grok                # any registered AgentDriver (different model/prompt from worker)
    options:
      maxTurns: 20
      alwaysApprove: true
  command: "node .loopgen/challenges/probe.cjs"
  challengeDir: ".loopgen/challenges"   # default; workspace-relative, no ".." or "."
  rejectExitCodes: [10]                 # default [1]; nonempty integers in 1..125
  timeoutMs: 30000                      # default 30000
  onFalsified: retry                    # "fail" (default) | "retry"
  prompt: "Focus on negative numbers, empty inputs, and boundary conditions."
  ignore: []                            # default; workspace-relative paths omitted from the copy
  nodeModules: omit                     # "omit" (default) | "symlink"
```

Prefer a distinct rejection exit code (such as `10`) rather than `1` so assertion failures stay distinguishable from unexpected runtime crashes.

## Modes

- **`onFalsified: fail`** (default) — When a verifier counterexample rejects the candidate, the run stops immediately with `outcome: "falsified"`, preserving the counterexample files, command, exit code, and output in `LoopReport.challenge` and `.loopgen/challenge.json`.
- **`onFalsified: retry`** — When iterations remain, the counterexample is fed back into the worker's next turn and retained in memory. On later iterations, once primary checks pass again, every retained counterexample is replayed against a fresh isolated copy of the updated candidate before the verifier gets another round.

## Isolation boundary

The verifier edits a fresh OS temporary copy of the candidate (excluding `.git`, `.loopgen`, and `node_modules`, and rejecting symlinks/special files). The worker's workspace is not modified by the verifier. As with `validate-checks` and `profile: autonomous`, this separates filesystem writes; it is not an OS security sandbox.

### `challenge.ignore`

Optional list of workspace-relative files or directories to leave out of that copy. The default is `[]`.

Each entry is applied before the copy `lstat`s the path and rejects symlinks or other special files. A tool directory that is itself a symlink (for example `.claude/skills` or `.grok/skills`) can be listed in `ignore` so isolation succeeds, while every other symlink is still rejected. Entries must be clean workspace-relative paths: no absolute path, empty segment, `"."`, or `".."`.

`ignore` only affects the copy. A verifier that later creates one of those paths outside `challengeDir` is still a scope violation.

### `challenge.nodeModules`

How the isolated copy treats the workspace `node_modules` tree:

- `omit` (default) — do not copy `node_modules`. A probe that imports an installed package, or that runs `vitest` / another workspace binary from that tree, cannot resolve it inside the copy.
- `symlink` — after regular files are copied, if `<source>/node_modules` exists, create `<temp>/node_modules` as a symlink to `<source>/node_modules`. The top-level `node_modules` entry is excluded from the verifier snapshot and diff, so the link is not reported as an unsafe file or a scope violation.

`nodeModules: symlink` is convenience isolation so ESM probes and package imports work. It is not a security sandbox. The verifier and `challenge.command` share the host `node_modules` tree and can read or modify those installed packages. Do not use it when the verifier must be kept away from that tree.

## Report & CLI output

When `challenge` runs:
- `LoopReport.challenge` and `.loopgen/challenge.json` record `{ status: "survived" | "falsified" | "error", rounds: [...] }`.
- Falsified rounds include `artifacts: [{ path, content }]` captured before `challenge.command` runs, so a probe cannot erase itself.
- `loopgen run` prints `adversarial challenge: <status> (<N> round(s))` and exits non-zero on `falsified` or `verification-inconclusive`.

## Next steps

- Turn any falsified counterexample into a permanent guarded regression check with [`loopgen promote`](./promote.md).
- See how adversarial falsification fits alongside check validation and tamper guards in [Why the green is earned](./lint-and-trust.md#beyond-static-checks-validation-falsification-and-promotion).

