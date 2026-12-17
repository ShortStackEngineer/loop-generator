---
name: create-loop
description: Turn a goal into a reviewable loop contract. Use for first-time delegation, preparing a supported retry issue, or choosing a manual authoring workflow for other projects.
---

# Prepare a loop in conversation

1. Establish the observable outcome, evidence, existing behavior to protect,
   allowed edits and authorized cost. For dependent features, use
   [frame-app](../frame-app/SKILL.md) and agree on one testable slice first.
   Ask about missing product decisions. Never guess policy from an error.
2. Inspect `loopgen --help`. If it lists `prepare`, check the local configuration
   and CLI help. The first adapter supports self-contained Node retry.cjs
   projects with the matching trusted runner, control and mutation expressions.
   Inspect drivers, scripts and paths before execution. Authoring may spend
   agent turns and checks run with host permissions. Use a disposable
   environment. The prepare-retry example uses scripted answers.
3. For a supported task with trusted settings and authorized limits, use
   `loopgen prepare issue.md --config prepare.yaml --out prepared --json`
   with the actual paths and a fresh output directory. Read the returned
   status and rounds. For `needs-review`, explain the gap or ask the focused
   question. For `error`, use [debug-loop](../debug-loop/SKILL.md).
   Never bypass either verdict by switching to manual authoring.
4. For an older CLI, another stack, a supervised profile, or a check outside
   the supported adapter, use [frame-checks](../frame-checks/SKILL.md) and
   [author-loop](../author-loop/SKILL.md). State what was verified manually.
   Without a CLI, label the draft unverified.
5. Show the claims, rejected faults, actual baseline, protected inputs, edit
   scope, limits, unresolved gaps and next command. Distinguish mock evidence
   from real driver behavior. Stop for review. Preparation alone never
   authorizes implementation, applying a candidate or publishing changes.
   If implementation was separately requested, proceed only with verified
   readiness and within the agreed scope and budget.
