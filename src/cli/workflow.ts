import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { input } from "@inquirer/prompts";
import type { Command } from "commander";
import { stringify } from "yaml";
import { LoopEngine, type LoopReport } from "../core/engine";
import { silentLogger } from "../core/logger";
import { loadSpecFile } from "../core/spec";
import { createDefaultRegistries } from "../registry";
import { lintPath } from "../lint";
import { formatReport } from "./run";

export function registerWorkflow(program: Command) {
  program.command("verify <spec>").description("Lint, preflight and run checks without an agent. Executes trusted commands.")
    .option("--strict", "reject lint warnings").option("--json", "print readiness evidence")
    .action(async (file: string, flags: { strict?: boolean; json?: boolean }) => {
      const { spec, baseDir, file: specFile } = loadSpecFile(file);
      const { findings } = lintPath(file);
      const skip = findings.some(f => f.severity === "error" || flags.strict && f.severity === "warn");
      const report = skip ? undefined : await new LoopEngine(createDefaultRegistries(), silentLogger)
        .run(spec, { baseDir, specFile, verifyOnly: true });
      const ready = report?.outcome === "ready";
      if (flags.json) console.log(JSON.stringify({ ready, findings, report }, null, 2));
      else {
        for (const f of findings) console.log(f.severity, f.ruleId, f.message);
        if (report) {
          console.log("Effective limits", JSON.stringify(report.policy));
          console.log("Protected files", report.integrity?.files.join(", ") || "none");
          console.log("Unguarded checks", report.integrity?.unguarded.join(", ") || "none");
          console.log("Fixture validation", report.checkValidation?.outcome ?? "not run");
          for (const r of report.baseline?.evaluations ?? []) console.log(r.name, r.feedback);
          for (const w of report.warnings) console.log("Warning", w);
        }
        console.log(ready ? "READY — expected baseline confirmed" : "NOT READY — " + (report?.reason ?? "Fix lint findings"));
      }
      process.exitCode = ready ? 0 : 1;
    });

  program.command("review <report>").description("Review a saved run --report JSON file")
    .action((file: string) => {
      const report = JSON.parse(readFileSync(file, "utf8")) as LoopReport;
      if (!Array.isArray(report.iterations) || typeof report.success !== "boolean") throw new Error("Expected a run --report JSON file");
      console.log(formatReport(report));
      for (const file of report.changedFiles ?? []) console.log("Changed", file);
      for (const failure of report.handoff?.failures ?? []) console.log(failure);
      for (const gap of report.checkValidation?.gaps ?? []) console.log("Limitation", gap);
    });

  program.command("init [directory]").description("Draft a supervised loop and fixture skeleton in a project")
    .action(async (directory = ".") => {
      const root = path.resolve(directory);
      const has = (file: string) => existsSync(path.join(root, file));
      const scripts = has("package.json") ? JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).scripts : {};
      const manager = has("pnpm-lock.yaml") ? "pnpm" : has("yarn.lock") ? "yarn" : "npm";
      const regression = scripts?.test ? manager + " test" : has("Cargo.toml") ? "cargo test" :
        has("go.mod") ? "go test ./..." : has("pyproject.toml") ? "pytest -q" : "";
      const ask = (message: string, value?: string) => input({ message, default: value, required: true });
      const requirements = await ask("What observable behavior should change?");
      const preserve = await ask("What must keep working?");
      const fault = await ask("Describe a plausible wrong implementation");
      const editable = await ask("Editable file or directory", has("src") ? "src" : undefined);
      const tests = await input({ message: "Regression command (empty to skip)", default: regression });
      const driver = await ask("Agent driver", "mock");
      const turns = Number(await ask("Maximum iterations", "5"));
      if (!Number.isSafeInteger(turns) || turns < 1) throw new Error("Invalid iteration limit");
      const out = path.join(root, "loop-contract");
      mkdirSync(out);
      const command = "node loop-contract/acceptance.cjs";
      const write = (file: string, body: string) => {
        const target = path.join(out, file);
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, body, {flag: "wx"});
      };
      for (const prefix of ["", "good/loop-contract/", "bad/loop-contract/"]) {
        write(prefix + "acceptance.cjs", "// Replace with the same assertion in all three locations. Exit 10 on the intended failure.\nthrow Error('Implement acceptance check');\n");
      }
      write("checks.yaml", stringify({
        version: 1, name: "acceptance", goal: requirements,
        claims: [{ id: "behavior", description: requirements, checks: ["acceptance"] }],
        checks: [{ id: "acceptance", command, timeoutMs: 10000, rejectExitCodes: [10] }],
        control: {dir: "good"}, counterexamples: [{id: fault, claim: "behavior", dir: "bad"}],
      }));
      write("task.loop.yaml", stringify({
        version: 1, name: path.basename(root), profile: "supervised", requirements: requirements + "\nPreserve " + preserve,
        workspace: {dir: ".."}, editable: [editable], driver: {uses: driver}, limits: {maxIterations: turns},
        checkValidation: {manifest: "checks.yaml"},
        evaluators: [{uses: "command", as: "acceptance", guard: ["loop-contract/acceptance.cjs"],
          expectedFailure: "REPLACE WITH EXPECTED DIAGNOSTIC", options: {command, timeoutMs: 10000}},
          ...(tests ? [{uses: "command", as: "regression", options: {command: tests, timeoutMs: 60000}}] : [])],
      }));
      console.log("Draft in", out, "— implement the check, populate good and bad fixtures, set expectedFailure and verify task.loop.yaml. Mock needs scripted steps.");
    });
}
