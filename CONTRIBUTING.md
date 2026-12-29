# Contributing to loop-generator

Use Node.js 26 for development. With nvm, run `nvm install` from the repository
root to use the version in `.nvmrc`. Then run `npm ci`.
CI tests Node.js 24 and 26. Keep CLI and library code compatible with Node.js
20 and newer, as specified by `package.json` and the build target.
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

## Cutting a release

Release Please updates one rolling PR from conventional commits on `master`.
When ready to release, review the version bump and changelog. A maintainer
with write access should select **Approve workflows to run** on the PR if
prompted. A new bot push can require fresh approval. Wait for CI and PR title
checks on the latest commit, then squash-merge with the generated title.

The release workflow tests and builds the merged commit, checks the tag,
manifest, package and CLI versions agree, and attaches the npm tarball before
publishing a GitHub prerelease. Verify the asset on the
[releases page](https://github.com/ShortStackEngineer/loop-generator/releases).
The workflow does not publish to the npm registry.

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
| `npm run mutation` | Run Stryker with a 70% mutation score threshold. Static mutants are ignored for speed; the nightly workflow shards the same config. |
| `npm run docs:check` | Verify generated `site/docs/*.html` pages and synced assets match `docs/*.md`. |

For documentation changes, edit the canonical Markdown files under `docs/` (internal
plans live under `docs/plans/`) and regenerate `site/docs/*.html` with `npm run docs:build`.

For workshop changes, follow the [course setup](./course/README.md).
The workshop has its own dependencies, tests and production build.

For a new backend, see [extending loop-generator](https://shortstackengineer.github.io/loop-generator/docs/getting-started.html#extending).
Run `node dist/cli/index.js verify-driver mock` to see the conformance
checks offline. Running them with a hosted driver can incur charges.
