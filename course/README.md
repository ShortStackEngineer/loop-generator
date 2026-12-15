# Build a trustworthy loop

[Open the workshop](https://shortstackengineer.github.io/loop-generator/course/)
or [read the delegation guide](../docs/delegation.md). The workshop takes about
35 minutes. Exercises run in your browser without an API key.

Start with **Delegate with skills** by default. Switch to **Build it yourself** in any lesson.
Both paths share a draft, progress, challenge and download. In the assisted
path, inspect scripted proposals, challenge weak assumptions and accept
revisions. The evidence comes from the workshop checks. No prompt leaves
the browser. Expand **Try this with your agent** to download the skill pack and copy a prompt.
[Set up the project skills](../README.md#start-with-a-conversation)
to work with a real assistant.

One retry client carries through eight lessons.

1. **Your first loop** — discover why a broken client passes a count-only test.
2. **Define done** — set the expected delays and compare two implementations.
3. **Break your checks** — expose hard-coded timing and a permanent-error regression.
4. **Verify your checks** — combine a working control with faulty fixtures.
5. **Help the agent** — edit the task and compare first-turn and retry prompts.
6. **Delegate responsibly** — set the profile, edit scope and protected inputs.
7. **Know when to stop** — distinguish idle runs, repeated states and blockers.
8. **Earn your green** — repair the contract for a sustained outage. Pass the
   challenge to download your spec, checks, fixtures and a scripted mock fix.

**Optional lesson 9 · [Break a passing solution](https://shortstackengineer.github.io/loop-generator/course/#/challenge)**
takes another six minutes. Distinguish the first error from the last,
replay a repair and validate a promoted regression. This separate exercise
leaves the eight-lesson draft and download intact. Its ZIP includes the
[offline example](../examples/retry-challenge/README.md) and a strengthened
version. Use each folder’s README to run it locally.

Exercises determine completion. Optional quizzes and playgrounds let you
explore further. Your draft and progress stay in browser storage. Resetting
clears this workshop's draft. A direct link to a later lesson offers a way to
load its prerequisites without marking prior exercises complete.

## Run from a checkout

With Node 20 or newer, run these commands at the repository root.

```bash
npm ci
npm ci --prefix course
npm --prefix course run dev
npm --prefix course run build
npm --prefix course test
```

The root provides the CLI, shared engine dependencies and Vitest. Pages serves
the production bundle at `/course/` next to `/docs/`. The development server
links to the published guides.

## Use the download

Build and link this branch's CLI with `npm run build && npm link` at the repo
root. Extract the ZIP and run these commands inside `my-first-loop/`.

```bash
loopgen verify task.loop.yaml
loopgen run task.loop.yaml --report run.loop.report.json
loopgen review run.loop.report.json
```

The browser executes the same retry implementations and fake-clock checks as
the ZIP. It shares the engine's criteria, baseline classification, prompt
assembly, validation outcomes, guard decisions and progress detection.
Filesystem activity, clock time and driver edits are simulated. The CLI
executes trusted commands and replays the patch in a separate project copy.
It retains host permissions.

The [parity suite](./test/parity.test.ts) extracts a generated ZIP, runs its
spec through the engine and compares outcomes, prompts, fixture evidence,
tamper detection and stop conditions with the browser model.
