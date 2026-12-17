# Prepare the retry contract

Use Node 20+ and a build that lists `prepare` under `loopgen --help`.
Run from this directory with a fresh output path outside source and control.

```sh
loopgen prepare issue.md --config prepare.yaml --out prepared --json
loopgen verify prepared/task.loop.yaml --json
```

The first check counts permanent failures but misses an unnecessary wait. The
challenger inserts that wait in a copy of the control. The second proposal
requires zero waits. Open `prepared/readiness.json` to compare the rounds.
Set `author.maxRefinements` to 0 in a copy of the YAML beside the original
and use another output directory to see the gap stop preparation.

The mock drivers write scripted JSON answers and a known implementation.
No API key or skills are required. Review the spec, the three protected cases
and the limits of fake-clock evidence before separately trying the fix.

```sh
loopgen run prepared/task.loop.yaml --report run.json
loopgen review run.json
```

The implementation runs in a fresh candidate. Inspect its reported path.
The original client stays unchanged. Only use trusted controls, drivers and
commands in a disposable environment. Copies do not sandbox host access.
