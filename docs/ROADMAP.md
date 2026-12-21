# Roadmap

The through-line: `loop-generator`'s differentiator is **verifiable outcomes** — the checks are the contract, backed by layered false-positive defenses. The roadmap protects and strengthens that differentiator first, then improves feedback quality, usability, and ecosystem ergonomics.

Status legend: <span class="pill green">planned</span> (agreed, not started) · <span class="pill amber">exploring</span> (needs design) · <span class="pill red">deferred</span> (revisit later). Shipped capabilities move off this page and into the guides.

<!-- id: tier1 -->
## Tier 1 — near-term, high leverage

No open Tier 1 items right now. Recent high-leverage additions — non-Git content-hash change detection, structured feedback propagation across drivers, testing checks up front (`validate-checks` / `checkValidation.manifest`), challenging a passing run (`challenge:`), and saving caught bugs as regression tests (`loopgen promote`) — have all shipped and are documented in [Why the green is earned](./lint-and-trust.md).

<!-- id: tier2 -->
## Tier 2 — needs design

### Human-in-the-loop controls <span class="pill amber">exploring</span>

Today `onIteration` cannot pause or abort a run mid-loop; cancellation relies on an external `AbortSignal`. Planned: an interactive review/step mode (show diff + evaluator output, wait for continue, edit, or abort) and an iteration hook that can return continue vs. abort. This is the largest usability gap for high-stakes or expensive runs.

### Native coverage evaluator & custom-evaluator recipe <span class="pill amber">exploring</span>

Two built-in evaluators ship today (`command` and `experiment`). Next up is a native coverage evaluator paired with a copy-pasteable custom-evaluator recipe — the recipe matters more than any single built-in primitive.

<!-- id: prepare -->
## Preparation scope <span class="pill amber">exploring</span>

The [retry contract adapter](./authoring-loops.md#experimental-prepare-a-contract-from-an-issue-loopgen-prepare) is the first supported `loopgen prepare` workflow. Manual authoring and the standalone skills remain the recommended path for supervised loops, other stacks, and custom checks until preparation covers them cleanly. Multi-feature planning, general diagnosis, and live issue intake remain proposals.

<!-- id: deferred -->
## Deferred / not planned

- **AST-query and log/event-assertion evaluators** — large and speculative; `command` plus custom evaluators already handle most needs. Let the custom-evaluator recipe prove demand first.
- **"Replay last iteration with an edited prompt"** — niche; interactive pause/step covers most of the same value.
- **External third-party driver plugin discovery** — the conformance harness is already exported (`loop-generator/testing`) and documented for extenders. A growth play rather than a correctness one; revisit after Tier 2.

<!-- id: not-solving -->
## What we are not trying to solve

Some failure modes are inherent to agentic loops — no harness eliminates them, though the [trust guards](./lint-and-trust.md) make them visible: weak or mis-specified checks, metric gaming on surface assertions, context drift across long runs, subjective design quality, and underlying LLM unreliability on large novel refactors. See [When a loop fits](./authoring-loops.md#when-a-loop-fits-and-when-it-doesnt) for how to decide which work belongs in a loop.
