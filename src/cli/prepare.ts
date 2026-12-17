import path from "node:path";
import type { Command } from "commander";
import { parse } from "yaml";
import { readBoundedFile } from "../check-validation/inventory";
import { prepare, preparationSchema, type PreparationReport } from "../prepare/orchestrate";

function read(file: string) {
  const result = readBoundedFile(path.resolve(file));
  if (!result.ok) throw new Error(result.reason);
  return result.buffer.toString("utf8");
}

async function fromFiles(issue: string, config: string, out: string, signal: AbortSignal): Promise<PreparationReport> {
  const data = preparationSchema.omit({ issue: true, outputDir: true }).parse(parse(read(config)));
  const base = path.dirname(path.resolve(config));
  return prepare({
    ...data, issue: read(issue), outputDir: path.resolve(out),
    sourceDir: path.resolve(base, data.sourceDir),
    controlDir: data.controlDir && path.resolve(base, data.controlDir),
    runnerFile: path.resolve(base, data.runnerFile),
  }, { signal });
}

export function registerPrepare(program: Command) {
  program.command("prepare <issue>")
    .description("Prepare a retry contract using trusted project files and author drivers. Stop before implementation.")
    .requiredOption("--config <path>", "trusted preparation YAML with paths relative to this file")
    .requiredOption("--out <dir>", "new directory outside the source and control, with an existing parent")
    .option("--json", "print a single preparation report")
    .action(async (issue: string, flags: { config: string; out: string; json?: boolean }) => {
      const controller = new AbortController();
      const cancel = () => controller.abort();
      process.once("SIGINT", cancel);
      try {
        const result = await fromFiles(issue, flags.config, flags.out, controller.signal);
        if (flags.json) console.log(JSON.stringify(result, null, 2));
        else {
          for (const round of result.rounds) {
            console.log(`Round ${round.round + 1} — ${round.decision.reason}`);
          }
          console.log(result.status, result.reason);
          if (result.status === "ready") console.log("Review", path.join(flags.out, "task.loop.yaml"));
        }
        process.exitCode = result.status === "ready" ? 0 : result.status === "needs-review" ? 1 : 2;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        if (flags.json) console.log(JSON.stringify({ version: 1, status: "error", reason }));
        else console.error(reason);
        process.exitCode = 2;
      } finally {
        process.off("SIGINT", cancel);
      }
    });
}
