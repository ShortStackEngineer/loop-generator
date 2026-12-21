# Roadmap

Does a loop help maintainers catch more broken fixes, and what does that extra assurance cost? Our next milestone is a public comparison on real bugs. In parallel, we're making it easier to try the tool and understand a run report.

The [offline calendar demo](./getting-started.md#run-the-offline-calendar-demo) uses scripted agents to reproduce a missed bug. In the [coaching portal experiment](../test-runs/leadership-coaching-portal-v2/README.md), a real agent passed all ten slices on its first attempt. Neither experiment tells us how often a loop improves a fix. We have no fixed release dates.

<!-- id: tier1 -->
## What’s next

### Test the approach on real bugs

We'll select 10–20 historical bugs across several repositories before running the pilot. For each bug, we'll start from the same revision, withhold the original fix and independent grading tests, and compare four ways of working.

1. Let the agent use its normal workflow, including tests and retries.
2. Run the same agent with Loop Generator and the same starting checks.
3. [Validate the checks](./check-validation.md) against working and broken examples, repair weak checks, and repeat.
4. Keep the validated checks and add a [challenger](./adversarial-falsification.md) to look for missed bugs.

We'll match model versions, task instructions, permissions and total budgets, including challenger work. We'll repeat runs where possible and ask maintainers to review patches without knowing which workflow produced them.

| Question | What we'll publish |
| --- | --- |
| How often was a passing fix broken? | Of the fixes reported as passing, how many failed independent acceptance or regression tests |
| Would a maintainer merge it? | Accepted fixes out of all attempts, including runs that produced no patch |
| What did the challenger contribute? | Confirmed new bugs per challenged fix, invalid probes and inconclusive results |
| Was it worth the effort? | Check authoring and validation time, agent fees and elapsed time, review minutes and manual repairs |

We'll publish the setup and every outcome, including failed runs, budget overruns and missing usage data. A correct first attempt counts as a success.

### Make the first run easier to understand

- Start in the [browser workshop](https://shortstackengineer.github.io/loop-generator/course/) or run the scripted calendar demo. Make the driver, workspace and limits visible when reviewing a result.
- Guide new projects through [supervised setup](./delegation.md#design-the-check). Help authors point generated specs at the right project and diagnose missing or already-passing checks. Keep challenges optional.
- Test installation from a release package in a clean project, then publish to npm with a verified quick start.

## After the pilot

### Review the work before another attempt

Pause before the agent tries again. See what changed, which checks failed, and how much you've spent if the driver reports costs. Choose whether to continue, give the agent more guidance, or stop. We want the same choices in the terminal and in apps that use the library. The original checks stay protected.

<!-- id: prepare -->
### Turn more bug reports into checks

Today, [`loopgen prepare`](./authoring-loops.md#experimental-prepare-a-contract-from-an-issue-loopgen-prepare) can turn a bug report about a Node.js retry client into checks you can review. Next, we'll try a different kind of bug, then work toward using your project's existing tests and letting you supervise the fix in your own working directory.

### Turn a challenger's discovery into a regression test

In the calendar demo, the challenger switches from Monday to Tuesday and back to Monday. A late reply makes a booked slot look free again. [`loopgen promote`](./promote.md) can save that sequence as a test. For autonomous runs, you still have to add the test to your [checks file](./check-validation.md) and supply working and broken examples.

We want to guide you through those steps and show that the saved test catches the old bug and passes on the fix before you rely on it.

### Write your own check

We'll turn the [custom evaluator example](./getting-started.md#write-a-custom-evaluator) into a complete offline walkthrough. Register a check, watch it fail, see the feedback the agent gets, and run it again after the fix. Then swap in a rule from your own project.

<!-- id: tier2 -->
## What we're exploring

- **Make reports easier to review.** Put the original request, the changes, what passed, what remains uncertain, and the next decision together in [`loopgen review`](./delegation.md#review-recover-and-promote).
- **Inspect prompts when needed.** Let authors opt in to recording worker and challenger prompts, redact sensitive content and review it before sharing.
- **Plan a larger change from the command line.** Bring the [`frame-app` skill](../.agents/skills/frame-app/SKILL.md) into the CLI so you can split a feature into independently testable tasks and see which ones need to happen first.
- **Help explain a failed run.** Bring the [`debug-loop` skill](../.agents/skills/debug-loop/SKILL.md) into the CLI. Use the saved report to show where things first went wrong and what to try before paying for another attempt.
- **Start from a GitHub issue.** Prepare checks directly from an issue. Before automating this step, use past bugs to learn when the tool needs to stop and ask for a human decision.

<!-- id: deferred -->
## What can wait

- **Built-in coverage checks.** The [`experiment` evaluator](../examples/patterns/osmani-harness/verify.loop.yaml) can already enforce a coverage target. Revisit this if teams need more detail, such as which changed lines have no tests.
- **Specialized checks for code structure, logs, and events.** Try a command or a custom check first. Look for recurring needs that are hard to meet with either.
- **Replay an attempt with a different prompt.** First see how often people still need to rewind after they can step in between attempts.
- **Automatically discover third-party drivers.** You can already [register and test a driver](./getting-started.md#add-a-new-driver-and-test-conformance) in the library. Revisit automatic loading when teams regularly share drivers across projects.

<!-- id: not-solving -->
## Where you still need judgment

A passing test can check the wrong behavior. An agent can hard-code an answer, lose track of earlier decisions, or miss a dependency during a large refactor. And a test can't tell you whether a design feels right to use.

You still decide what matters, which cases are missing, and whether to accept the change. See [when a loop fits](./authoring-loops.md#when-a-loop-fits-and-when-it-doesnt).
