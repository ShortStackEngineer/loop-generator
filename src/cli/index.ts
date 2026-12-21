#!/usr/bin/env node
import { registerPrepare } from "./prepare";
import { registerWorkflow } from "./workflow";
import { Command } from "commander";
import packageJson from "../../package.json";
import { registerGenerate } from "./generate";
import { registerRun } from "./run";
import { registerPromote } from "./promote";
import { registerBatch } from "./batch";
import { registerLint } from "./lint";
import { registerList } from "./list";
import { registerVerifyDriver } from "./verify-driver";
import { registerInitTarget } from "./init-target";
import { registerValidateChecks } from "./validate-checks";
import { registerLookup } from "./lookup";

const program = new Command();

program
  .name("loopgen")
  .description("Write the definition of done; any agent does the work; you get a report you can review.")
  .version(packageJson.version);

registerWorkflow(program);
registerPrepare(program);
registerGenerate(program);
registerRun(program);
registerPromote(program);
registerBatch(program);
registerLint(program);
registerList(program);
registerVerifyDriver(program);
registerInitTarget(program);
registerValidateChecks(program);
registerLookup(program);

program.parseAsync(process.argv).catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
