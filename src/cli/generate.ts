import { writeFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import type { Command } from "commander";
import { input, select, confirm } from "@inquirer/prompts";
import { generateSpec, specToYaml, verifySpec, type GenerateInput, type VerifyResult } from "../generate";
import { createTaskRegistry, createDriverRegistry } from "../registry";
import { resolveWorkspaceDir } from "../core/spec";
import type { LintFinding } from "../lint";

interface GenerateFlags {
  task?: string;
  name?: string;
  language?: string;
  framework?: string;
  driver?: string;
  requirements?: string;
  maxIterations?: string;
  out?: string;
  workspace?: string;
  interactive?: boolean;
  force?: boolean;
  verify?: boolean;
  strict?: boolean;
}

const LINT_ICON: Record<LintFinding["severity"], string> = { error: "✗", warn: "⚠", info: "ℹ" };

function formatLintFinding(f: LintFinding): string {
  const lines = [`    ${LINT_ICON[f.severity]} ${f.ruleId} — ${f.message}`];
  if (f.hint) lines.push(`        hint: ${f.hint}`);
  return lines.join("\n");
}

/**
 * Print the lint + RED-check summary and return the process exit code (0 pass,
 * 1 soft failure — vacuous/GREEN checks or strict warnings, 2 lint errors),
 * aligned with `loopgen lint`'s exit-code scheme.
 */
function reportVerify(workdir: string, result: VerifyResult): number {
  console.log(`\nverify (${workdir}):`);

  console.log("\n  lint:");
  if (!result.lint.length) console.log("    ✓ no issues found");
  else for (const f of result.lint) console.log(formatLintFinding(f));
  if (result.lint.some(f => f.ruleId === "SPEC-WORKDIR-NOT-PROJECT" || f.ruleId === "SPEC-WORKDIR-MISSING")) {
    console.log("    Set workspace.dir relative to the written spec, or generate with --workspace <project-root>.");
  }

  console.log("\n  RED check (evaluators run once, no agent):");
  if (result.lintErrors) {
    console.log("    Skipped because lint failed. Fix the spec before running checks.");
  } else if (result.red.noEvaluators) {
    console.log("    ✗ no evaluators to run — cannot prove the checks start RED");
  } else {
    for (const e of result.red.evaluations) {
      const status = e.passed ? "✓ pass" : e.ok ? "✗ fail" : "✗ could not run";
      console.log(`    ${status}: ${e.name}`);
    }
    if (result.red.status === "broken" || result.red.status === "inconclusive") {
      console.log(`    ✗ ${result.red.status} — ${result.red.reason}`);
    } else if (result.red.startsRed) {
      console.log("    ✓ checks start RED as expected — success criteria unmet before any agent work");
    } else {
      console.log(
        "    ⚠ Success criteria already PASS before any agent work — they probably do not test the requirement (vacuous baseline)",
      );
    }
  }

  const exitCode = result.lintErrors > 0 ? 2 : result.ok ? 0 : 1;
  console.log(
    `\n${result.lintErrors} lint error(s), ${result.lintWarnings} lint warning(s) — ${result.ok ? "verify PASSED" : "verify FAILED"}`,
  );
  return exitCode;
}

export function registerGenerate(program: Command): void {
  program
    .command("generate")
    .alias("gen")
    .description("Generate a reusable .loop.yaml spec from high-level inputs.")
    .option("-n, --name <name>", "loop name")
    .option("-t, --task <type>", "task type (function|api|webapp|experiment|...)")
    .option("-l, --language <lang>", "primary language (typescript|python|rust|go|...)")
    .option("-f, --framework <framework>", "framework (optional)")
    .option("-d, --driver <driver>", "agent driver", "claude-agent-sdk")
    .option("-r, --requirements <text>", "requirements text")
    .option("-m, --max-iterations <n>", "max iterations")
    .option("-o, --out <file>", "output file (default: <name>.loop.yaml)")
    .option("--workspace <dir>", "project root relative to the current directory (default: output file's directory)")
    .option("-i, --interactive", "prompt for any missing fields")
    .option("--force", "overwrite the output file if it exists")
    .option("--verify", "after writing, lint the spec and prove its checks start RED (no agent turns)")
    .option("--strict", "with --verify, treat lint warnings as failures too")
    .action(async (flags: GenerateFlags) => {
      const tasks = createTaskRegistry();
      const drivers = createDriverRegistry();

      const wantInteractive = flags.interactive || !flags.name || !flags.task || !flags.requirements;
      const isTTY = process.stdin.isTTY;

      let name = flags.name;
      let task = flags.task;
      let language = flags.language;
      let framework = flags.framework;
      let driver = flags.driver ?? "claude-agent-sdk";
      let requirements = flags.requirements;
      let workspace = flags.workspace;
      let maxIterations = flags.maxIterations ? Number(flags.maxIterations) : undefined;
      let driverOptions: Record<string, unknown> | undefined;

      if (wantInteractive && isTTY) {
        name ??= await input({ message: "Loop name:", validate: (v) => v.trim() !== "" || "required" });
        task ??= await select({
          message: "Task type:",
          choices: tasks.keys().map((k) => ({ name: k, value: k })),
        });
        language ??= await input({ message: "Primary language:", default: "typescript" });
        framework ??= (await input({ message: "Framework (optional):", default: framework ?? "" })) || undefined;
        driver = await select({
          message: "Agent driver:",
          choices: drivers.keys().map((k) => ({ name: k, value: k })),
          default: driver,
        });
        if (driver === "opencode") {
          const model = (
            await input({
              message: "OpenCode model (provider/model, e.g. lmstudio/<id>; empty to omit):",
              default: "",
            })
          ).trim();
          if (model) {
            driverOptions = { model };
          }
        }
        requirements ??= await input({
          message: "Requirements (what should the agent build?):",
          validate: (v) => v.trim() !== "" || "required",
        });
        maxIterations ??= Number(await input({ message: "Max iterations:", default: "5" }));
        workspace ??= await input({ message: "Project root (leave blank for the output file's directory):" });
      }

      // Validate required fields for non-interactive use.
      const missing = [
        !name && "--name",
        !task && "--task",
        !requirements && "--requirements",
      ].filter(Boolean);
      if (missing.length) {
        throw new Error(
          `Missing required field(s): ${missing.join(", ")}. Re-run with -i for interactive mode, or pass the flags.`,
        );
      }

      const slug = name!.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
      const outPath = path.resolve(flags.out ?? `${slug || "loop"}.loop.yaml`);
      const genInput: GenerateInput = {
        name: name!,
        taskType: task!,
        language: language ?? "typescript",
        framework: framework || undefined,
        requirements: requirements!,
        driver,
        driverOptions,
        workspaceDir: workspace ? path.relative(path.dirname(outPath), path.resolve(workspace)) || "." : undefined,
        maxIterations,
      };

      const spec = generateSpec(genInput);
      const yaml = specToYaml(spec);

      if (existsSync(outPath) && !flags.force) {
        const overwrite = isTTY
          ? await confirm({ message: `${outPath} exists. Overwrite?`, default: false })
          : false;
        if (!overwrite) throw new Error(`Refusing to overwrite ${outPath} (use --force).`);
      }

      mkdirSync(path.dirname(outPath), { recursive: true });
      writeFileSync(outPath, yaml);
      console.log(`Wrote ${outPath}`);

      if (flags.verify) {
        const workdir = resolveWorkspaceDir(spec, path.dirname(outPath));
        const result = await verifySpec(spec, { workdir, file: outPath, strict: flags.strict });
        const exitCode = reportVerify(workdir, result);
        if (exitCode !== 0) process.exit(exitCode);
      }

      console.log(`\nNext: review the evaluators/success criteria, then run:\n  loopgen run ${path.relative(process.cwd(), outPath)}`);
    });
}
