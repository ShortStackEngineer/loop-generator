import type { Command } from "commander";
import {
  promoteFromReportFile,
  PromotionConflictError,
  PromotionInputError,
  type PromotionReport,
} from "../promote";

interface PromoteFlags {
  to?: string;
  round?: string;
  spec?: string;
  name?: string;
  force?: boolean;
  dryRun?: boolean;
  json?: boolean;
}

function parseRoundFlag(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value)) {
    throw new PromotionInputError(`Invalid --round "${value}": expected a non-negative integer`);
  }
  const round = Number(value);
  if (!Number.isSafeInteger(round)) {
    throw new PromotionInputError(`Invalid --round "${value}": expected a non-negative integer`);
  }
  return round;
}

export function formatPromotionReport(report: PromotionReport): string {
  const lines = [
    report.dryRun ? "Dry run — no files written" : "Promoted counterexamples",
    `source: ${report.source || "(none)"}`,
    `round indices (zero-based): ${report.promotedRounds.length ? report.promotedRounds.join(", ") : "(none)"}`,
    `spec updated: ${report.specUpdated ? "yes" : "no"}`,
    "",
    "files:",
  ];
  if (report.files.length === 0) lines.push("  (none)");
  for (const file of report.files) {
    lines.push(`  round ${file.round}: ${file.originalPath} -> ${file.targetPath}`);
  }
  if (report.evaluators.length > 0) {
    lines.push("", "evaluators:");
    for (const evaluator of report.evaluators) {
      lines.push(`  ${evaluator.alias} (round ${evaluator.round})`);
      lines.push(`    command: ${evaluator.command}`);
      lines.push(`    guard: ${evaluator.guard.join(", ") || "(none)"}`);
    }
  }
  return lines.join("\n");
}

export function registerPromote(program: Command): void {
  program
    .command("promote <report>")
    .description(
      "Turn falsified counterexamples from a run report or .loopgen/challenge.json into permanent guarded checks.",
    )
    .option("--to <dir>", "destination directory for promoted files", "test/promoted")
    .option("--round <n>", "promote a zero-based round index (default: all falsified rounds with artifacts)")
    .option("--spec <file>", "wire a guarded command evaluator into this .loop.yaml for each promoted round")
    .option("--name <slug>", "slug prefix (default: sanitized report spec name)")
    .option("--force", "overwrite destination files and replace existing evaluator aliases")
    .option("--dry-run", "validate and print the plan without writing files or creating directories")
    .option("--json", "print the PromotionReport as JSON")
    .action((reportPath: string, flags: PromoteFlags) => {
      try {
        const report = promoteFromReportFile(reportPath, {
          to: flags.to,
          round: parseRoundFlag(flags.round),
          specFile: flags.spec,
          name: flags.name,
          force: flags.force === true,
          dryRun: flags.dryRun === true,
          cwd: process.cwd(),
        });
        if (flags.json) console.log(JSON.stringify(report, null, 2));
        else console.log(formatPromotionReport(report));
      } catch (err) {
        console.error(err instanceof Error ? err.message : String(err));
        process.exitCode = err instanceof PromotionConflictError ? 1 : 2;
      }
    });
}
