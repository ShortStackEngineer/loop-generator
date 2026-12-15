# Which error survives an outage?

Use Node 20+ and a matching loopgen CLI. From a repository checkout run
`npm run build && npm link` at the root, then `cd examples/retry-challenge`
and `node setup.mjs target && cd target`. Choose a fresh directory each time.
**Workshop ZIP users** can start directly in the extracted folder containing
`task.loop.yaml`. Everything runs offline. Inspect scripts before running them
because workspace copies retain host permissions.

## Find the gap

```sh
loopgen verify task.loop.yaml
loopgen run task.loop.yaml --report run.json
loopgen review run.json
```

The original client waits 100 ms three times. The first mock edit fixes the
delays but saves the first error. The primary check reuses one error across
attempts, so that edit passes. Read `challenge.rounds` in run.json. The
verifier supplies distinct errors. Round 0 captures a probe rejecting the
first error with exit 10. The worker fixes the client, the engine replays
the captured probe, then a fresh verifier round exits 0. An unexpected
exit instead makes verification inconclusive.

## Keep the evidence

Read round 0's command and artifact. Preview the destination and guard.
Both probe locations are two levels below the workspace root so the
relative imports still work.

```sh
loopgen promote run.json --round 0 --name last --to app/test --spec task.loop.yaml --dry-run
loopgen promote run.json --round 0 --name last --to app/test --spec task.loop.yaml
```

Inspect the new evaluator in task.loop.yaml. Autonomous runs require the
same alias, command and timeout in checks.yaml. Review and run the
example-specific binding script once. It copies the promoted probe to each
fixture and maps the last-error claim to the saved first-error client.
The original constant-delay client already propagates the right error,
so this regression passes at baseline.

```sh
node bind.mjs
loopgen verify task.loop.yaml
loopgen run task.loop.yaml --report strengthened.json
loopgen review strengthened.json
```

Look for `first` caught in `checkValidation.counterexamples`. In iteration 0
the original check passes and `promoted-last-r0` fails. Only the fixed client
reaches the verifier this time. The source app stays unchanged throughout
worker turns. Inspect the candidate directories listed in both reports.
