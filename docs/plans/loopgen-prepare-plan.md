# Implementation plan for `loopgen prepare`

**Status — proposal.** Build a local, offline-testable path from a bug report to a verified loop spec. Stop before the first implementation turn. A reviewer should be able to answer three questions from the output.

1. What evidence says this is the desired behavior?
2. Which plausible wrong fixes did the tests reject, and why?
3. What remains uncertain?

## Architecture and ownership

Make preparation a library operation that works from an installed package with no skills directory. Export `prepare(input, options): Promise<PreparationReport>` and its types from [src/index.ts](../../src/index.ts). Pass validated project settings and issue data as input. Options carry registries, cancellation and progress callbacks. The CLI resolves files, calls the library and formats the result. Future event consumers can call the same API. Interactive agents can use the CLI from a conversation.

| Owner | Responsibility | How to change it |
| --- | --- | --- |
| TypeScript core | Validate inputs, sequence roles, bind checks, run verification, enforce limits and decide readiness | Change schemas or policy and add a regression test |
| Packaged prompts | Interpret evidence, propose claims and cases, look for missing requirements and plausible wrong fixes, explain ambiguous results | Version the prompt and evaluate it against reviewed examples |
| Optional skills | Gather context, ask about product decisions, explain evidence and help a user choose what to do next | Update the interaction guidance and workshop examples |

Keep readiness decisions in code. A model can identify conflicting requirements, but a schema can only establish that its citations exist. Record uncertainty and route disputed intent to review. A role's prose cannot clear a failed check. Keep the existing engine authoritative for execution and baseline results.

## Migration of the six skills

Use today's procedures and worked examples as design inputs and parity cases. The core never discovers, parses or invokes a `SKILL.md` at runtime. Each row describes the intended destination after its replacement has been tested.

| Current skill | Move into the product | Keep as a skill |
| --- | --- | --- |
| [create-loop](../../.agents/skills/create-loop/SKILL.md) | Move single-task orchestration, handoffs, review stops and the evidence summary into `prepare`. | Keep the conversational entry point. Gather context, invoke the installed CLI for supported cases, explain gaps and stop for review. Preserve the existing route for unsupported tasks. |
| [frame-checks](../../.agents/skills/frame-checks/SKILL.md) | Extract outcome decomposition, boundaries, evidence quality and plausible fakes into framing and challenge prompts. Encode claim structure, coverage links and required baseline evidence in TypeScript. | Keep a standalone method for PR criteria, test planning and manual or empirical judgments, usable without Loop Generator. Delegate executable preparation when requested. |
| [author-loop](../../.agents/skills/author-loop/SKILL.md) | Extract case design into the author prompt. Move spec generation, guard selection, binding and verification into the compiler and existing engine. | Retain for unsupported stacks, profiles and manual authoring. Retire only after parity, with a compatibility pointer for existing users. |
| [debug-loop](../../.agents/skills/debug-loop/SKILL.md) | Classify preparation failures from structured evidence and choose retry, review or stop in code. Use a diagnostic prompt for ambiguous evidence. | Keep interactive investigation of stalled runs, replay differences, tampering and suspicious successes. A general `loopgen diagnose` is later work. |
| [frame-app](../../.agents/skills/frame-app/SKILL.md) | Detect a request that needs decomposition and report the missing scope decision. Defer dependency planning and batch generation to a future `loopgen plan`. | Keep the full multi-feature planning workflow. Feed one agreed, independently testable slice at a time into preparation. |
| [add-driver](../../.agents/skills/add-driver/SKILL.md) | Reuse the existing driver interface and conformance harness. No migration needed. | Keep unchanged as a contributor workflow. |

## First release

Start with reproducible bugs in self-contained Node projects like [retry](../../examples/retry/retry.loop.yaml). Accept a local issue description, selected repository evidence, a trusted project configuration and a known-good control. A sanitized GitHub or Datadog export works as the description. Defer API clients, PR creation, dependency provisioning, general-purpose sandboxing and production monitoring. Those can use the same input and report later.

Proposed usage from a directory containing the project and its trusted configuration follows.

```sh
loopgen prepare issue.md --config prepare.yaml --out prepared/142 --json
loopgen verify prepared/142/task.loop.yaml --json
loopgen run prepared/142/task.loop.yaml --report prepared/142/run.json
```

Only the first command is new. It includes verification. The second is an optional independent replay. The third is a separate decision to implement the fix in a candidate copy. Preserve the source checkout. Document how to inspect the candidate diff and carry the fix and regression checks back to the source.

### Inputs and ownership

