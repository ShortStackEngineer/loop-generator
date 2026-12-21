# Failure-to-permanent-check pipeline (`loopgen promote`): Slice 2

Slice 1 captures reproducible counterexample artifacts (`LoopReport.challenge.rounds[i].artifacts`) when an adversarial verifier falsifies a candidate. Slice 2 closes the compounding loop: **`loopgen promote <report>`** deterministically graduates captured counterexamples into permanent guarded regression files and (optionally) wires them into a `.loop.yaml` spec.

## CLI contract

```bash
loopgen promote <report> [options]
  --to <dir>        Destination directory for promoted files (default: "test/promoted")
  --round <n>       Promote only falsified round <n> (default: all falsified rounds with artifacts)
  --spec <file>     Optional .loop.yaml to wire promoted evaluator(s) into
  --name <slug>     Optional slug prefix (default: sanitized report.spec name)
  --force           Allow overwriting existing destination files / updating existing evaluator aliases
  --dry-run         Compute plan and print output without writing any files or creating directories
  --json            Print structured JSON PromotionReport to stdout
```

### Exit codes

- `0`: promoted successfully (or `--dry-run` planned with no conflicts)
- `1`: conflict — a destination file already exists or a `--spec` evaluator alias collides without `--force` (no partial writes!)
- `2`: invalid input or I/O error — missing/corrupt report JSON, no promotable falsified rounds with artifacts, unknown/non-falsified `--round`, unsafe artifact path (`..`, absolute path, etc.), invalid `--spec`, or write failure

## Deterministic mapping & safety rules

1. **Accepted inputs:** Accepts either a saved `LoopReport` JSON (`loopgen run --report`) or a `ChallengePacket` JSON (`.loopgen/challenge.json`), as long as `challenge.rounds` contains at least one round with `status === "falsified"` and `artifacts.length > 0`.
2. **Artifact path safety:** Every `artifact.path` must pass `isCleanWorkspaceRelativePath`. Reject path traversal (`..`), absolute paths, or empty paths with exit `2` before writing anything.
3. **Deterministic destination layout:**
   - Sanitize `slug` from `--name` (or `report.spec`, falling back to `"promoted"`) to lowercase `[a-z0-9-]+`.
   - For each artifact in selected round `r`, strip a leading `.loopgen/challenges/` (or `.loopgen/`) prefix when present; otherwise keep `artifact.path`.
   - Write to `<to>/<slug>-round-<r>/<subpath>` (POSIX-normalized relative path in the report).
4. **Conflict detection before writes:** Check all planned destination file paths (and `--spec` alias collisions) *before* writing anything. If any conflict exists without `--force`, fail with exit `1` and leave the filesystem untouched.
5. **Atomic `--dry-run`:** Under `--dry-run`, make zero filesystem writes (do not create `--to`). Still run all validation and conflict checks so `--dry-run` catches conflicts and bad inputs accurately.
6. **Optional `--spec <file>` wiring:**
   - Parse and validate `<file>` with `loadSpecFile` / `parseSpec`.
   - Resolve promoted file paths relative to the spec's workspace (`resolveWorkspaceDir(spec, baseDir)`).
   - For each promoted round `r`, add a `command` evaluator:
     - `uses: "command"`
     - `as: "promoted-<slug>-r<r>"`
     - `options: { command: <round.command with each original artifact.path replaced by its new workspace-relative promoted path>, timeoutMs: round.timeoutMs }`
     - `guard: [ ...promoted workspace-relative file paths... ]`
   - Re-validate the modified spec with `parseSpec` before atomically writing `<file>` (temp file + rename).
7. **JSON output (`--json`):**
   ```json
   {
     "source": "<report path>",
     "dryRun": false,
     "promotedRounds": [0],
     "files": [{ "round": 0, "originalPath": ".loopgen/challenges/probe.cjs", "targetPath": "..." }],
     "evaluators": [{ "round": 0, "alias": "promoted-abs-sum-r0", "command": "...", "guard": ["..."] }],
     "specUpdated": true
   }
   ```

## Public library API (`src/promote/` exported from `src/index.ts`)

- `loadPromotableReport(file)` — reads & validates a `LoopReport` or `ChallengePacket` JSON file
- `planPromotion(report, options)` — pure planner returning `PromotionPlan`
- `applyPromotion(plan, options)` — validates conflicts, writes files + optional spec atomically, returns `PromotionReport`
- `promoteFromReportFile(file, options)` — end-to-end helper

## Follow-up notes

- Built on top of post-green adversarial falsification (`LoopReport.challenge` and `.loopgen/challenge.json`).
- Supports promoting counterexamples from both `falsified` and `falsified -> retry -> success` runs, wiring guarded `command` evaluators atomically into `.loop.yaml`.
