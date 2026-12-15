---
name: author-loop
description: Write or revise a loop-generator .loop.yaml, acceptance checks and fixture manifest from a scoped requirement. Use to verify a loop before spending agent turns or to harden one for autonomous execution.
---

# Author and verify a loop

Read [reference.md](reference.md) for field names, evaluators and driver options.
Use the installed loopgen CLI or the built dist/cli/index.js via node from a
loop-generator checkout. Check available commands with --help. If unavailable,
label the draft unverified and give the exact verification command.

## Inspect and choose

Inspect existing scripts, CI, workspace layout, tests and environment. If the
goal is vague, follow [frame-checks](../frame-checks/SKILL.md). Establish the
smallest observable change and preserve existing behavior. Keep the spec,
manifest, fixtures and reports outside the editable workspace. Resolve
workspace.dir relative to the spec. Preserve existing work. For a new layout
inspect the starter from `loopgen init path/to/project` and replace placeholders.

Choose a registered driver explicitly. Codex and Grok can both author specs.
Only Grok has a built-in driver of those two. Check `loopgen list drivers`.
Use mock with scripted steps for an offline demonstration. Avoid credentials
in files and enabling broad tool approvals without authorization.

- explore for experiments with configurable guards and strict baseline by default.
- supervised for reviewed in-place changes. Use strict baseline, error-level
  guards and preflight. Set finite turns, time, stagnation and driver-error
  limits appropriate for the task.
- autonomous adds all-pass success, command evaluators with explicit timeoutMs,
  guards for every check, literal workspace-relative editable paths and a
  checkValidation.manifest. Use a small self-contained workspace without
  symlinks or secrets. Copies omit .git, node_modules and .loopgen. Require
  read-only checks and fresh replay. Explain any unmet prerequisite before
  proposing a different profile. Copies and hashes provide no sandbox.

## Prove the contract

1. Give each evaluator a stable alias. Protect scripts, tests, data and config
   via guard, including inputs hidden behind a suite command. On new behavior
   use expectedFailure with a distinctive literal from the captured output tail.
   Both stricter profiles require at least one. Existing regressions must pass
   and omit expectedFailure. State gaps for metrics and human judgments.
2. Run the same acceptance logic against a working control and plausible bad
   implementations. Bind each manifest check to the exact alias, command
   and timeout. Map counterexamples to claims. Reserve a distinct exit code
   for assertion rejection. Crashes, missing tools and timeouts prove nothing.
   Compare acceptance files across fixtures and workspace yourself.
3. Inspect commands for host side effects before executing them. Run
   `loopgen lint task.loop.yaml` then `loopgen verify task.loop.yaml --json`.
   Verification executes trusted commands and driver preflight with zero
   agent turns. Read the actual diagnostics, validation results, protected
   paths and readiness. Investigate already-satisfied, broken or inconclusive
   evidence. Never disable a guard to obtain readiness.
4. Report artifacts, observed evidence, assumptions, remaining risks and limits.
   Only call it ready when verification says ready and the failures match the
   intended behavior. Stop before execution unless explicitly authorized.
   For an authorized run use `loopgen run task.loop.yaml --report run.loop.report.json`
   with a fresh path, then `loopgen review run.loop.report.json`. Inspect the
   candidate diff and replay before recommending acceptance.

## After primary checks pass

For an optional post-green challenge choose a separate verifier, constrain writes
to challengeDir and use a dedicated rejection code such as 10. Start with
onFalsified: fail, or budget for retry and replay. Review captured commands
and source before promotion. Preview with loopgen promote --dry-run and
target the spec workspace. For autonomous loops bind each new evaluator in
the validation manifest, copy checks into fixtures and verify a working
control and the discovered failure again. See reference.md for the workflow.
