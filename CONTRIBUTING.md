# Contributing to loop-generator

Use Node.js 20 or newer. From the repository root, run `npm ci`.
The CLI and tests work offline after installation. You can develop against
the scripted mock driver without a provider account.

## Development

```bash
npm run dev -- --help
npm run typecheck
npm test
npm run build
node dist/cli/index.js run examples/building-blocks/mock-demo.loop.yaml
```

Use `npm run loopgen -- <args>` to run the CLI from source.
The [retry walkthrough](./README.md#try-it-locally) exercises verification,
an autonomous mock run and report review.

## Changing preparation

Keep executable rules in `src/prepare/`, role instructions and response
contracts in `src/prepare/prompts/`, and conversational guidance in
`.agents/skills/`. Bump the affected prompt revision when its contract
changes. Update the reviewed scenarios under `test/fixtures/prepare/` and
the scripted role responses under `examples/prepare-retry/` together.
Check that the tarball still works without an installed skill pack.

```sh
npm run test:acceptance
node scripts/prepare-examples.mjs --write
node scripts/prepare-examples.mjs
npm ci --prefix course
npm --prefix course test
npm --prefix course run build
```

Review both generated Pages summaries under `site/examples/` before committing.
The summary generator omits local paths and run IDs. The
[workshop setup](./course/README.md) covers testing the assembled site.

## Additional checks

| Command | What it checks |
| --- | --- |
| `npm run test:acceptance` | Build and test the CLI end to end. |
| `npm run coverage` | Check 85% coverage for lines, functions and statements and 80% for branches. |
| `npm run mutation` | Run Stryker with a 70% mutation score threshold. |
| `npm run docs:check` | Verify generated `site/docs/*.html` pages and synced assets match `docs/*.md`. |

For documentation changes, edit the canonical Markdown files under `docs/` (internal
plans live under `docs/plans/`) and regenerate `site/docs/*.html` with `npm run docs:build`.

For workshop changes, follow the [course setup](./course/README.md).
The workshop has its own dependencies, tests and production build.

For a new backend, see [extending loop-generator](https://shortstackengineer.github.io/loop-generator/docs/getting-started.html#extending).
Run `node dist/cli/index.js verify-driver mock` to see the conformance
checks offline. Running them with a hosted driver can incur charges.
