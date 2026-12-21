# Save caught bugs as regression tests (`loopgen promote`)

Every failing test case a [challenger agent](./adversarial-falsification.md) catches can make your test suite permanently stronger. `loopgen promote` turns a saved failing case (`status: "falsified"`) into a permanent regression file — and with `--spec`, wires it straight into your `.loop.yaml` as a protected check so the same bug can never come back.

It reads either a saved run report (`loopgen run --report`) or a challenge packet (`.loopgen/challenge.json`). A round is promotable when `status` is `falsified` and `artifacts` is non-empty.

```bash
npm run loopgen -- promote run.report.json --spec task.loop.yaml
npm run loopgen -- promote .loopgen/challenge.json --round 0 --name abs-sum --dry-run --json
```

*(After `npm run build && npm link`, you can invoke `loopgen promote` directly.)*

## Options

| Flag | Default | Effect |
| --- | --- | --- |
| `--to <dir>` | `test/promoted` | Directory that receives the saved regression files |
| `--round <n>` | all promotable rounds | Keep only the failing round at zero-based index `n`. The first round is `0`. |
| `--spec <file>` | none | Append or replace a guarded `command` check in the `.loop.yaml` |
| `--name <slug>` | sanitized `report.spec` | Prefix for the destination directory and check alias |
| `--force` | off | Overwrite destination files and replace an existing alias |
| `--dry-run` | off | Print the plan without creating or modifying files |
| `--json` | off | Print a `PromotionReport` JSON document on stdout |

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Saved, or a dry run found no conflicts |
| `1` | A destination file or check alias already exists. Nothing was written — re-run with `--force`. |
| `2` | Invalid input or I/O failure: missing or corrupt JSON, no promotable round, unknown or non-falsified `--round`, unsafe artifact path, invalid `--spec`, or a write error |

Conflicts are checked before any write. A failed write cleans up files created in that call and restores any overwritten bytes. The spec is updated only after all regression files succeed, using a same-directory temp file and atomic `rename`.

Errors go to stderr. `--json` writes only the report to stdout.

## Layout and the new check

The slug is `name`, or else `report.spec`, sanitized to lowercase `[a-z0-9-]+` (invalid characters collapse to `-`, edge dashes are trimmed, empty becomes `promoted`).

For each captured file, a leading `.loopgen/challenges/` or `.loopgen/` prefix is stripped and the file is written to:

```text
<to>/<slug>-round-<r>/<subpath>
```

Artifact paths must be clean workspace-relative paths (`isCleanWorkspaceRelativePath`): no `..`, no absolute paths, no empty segments. Unsafe paths fail with exit `2` and write nothing.

With `--spec`, each promoted round appends a protected check:

```yaml
- uses: command
  as: promoted-<slug>-r<r>
  options:
    command: <round command with each artifact path rewritten>
    timeoutMs: <round.timeoutMs>
  guard:
    - <workspace-relative promoted path>
```

Paths in `command` and `guard` are relative to `workspace.dir`, and `--to` must land inside that workspace. `--force` replaces an existing check with the same `as` alias; otherwise an alias collision exits `1`.

> [!NOTE]
> **Using `profile: autonomous`?** Autonomous runs require every check in `.loop.yaml` to be covered by `checkValidation.manifest`. After running `promote --spec`, add the new promoted check (with known-good and broken fixtures) to your `.checks.yaml` manifest before running `loopgen verify`.

## Library

```ts
import {
  loadPromotableReport,
  planPromotion,
  applyPromotion,
  promoteFromReportFile,
} from "loop-generator";

const report = promoteFromReportFile("run.report.json", {
  to: "test/promoted",
  specFile: "task.loop.yaml",
  dryRun: true,
});
```

- `loadPromotableReport(file)` validates the JSON with Zod and rejects unsafe artifact paths (`PromotionInputError`).
- `planPromotion(report, options)` computes destination files and checks without writing.
- `applyPromotion(plan, options)` verifies conflicts (`PromotionConflictError`), honors `dryRun`, and writes.
- `promoteFromReportFile(file, options)` runs all three steps.

`PromotionReport` is `{ source, dryRun, promotedRounds, files, evaluators, specUpdated }`.
