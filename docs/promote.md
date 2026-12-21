# Promote counterexamples (`loopgen promote`)

`loopgen promote` turns a falsified [adversarial counterexample](./adversarial-falsification.md) into a permanent regression file. Pass `--spec` to also append a guarded `command` evaluator to a `.loop.yaml`.

It reads either a saved run report (`loopgen run --report`) or a challenge packet (`.loopgen/challenge.json`). A round is promotable when `status` is `falsified` and `artifacts` is non-empty.

```bash
npm run loopgen -- promote run.report.json --spec task.loop.yaml
npm run loopgen -- promote .loopgen/challenge.json --round 0 --name abs-sum --dry-run --json
```

*(After `npm run build && npm link`, you can invoke `loopgen promote` directly.)*

## Options

| Flag | Default | Effect |
| --- | --- | --- |
| `--to <dir>` | `test/promoted` | Directory that receives promoted files |
| `--round <n>` | all promotable rounds | Promote only falsified round `n` |
| `--spec <file>` | none | Append or replace a guarded command evaluator |
| `--name <slug>` | sanitized `report.spec` | Prefix of the destination directory and alias |
| `--force` | off | Overwrite destination files and replace an existing alias |
| `--dry-run` | off | Print the plan; create nothing and write nothing |
| `--json` | off | Print a `PromotionReport` JSON document on stdout |

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Promoted, or a dry run found no conflicts |
| 1 | A destination file or evaluator alias already exists. Nothing was written. Re-run with `--force`. |
| 2 | Invalid input or I/O failure: missing or corrupt JSON, no promotable round, unknown or non-falsified `--round`, unsafe artifact path, invalid `--spec`, or a write error |

Conflicts are checked before any write. A failed write removes files that same call created and restores bytes it overwrote. The spec is replaced only after those files succeed, via a temp file in the same directory and `rename`.

Errors go to stderr. `--json` writes only the report to stdout.

## Layout and the new check

The slug is `name`, or else `report.spec`, sanitized to lowercase `[a-z0-9-]+` (invalid characters collapse to `-`, edge dashes are trimmed, empty becomes `promoted`).

For each artifact, a leading `.loopgen/challenges/` or `.loopgen/` prefix is removed. The file is written to:

```text
<to>/<slug>-round-<r>/<subpath>
```

Artifact paths must be clean workspace-relative paths (`isCleanWorkspaceRelativePath`): no `..`, no absolute path, no empty segments. Unsafe paths fail with exit 2 and create nothing.

With `--spec`, each promoted round adds:

```yaml
- uses: command
  as: promoted-<slug>-r<r>
  options:
    command: <round command with each artifact path rewritten>
    timeoutMs: <round.timeoutMs>
  guard:
    - <workspace-relative promoted path>
```

Paths in `command` and `guard` are relative to the spec workspace (`workspace.dir`). `--to` must land inside that workspace. `--force` replaces an evaluator with the same `as`; otherwise an alias collision is exit 1.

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
- `planPromotion(report, options)` chooses files and evaluators without writing.
- `applyPromotion(plan, options)` checks conflicts (`PromotionConflictError`), honors `dryRun`, and writes.
- `promoteFromReportFile(file, options)` runs all three.

`PromotionReport` is `{ source, dryRun, promotedRounds, files, evaluators, specUpdated }`.
