# Roadmap

When a coding agent says it fixed a bug, how do you decide whether to accept the change? We want to make it easier to check the agent's work, step in when it needs help, and keep the tests that catch mistakes.

These are our priorities, with no fixed release dates. To see what works today, [try the offline calendar demo](./getting-started.md#run-the-offline-calendar-demo).

<!-- id: tier1 -->
## What’s next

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

### Test the approach on real bugs

We'll give the same agent past bug reports without showing it the original fixes. First it will work on its own, then in a loop. We'll repeat the comparison after [testing the checks](./check-validation.md) against known bugs and again with a second agent [challenging the fix](./adversarial-falsification.md).

We'll ask maintainers which fixes they would accept and publish the results. How often did a broken fix pass? Which requirements did the agent miss? Did it break anything else? How much did each approach cost in agent time, fees, and human review?

<!-- id: tier2 -->
## What we're exploring

- **Make reports easier to review.** Put the original request, the changes, what passed, what remains uncertain, and the next decision together in [`loopgen review`](./delegation.md#review-recover-and-promote).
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
