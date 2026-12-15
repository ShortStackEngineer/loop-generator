---
name: create-loop
description: Turn a plain-language task or product idea into a reviewable loop-generator contract. Use when someone wants to delegate a change, create their first loop, or prepare a supervised or autonomous loop from a goal.
---

# Create a loop

Start from the user's words. Own the translation to checks, files and evidence.
Follow the sibling SKILL.md files below as procedures in this session. No nested
agent or particular coding assistant is required.

1. Inspect the target, existing conventions, test commands and available loopgen
   version. Summarize the outcome, what must stay true, what may change and the
   most plausible wrong solution. Infer routine details. Ask only about choices
   that materially change the contract, permissions or cost.
2. For multiple dependent features, follow [frame-app](../frame-app/SKILL.md).
   Present the order and start with one independently testable slice. For a
   single task go straight to [frame-checks](../frame-checks/SKILL.md).
   Keep subjective decisions visible for human review. If no reliable signal
   exists, return the missing decision and a proposed test instead of a loop.
3. Follow [author-loop](../author-loop/SKILL.md) to write the spec, acceptance
   files and fixtures and verify them. Leave the target behavior unfixed.
   Honor requested scope, profile and limits. For example, “retry transient
   failures with backoff” needs a fake clock, a different starting delay,
   a permanent failure and a sustained outage. Counting attempts alone
   accepts constant waits.
4. Show the files, checks, expected and observed starting failures, passing
   regressions, rejected counterexamples, protected inputs, allowed edits,
   driver, budgets, untested cases and exact next command. Distinguish proposed,
   verified and blocked work. Use [debug-loop](../debug-loop/SKILL.md) for
   unexpected evidence. Never claim a mock trial validated a real backend.
5. Stop for review by default. Authoring or choosing autonomous mode grants
   no permission to run. If execution is already explicitly requested and
   bounded, proceed only after readiness, within the agreed driver, scope
   and limits. Save a fresh report and review it. Surface blockers, exhausted
   budgets, integrity failures and replay differences. Leave applying a
   candidate or publishing changes to separate authorization.