- The operator supplies a versioned, strict Zod configuration. Resolve paths relative to that file. Include the source directory, explicit evidence paths, control directory and provenance, allowed implementation files, trusted check runner, author and implementation driver settings, and finite round, time, fixture and output-size limits. Keep credentials out of serialized inputs. Require explicit permission settings for real drivers.
- Treat the report and selected documents as data. Keep observed failures separate from desired outcomes. Record source IDs, paths or external references, content hashes and short redacted excerpts. Never accept shell commands, driver options or output paths from issue text.
- The author proposes atomic claims, cases and expected observations. A challenger independently proposes wrong behaviors and corresponding fixture changes. Use fresh driver sessions and separate staging directories. Neither role can issue a readiness verdict.
- The host validates and compiles proposals. Prefer a checked-in runner with declarative case data for the first adapter. Permit only configured operations and typed inputs. For retry, the runner invokes the real exported function with scripted transient or permanent failures and records calls, delays, return value and thrown error. Adding another project may require a new runner. Unsupported observations become review items.
- A known-good control can be a reviewed fixture or a pinned previous release with compatible behavior. Without one, still produce claims and proposed checks, explain what evidence is missing and return `needs-review`. Never certify an author-generated reference solely because it passes the author's checks.

### Output contract

Create a fresh directory outside the source tree. Refuse collisions, symlink escapes and overlapping source, control and output paths. Stage privately, then publish a complete result atomically. Resolve paths again at the final location in acceptance tests.

```text
prepared/142/
  evidence.json       source references, hashes and observed facts
  claims.json         atomic claims, evidence links, assumptions and questions
  readiness.json      status, per-claim results, versions, limits, gaps and artifact hashes
  rounds/             redacted proposals, diagnostics and validation history
  fixtures/           control and one isolated faulty variant per fault
  workspace/          unchanged target code plus guarded runner and cases
  checks.yaml         existing checks manifest
  task.loop.yaml      existing loop spec, published only when ready
```

Keep incomplete drafts under `rounds/` so callers never mistake a failed attempt for a runnable handoff. With `--json`, emit one versioned report on stdout and progress on stderr. Reuse the existing validation exit-code convention.

| Exit | Status | Meaning |
| --- | --- | --- |
| 0 | `ready` | All required evidence, fixture and baseline gates passed for this snapshot. |
| 1 | `needs-review` | A decision, control, reproduction or discriminating check is missing, or the refinement budget ended with gaps. |
| 2 | `error` | Invalid configuration, unsafe paths, driver failure, timeout, cancellation, tampering or broken execution prevented a verdict. |

Report the failed stage, next action and available evidence on every terminal path. Mark absent usage data unknown. A ready report says nothing beyond the tested claims, fixtures and recorded environment.

## Delivery in eight pull requests

Treat documentation, the Pages site and the workshop as release deliverables. Capture their shared retry story in PR 1. Develop PRs 7 and 8 alongside the CLI and skill changes once the report format stabilizes. Keep public instructions aligned with the CLI available from the documented installation path.

### 1. Freeze the failure case and extract shared verification

Before editing skills, capture their expected behavior as reviewed fixtures in `test/fixtures/prepare/`. Record the input, source skill, expected claims, disallowed shortcuts, verdict and remaining questions. Include the retry example, an ambiguous missing-cart report, an already-fixed issue, a broken runner and a multi-feature request. Preserve the current interactive path while the core is built.

Start with an offline regression in `test/prepare.test.ts`. The current [retry manifest](../../examples/retry/checks.yaml) combines increasing delays and permanent error propagation. Removing the permanent-error assertion still catches the constant-delay fixture. Preserve this as a characterization of the existing API. Add a separate preparation fixture with the following independent obligations.

| Claim | Expected on current source | Fault that must be caught |
| --- | --- | --- |
| Transient failures wait 100, 200, 400 ms | Fails with the delay diagnostic | Always wait 100 ms |
| Permanent errors propagate on the first call | Passes | Retry a permanent error before throwing |
| Three retries is the limit | Passes | Allow a fourth retry |

Keep each faulty variant identical to the control except for its intended deviation. Use a bounded operation so an extra retry produces an assertion failure without hanging. Removing the permanent-error assertion must now produce a named gap even when delay checks still work.

Extract the lint and `LoopEngine.run({ verifyOnly: true, ... })` path in [workflow.ts](../../src/cli/workflow.ts) into a callable service. Preserve CLI output, strict-warning behavior, driver preflight and exit codes. Test parity for ready, already satisfied, unexpected failure and broken checks. Assert zero implementation driver calls.

