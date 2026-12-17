// Rebuild portable, intentionally abbreviated receipts from the actual CLI.
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { parse, stringify } from "yaml";

const temp = mkdtempSync(path.join(tmpdir(), "prepare-receipts-"));
const read = file => readFileSync(file, "utf8");
try {
  const sample = path.join(temp, "sample");
  cpSync("examples/prepare-retry", sample, { recursive: true });
  const config = path.join(sample, "prepare.yaml");
  for (const [expected, code] of [["ready", 0], ["needs-review", 1]]) {
    if (code) {
      const settings = parse(read(config));
      settings.author.maxRefinements = 0;
      writeFileSync(config, stringify(settings));
    }
    const result = spawnSync(process.execPath, ["dist/cli/index.js", "prepare", path.join(sample, "issue.md"),
      "--config", config, "--out", path.join(temp, expected), "--json"], { encoding: "utf8" });
    if (result.status !== code) throw Error(result.stderr || result.stdout);
    const { status, reason, rounds, validation } = JSON.parse(result.stdout);
    if (status !== expected) throw Error("Unexpected verdict " + status);
    const summary = { version: 1, status, reason, rounds, limitations: validation.gaps };
    const file = "site/examples/prepare-" + expected + ".json";
    const content = JSON.stringify(summary, null, 2) + "\n";
    if (process.argv.includes("--write")) {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, content);
    } else if (read(file) !== content) throw Error("Regenerate " + file + " with --write");
    console.log("Verified " + file);
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
