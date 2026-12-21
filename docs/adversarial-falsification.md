# Challenge a passing run (`challenge:`)

Passing tests are a good start — they prove a solution cleared the checks you thought of up front. Add a `challenge:` block to a `.loop.yaml` to give a second **challenger agent** a chance to find something your tests missed. Every reproducible failure it finds can send the fix back for another round — and make your test suite permanently stronger.

The rule is **runnable proof only** (no prose opinions):

- The challenger **cannot** pass or fail a solution with commentary.
- It runs on a fresh isolated copy of the candidate and may write files only inside `challengeDir`.
- A failure counts (`falsified`) **only** when the challenger writes files inside `challengeDir` and `challenge.command` exits with one of `rejectExitCodes`.
- Timeouts, edits outside `challengeDir`, or exit codes outside `rejectExitCodes` are reported as `verification-inconclusive` — never as *"no new failures found"* (`survived`) or *"found a failing case"* (`falsified`). Exit codes alone cannot tell an assertion failure from an unexpected crash when both share a declared rejection code (including the default `rejectExitCodes: [1]`); use a distinct code such as `10` so unexpected crashes classify as `verification-inconclusive`.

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

Prefer a distinct rejection exit code (such as `10`) rather than `1` so a deliberate test failure stays distinguishable from an unexpected runtime crash.

## Modes (`onFalsified`)

- **`onFalsified: fail`** *(default)* — When the challenger produces a reproducible failing test case, the run stops immediately with `outcome: "falsified"`, saving the failing files, command, exit code, and output in `LoopReport.challenge` and `.loopgen/challenge.json`.
- **`onFalsified: retry`** — When iterations remain, the failing case is handed back to the original agent for another round and kept in memory. On later iterations, once your main checks pass again, every retained failing case is re-run against a fresh copy of the updated code before the challenger gets another turn.

## Isolation boundary

The challenger edits a fresh OS temporary copy of the candidate (omitting `.git`, `.loopgen`, and `node_modules`, and rejecting symlinks and special files). Your original workspace is never modified by the challenger. As with `validate-checks` and `profile: autonomous`, this separates file writes; it is not an OS security sandbox.

### `challenge.ignore`

Optional list of workspace-relative files or directories to leave out of the temporary copy (default `[]`).

Each entry is skipped before the copy inspects paths for symlinks or special files — useful if a tool folder like `.claude/skills` or `.grok/skills` is a symlink while keeping symlink rejection active everywhere else. Entries must be clean workspace-relative paths (no absolute path, empty segment, `"."`, or `".."`).

`ignore` only affects copying. If the challenger later creates one of those paths outside `challengeDir`, it is still caught as a scope violation.

### `challenge.nodeModules`

Controls how the temporary copy handles the workspace `node_modules` directory:

- **`omit`** *(default)* — do not copy `node_modules`. A probe that imports an installed package or runs a workspace binary such as `vitest` cannot resolve it inside the copy.
- **`symlink`** — after regular files are copied, if `<source>/node_modules` exists, symlink `<temp>/node_modules` to `<source>/node_modules`. The top-level `node_modules` entry is excluded from the challenger snapshot and diff so it is not flagged as a scope violation.

`nodeModules: symlink` is convenience isolation so ESM probes and package imports work, not a security sandbox. The challenger and `challenge.command` share the host `node_modules` tree and can read or modify installed packages.

## Report & CLI output

When `challenge:` runs:

- `LoopReport.challenge` and `.loopgen/challenge.json` record `{ status: "survived" | "falsified" | "error", rounds: [...] }`, where `survived` means **no new failures found** and `falsified` means **a reproducible failing case was found**.
- Failing rounds include `artifacts: [{ path, content }]` captured before `challenge.command` runs, so a probe cannot erase itself.
- `loopgen run` prints `adversarial challenge: <status> (<N> round(s))` and exits non-zero on `falsified` or `verification-inconclusive`.

## Next steps

- Save any caught failing case as a permanent, protected regression test with [`loopgen promote`](./promote.md).
- See how challenging a passing run fits alongside check testing and test protection in [Why the green is earned](./lint-and-trust.md#beyond-passing-tests-test-your-checks-challenge-the-fix-keep-the-test).