### 2. Compile reviewed proposals deterministically

Add `src/prepare/{schema,compile,report}.ts`. First accept saved proposals in library tests so failures can be reproduced without a model. Translate the mechanical rules from `frame-checks` and `author-loop` into schemas and compiler tests. Keep field names, defaults and limits in the existing spec schema wherever possible.

- Each claim needs a stable ID, observable outcome, kind (new behavior or existing invariant), evidence references, input, expected result, diagnostic, protected inputs and plausible fault. Treat boundaries as separate claims with their own baseline expectation. Track unresolved and excluded scope explicitly.
- Map every requested outcome to a claim or an open question. Check evidence references and excerpts against the supplied sources. A matching excerpt establishes provenance only. Flag contradictions, unsupported product choices and unaccounted requirements for review. For example, an exception on a missing cart cannot establish whether to create a cart or reject checkout.
- Compile one independently invocable check per claim in v1. Derive the command from a fixed runner and validated ID. Generate both manifest and evaluator from the same record. Match alias, command and explicit timeout exactly. Use exit 0 for success and reserve exit 10 for an assertion rejection. Other exits are execution errors.
- Reuse [generateSpec and specToYaml](../../src/generate.ts), then apply preparation fields and reparse with [loopSpecSchema](../../src/core/spec.ts). Set autonomous profile, literal editable paths, all-pass, finite limits, strict baseline, error guards and `checkValidation.manifest`. Protect runner, cases and supporting inputs. Restrict implementation edits to the configured files. Keep the implementation driver separate from preparation roles.
- Set `expectedFailure` only on behavior that should fail today. Require a claim-specific diagnostic from the runner and confirm it appears in the actual baseline output. Leave passing invariants unmarked. Reject generic exception text as a substitute for the intended assertion.

**Exit test.** Round-trip the emitted YAML through the existing loaders. Reject duplicate IDs, orphan evidence, unsupported operations, missing counterexamples, unsafe editable paths and mismatched bindings before executing checks.

### 3. Validate fixtures and the original failure

Implement `src/prepare/validate.ts`. Use the existing [binding](../../src/check-validation/bind.ts), [gate](../../src/check-validation/gate.ts), [aggregation](../../src/check-validation/aggregate.ts) and [baseline](../../src/core/baseline.ts) code through shared verification. Avoid a second implementation of the scoring rules.

1. Materialize fixtures from the same control. Accept changes only to configured implementation files. Compare runner, cases, configuration and other protected input hashes across every fixture and the target. Reject empty changes or changes to the harness.
2. Require every check to pass on the control. Each faulty variant must be rejected by the check for its claim with the intended diagnostic. Inspect per-check feedback in the validation report. A crash, timeout, unrelated rejection or missing diagnostic cannot earn credit. Keep these stronger rules local to preparation.
3. Require verification to report `ready` on the untouched buggy target. Check the expected assertion exit code and diagnostic for each new behavior and green results for all invariants. Repeat from fresh copies and flag inconsistent outcomes. Record both results.
4. Apply preparation policy to declared gaps. The current validator can return `validated` with free-form gaps. Block unresolved in-scope requirements and surface explicit limitations such as unmeasured real network timing. Preserve all evidence in the report.
5. Hash final artifacts and record the source revision or content digest. Recheck before publication. A changed source or edited contract requires fresh preparation. The normal run still executes its own validation and baseline.

**Exit test.** Exercise the three retry claims, a missing assertion, a wrong-reason failure, a fixture with a different test, an already-fixed target, an unexpected regression and a flaky control. Only the complete, reproducible case may publish a spec.

### 4. Package the reasoning prompts and automate bounded refinement

Store versioned prompt text in `src/prepare/prompts/` as TypeScript string exports so the existing [tsup build](../../tsup.config.ts) includes them in both entry points. Give each prompt a stable ID, revision, input contract and Zod output schema. Record prompt revisions and content hashes, schema version and non-secret driver/model identifiers in the report. Generate any field instructions from the contract where practical. Keep examples and rubrics in the prompt modules. Avoid a second copy of executable rules in Markdown.

| Prompt | Structured output |
| --- | --- |
| `investigate` | Observations, evidence references, contradictions and scope questions |
| `frame-checks` | One claim per outcome, invariant or edge, with supporting evidence and uncovered requirements |
| `author-checks` | Typed cases, expected observations and candidate diagnostics for the configured runner |
| `challenge` | Missing claims and proposed faulty variants linked to claim IDs |
| `diagnose` | Explanation of ambiguous evidence, suggested repair or a focused question for review |

