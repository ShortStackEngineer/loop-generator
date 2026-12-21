import { writeFileSync } from "node:fs";
import path from "node:path";
import type { Command } from "commander";
import { loadSpecFile } from "../core/spec";
import { LoopEngine, type IterationReport, type LoopReport } from "../core/engine";
import { createDefaultRegistries, createDriverRegistry } from "../registry";
import { createLogger, type LogLevel } from "../core/logger";
import { createTraceRecorder, jsonlFileSink } from "../observability/recorder";
import { applyDriverOverride, validateDriverName } from "../core/driver-override";

interface RunFlags {
  base?: string;
  maxIterations?: string;
  report?: string;
  trace?: string;
  logLevel?: LogLevel;
  skipPreflight?: boolean;
  baseline?: boolean;
  strictBaseline?: boolean;
  skipBaseline?: boolean;
  driver?: string;
}

function firstLine(text: string | undefined): string {
  if (!text) return "(no detail)";
  return text.split("\n").map((l) => l.trim()).find(Boolean) ?? "(no detail)";
}

/** First line, length-capped — full text always lives in the JSON report. */
function clip(text: string | undefined, max = 180): string {
  const line = firstLine(text).replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

function indent(text: string, pad: string): string {
  return text
    .split("\n")
    .map((l) => pad + l)
    .join("\n");
}

function dedupe(items: string[]): string[] {
  return [...new Set(items)];
}

/** Terse one-line agent status: stop reason + tokens/turns/cost, never the raw log dump. */
export function shortAgent(it: IterationReport): string {
  const a = it.agent;
  const u = a.usage;
  const meta: string[] = [];
  if (u?.inputTokens || u?.outputTokens) meta.push(`${u?.inputTokens ?? 0} in / ${u?.outputTokens ?? 0} out tok`);
  if (u?.turns) meta.push(`${u.turns}t`);
  if (typeof u?.costUsd === "number") meta.push(`$${u.costUsd.toFixed(2)}`);
  const metaStr = meta.length ? ` (${meta.join(", ")})` : "";
  if (!a.ok) return `agent ✗ ${a.stopReason ?? "error"}${metaStr}`;
  if (a.stopReason && a.stopReason !== "completed") return `agent ${a.stopReason}${metaStr}`;
  return `agent ok${metaStr}`;
}

function formatIteration(it: IterationReport): string {
  const checks = it.evaluations
    .map((e) => `${e.passed ? "✓" : "✗"} ${e.name}${typeof e.score === "number" ? `=${e.score}` : ""}`)
    .join(" ");
  let changed = "";
  if (it.changed === false) changed = " · no file changes";
  else if (it.changedFiles?.length) changed = ` · ${it.changedFiles.length} file(s)`;

  const lines = [
    `  iter ${it.iteration + 1}: ${it.satisfied ? "PASS" : "retry"} — ${shortAgent(it)} — ${checks || "(no checks)"}${changed}`,
  ];
  if (!it.agent.ok && it.agent.error) lines.push(`         error: ${clip(it.agent.error)}`);
  if (it.agent.ok && it.agent.summary) lines.push(`         summary: ${clip(it.agent.summary)}`);
  for (const w of it.warnings) lines.push(`         ⚠ ${w}`);
  return lines.join("\n");
}

export function formatReport(report: LoopReport): string {
  const lines: string[] = [];
  const mark = report.success ? "✓ SUCCESS" : "✗ FAILED";
  lines.push(`\n${mark} — ${report.spec}`);
  const roles: string[] = [];
  for (const role of ["worker", "challenger"] as const) {
    const driver = report.drivers?.[role];
    if (driver?.uses) roles.push(`${role}: ${driver.uses}${driver.scripted ? " (scripted)" : ""}`);
  }
  if (roles.length) lines.push(`Configured drivers — ${roles.join(", ")}`);
  lines.push(`outcome: ${report.outcome} — ${report.reason}`);
  if (report.challenge) {
    const n = report.challenge.rounds.length;
    lines.push(`adversarial challenge: ${report.challenge.status} (${n} round${n === 1 ? "" : "s"})`);
  }
  if (report.candidateDir) lines.push("Candidate workspace: " + report.candidateDir);
  if (report.integrity) lines.push(`Protected files: ${report.integrity.files.length}, unguarded checks: ${report.integrity.unguarded.join(", ") || "none"}`);
  if (report.replay) lines.push("Replay checks: " + report.replay.map(r => r.name + (r.passed ? " ✓" : " ✗")).join(", "));
  if (report.challengePacket) {
    lines.push(`challenge packet: ${report.challengePacket}`);
  }
  if (report.pathIndex) {
    lines.push(`path index: ${report.pathIndex}`);
  }
  if (report.checkValidation) {
    lines.push(`check validation: ${report.checkValidation.outcome}`);
  }

  if (report.baseline) {
    const { status, satisfied, reason } = report.baseline;
    const label = status === "broken" || status === "inconclusive" ? status
      : satisfied ? "ALREADY PASS ⚠ (likely vacuous)" : "fail as expected";
    lines.push(`baseline: checks ${label} — ${reason}`);
  }

  lines.push(`iterations: ${report.iterations.length}, time: ${(report.durationMs / 1000).toFixed(1)}s`);

  const u = report.totalUsage;
  if (u.inputTokens || u.outputTokens || u.costUsd || u.turns) {
    const parts: string[] = [];
    if (u.inputTokens || u.outputTokens) parts.push(`${u.inputTokens ?? 0} in / ${u.outputTokens ?? 0} out tok`);
    if (u.turns) parts.push(`${u.turns} turns`);
    if (typeof u.costUsd === "number") parts.push(`$${u.costUsd.toFixed(4)}`);
    lines.push(`usage: ${parts.join(", ")}`);
  }

  if (report.changedFiles) {
    if (report.changedFiles.length === 0) {
      lines.push("changed: 0 files");
    } else {
      lines.push(`changed: ${report.changedFiles.length} file(s)`);
      if (report.diffStat) lines.push(indent(report.diffStat, "  "));
    }
  }

  if (report.snapshot) {
    lines.push(`snapshot: ${report.snapshot.checkpoints} checkpoint(s) at ${report.snapshot.preRunRef}`);
    lines.push(indent(`reset:   ${report.snapshot.resetCommand}`, "  "));
    if (report.snapshot.inspectCommand) lines.push(indent(`inspect: ${report.snapshot.inspectCommand}`, "  "));
  }

  if (report.warnings.length) {
    lines.push("");
    lines.push("⚠ warnings:");
    for (const w of dedupe(report.warnings)) lines.push(`  • ${w}`);
  }

  return lines.join("\n");
}

export function registerRun(program: Command): void {
  program
    .command("run <spec>")
    .description(
      "Execute a loop spec until success criteria are met or iterations are exhausted. Always writes <workspace>/.loopgen/challenge.json and updates <workspace>/.loopgen/path-index.json. A baseline-vacuous, spec-tampered, evaluator-tampered, or vacuous-success run also records a lesson on the packet and in <workspace>/.loopgen/lessons.json, which a later lint cites.",
    )
    .option("-b, --base <dir>", "base dir for the spec's relative paths (default: spec's directory)")
    .option("-m, --max-iterations <n>", "override maxIterations from the spec")
    .option("--report <file>", "write the full JSON report to a file")
    .option("--trace <file>", "write a JSONL execution trace (loop + agent events) to a file")
    .option("--log-level <level>", "debug|info|warn|error|silent", "info")
    .option("--skip-preflight", "skip driver/evaluator preflight checks")
    .option("--baseline", "run the baseline as a warning only (the spec default is strict: an already-green baseline fails the run)")
    .option("--strict-baseline", "fail the run if the baseline already passes (vacuous checks); takes precedence over --baseline/--skip-baseline")
    .option("--skip-baseline", "skip the baseline evaluation (for checks with side effects that must not run twice)")
    .option(
      "-d, --driver <name>",
      "override driver.uses from the spec (keeps driver.options; preflight warns on unknown keys)",
    )
    .action(async (specPath: string, flags: RunFlags) => {
      let { spec, baseDir, file } = loadSpecFile(specPath);
      const maxIterations = flags.maxIterations ? Number(flags.maxIterations) : undefined;

      // --strict-baseline forces strict, --baseline forces on, --skip-baseline forces off, else defer to spec.
      const baseline = flags.strictBaseline ? "strict" : flags.baseline ? true : flags.skipBaseline ? false : undefined;

      const log = createLogger(flags.logLevel ?? "info", "loopgen");

      if (flags.driver) {
        const known = createDriverRegistry().keys();
        const err = validateDriverName(flags.driver, known);
        if (err) {
          console.error(err);
          process.exit(1);
        }
        const prev = spec.driver.uses;
        spec = applyDriverOverride(spec, flags.driver);
        if (prev !== spec.driver.uses) {
          log.info(`driver override: ${prev} → ${spec.driver.uses}`);
        }
      }

      const engine = new LoopEngine(createDefaultRegistries(), log);

      const controller = new AbortController();
      const onSigint = (): void => {
        log.warn("received interrupt; aborting after current iteration…");
        controller.abort();
      };
      process.on("SIGINT", onSigint);

      const tracePath = flags.trace ? path.resolve(flags.trace) : undefined;
      const tracer = tracePath ? createTraceRecorder(jsonlFileSink(tracePath)) : undefined;
      tracer?.start(spec);

      let report: LoopReport;
      try {
        report = await engine.run(spec, {
          baseDir: flags.base ? path.resolve(flags.base) : baseDir,
          specFile: file,
          signal: controller.signal,
          skipPreflight: flags.skipPreflight,
          baseline,
          maxIterations,
          onIteration: (it) => {
            console.log(formatIteration(it));
            tracer?.onIteration(it);
          },
          onAgentEvent: tracer ? (event, ctx) => tracer.onAgentEvent(event, ctx) : undefined,
          log,
        });
      } finally {
        process.off("SIGINT", onSigint);
      }
      tracer?.finish(report);

      console.log(formatReport(report));

      if (flags.report) {
        const out = path.resolve(flags.report);
        writeFileSync(out, JSON.stringify(report, null, 2));
        console.log(`\nFull report: ${out}`);
      }

      if (tracePath) {
        console.log(`Trace: ${tracePath}`);
      }

      process.exit(report.success ? 0 : 1);
    });
}