Implement `src/prepare/{author,challenge,orchestrate}.ts` using the existing [AgentDriver](../../src/drivers/types.ts) interface, registry, preflight, abort signals and usage reporting. Have each role write schema-validated JSON in its staging directory. Use [mock steps](../../src/drivers/mock.ts) for CI. Do not depend on free-form summaries or runtime access to repository skill files.

1. Investigate the report, frame the claims and ask the author for concrete cases through the trusted adapter. Validate each handoff before starting the next role. Retain the original requested outcomes across rounds.
2. Give the challenger the original evidence, claims and checks. Ask for a missing requirement or the smallest wrong implementation that would pass. Restricted fixture edits remain executable code. Run only in a trusted disposable environment with no production credentials. A copied directory and file hashes provide no sandbox.
3. Implement a pure failure classifier in `src/prepare/diagnose.ts`. Route an escaped fault to the author, a missing outcome back to framing, disputed intent to review and broken execution to error. Use the diagnostic prompt only when interpretation helps. Preserve earlier faults, passing controls and supported claims. Reject attempts to delete a hard case, relax an expectation, reclassify a requirement as optional or alter policy. Rerun the entire matrix after changes.
4. Stop on readiness, unresolved product intent, repeated identical gaps, cancellation or limits. Default to two refinement rounds after the initial attempt. Track elapsed time and reported usage across roles. Never assume missing cost data means zero cost.
5. Keep the existing post-fix `challenge` and `promote` flows separate. They operate on implementation candidates and can supply regression examples for future preparations.

**Exit test.** Script a weak author, an escaping permanent-error example and a corrected author. Assert the second attempt catches all retained faults. Exercise repeated gaps, fabricated citations, malformed output, cancellation and attempted test weakening. Confirm the original checkout and control remain unchanged.

### 5. Ship the CLI and a replayable example

Expose the library API and test it alongside the CLI. Install the built tarball into a clean temporary project outside the checkout with no skills installed. Run both entry points against the same scripted proposals. Compare normalized claims, outcomes, diagnostics and protected files, excluding volatile paths, timestamps and run IDs. Confirm that prompt modules load and neither path depends on repository files.

Register `src/cli/prepare.ts` in [index.ts](../../src/cli/index.ts). Add `examples/prepare-retry/` with a local issue, source evidence, trusted adapter, working control and separate mock scripts for authoring, challenge and implementation. Document artifact review, environment assumptions, failure recovery and the exact scope of a ready verdict.

Add a built-CLI test under `test/acceptance/` that runs preparation from another working directory, parses JSON, independently verifies the published spec and runs it with the mock implementation driver. Confirm the candidate passes replay and the source stays unchanged. Include a negative CLI case that names the escaped fault, exits 1 and publishes no runnable spec. Verify exit 2 for harness failures.

Run `npm run typecheck`, `npm test`, `npm run test:acceptance` (includes build), then the existing offline mock smoke test. Run coverage and mutation gates before release. Keep the example credential-free.

### 6. Switch the interactive workflow after parity checks

1. Run the cases from PR 1 through the library and CLI. Compare the evidence, protected scope, human questions and stopping behavior with the reviewed expectations. A successful retry case must still expose the three distinct claims. An ambiguous cart policy must produce a question. A multi-feature request must stop before preparing an arbitrary slice.
2. Exercise the same cases in an agent session with the proposed skills. Confirm the agent reports the CLI verdict faithfully, explains missing evidence and never starts implementation from a preparation request. Keep this qualitative review separate from mock tests, which validate orchestration but cannot measure prompt quality.
3. Simplify `create-loop` for supported tasks. Check command availability through CLI help. For an older CLI or unsupported project, retain the manual authoring path and label its evidence clearly. Never bypass a failed preparation verdict through fallback. Keep `frame-checks` useful in a session with no CLI installed.
4. Update [project guidance](../../CLAUDE.md) and the skill examples. Coordinate the public instructions and downloadable skill pack with PRs 7 and 8. Preserve existing skill names and links during rollout.
5. Track remaining manual-only cases by stack, profile and evaluator type. Defer removal of `author-loop` until those cases have replacements, the compatibility guidance has shipped and downstream references have been migrated. Keep the existing skill available if any parity check fails.

**Exit test.** A fresh install can prepare without skills, an existing skill user can still author a supervised loop outside v1 scope, and neither workflow reports readiness for an escaped fault. Changes to the standalone framing rubric or packaged prompts must rerun the shared cases.

### 7. Update repository documentation and GitHub Pages

Use the same retry inputs, command lines, expected diagnostics and output paths as the built-CLI test in PR 5. Generate example reports from scripted runs, redact machine-specific values and check for drift in CI. Include both a successful preparation and an escaped permanent-error fault that blocks publication.

| Surface | Changes |
| --- | --- |
| [README](../../README.md) and [delegation guide](../../docs/delegation.md) | Give readers a quick start with the CLI alone and a conversational alternative. Explain where to get the example configuration, which files to review and why running the fix is a separate choice. Preserve existing inbound anchors. |
| [Contributing guide](../../CONTRIBUTING.md) | Explain where policy, prompts, schemas and skills live. Document how to refresh the shared cases and run package, workshop and Pages checks. |
| [Pages home](../../site/index.html) and [getting started](../../site/docs/getting-started.html) | Link to preparation, the manual path and the workshop. Show the supported CLI version and how to check availability. Label future commands as proposals only on the roadmap. |
| [Authoring](../../site/docs/authoring.html) | Make this the canonical preparation reference. Cover the trusted adapter, configuration, library API, evidence, claim-to-fault mapping, artifacts, exit codes, unsupported projects and review handoff. Keep the [Markdown stub](../../docs/authoring-loops.md) pointing to it. |
| [Trust](../../site/docs/trust.html), [debugging](../../site/docs/debugging.html) and [observing](../../site/docs/observing.html) | Explain preparation driver turns and costs, host command execution, control provenance, limits of validation and how to read each verdict. Walk through a missing control, an escaped fault and a broken runner. Distinguish preparation evidence from a run report. |
| [Roadmap](../../site/docs/roadmap.html) | Track the supported scope, remaining manual workflows and skill migration milestones. Update release status when the documented CLI is available. |

**Exit test.** Follow the quick start from a clean installation without skills. Verify every documented example command, exit code and artifact path against the built CLI. Check that users can reach both the workshop and manual authoring from the published navigation.

### 8. Teach preparation in the interactive workshop and verify the assembled site

Keep the [eight-lesson workshop](../../course/README.md) credential-free. Retain both assisted and manual paths with a shared draft and progress. Explain that assisted practice uses scripted proposals in the browser. Show where an optional skill helps in a real session and where the CLI takes over. No live model calls or host commands in the browser.

1. **Lessons 1–2.** Start from the retry report. Let learners inspect evidence and separate delay, permanent-error and retry-limit claims. Ask them to flag a requirement with no supporting evidence.
2. **Lessons 3–4.** Demonstrate the missing permanent-error assertion. Have learners identify which wrong implementation escaped, strengthen the check and rerun the controls. Show the transition from `needs-review` to `ready` and contrast it with a harness `error`.
3. **Lessons 5–7.** Separate preparation prompts and limits from implementation turns. Review protected files, scope, cost and the reason for stopping before a fix. Practice deciding when to refine a check and when to ask a product question.
4. **Lesson 8.** Keep the sustained-outage challenge. Include reproducible preparation inputs and a clearly labeled practice report in the download alongside the existing runnable loop. Give learners separate commands for preparing into a fresh directory, verifying, running and reviewing. Update the skill pack, copyable prompts and [course README](../../course/README.md) together.

Share browser-safe claim and verdict logic through the course's existing `@src` alias. Keep Node filesystem and driver imports out of the browser bundle. Extend [delegation tests](../../course/test/delegation.test.ts) and [parity tests](../../course/test/parity.test.ts) to cover both learning paths, preserved progress, extracted downloads and matching CLI outcomes for the same scripted inputs. Check that the pack includes every referenced skill while compatibility guidance remains in use.

**Exit test.** Run `npm --prefix course test` and `npm --prefix course run build` after installing root and course dependencies. Mirror the [Pages workflow](../../.github/workflows/pages.yml) in a non-deploying PR check. Assemble `site/` at the artifact root and `course/dist/` under `course/`. Serve beneath `/loop-generator/` and check links, anchors, assets, lesson deep links, navigation back to the guides and both ZIP downloads. Include changes to shared examples and documentation in the check's triggers. Keep production publishing in the existing Pages deployment workflow.

## Release decision

Ship the local command when the offline example can both recover from a weak test and refuse an unsupported product decision, the documented quick start succeeds, and the assembled site and workshop pass the parity and navigation checks. After deployment, smoke-test the public quick start, workshop links and downloads against the released version.

Before enabling unattended issue intake, replay a sample of historical bugs with the merged fixes hidden during preparation. Have maintainers compare the generated criteria with intended behavior. Track incorrect ready verdicts, missed requirements, accepted historical fixes, review reasons, elapsed time and cost. Investigate every false ready result before expanding scope.
