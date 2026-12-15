// Run once in the generated example after inspecting the promoted probe.
// The generated manifest uses JSON syntax, a subset of YAML.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const file = "test/last-round-0/probe.mjs";
const probe = readFileSync("app/" + file, "utf8");
const manifest = JSON.parse(readFileSync("checks.yaml", "utf8"));
const id = "promoted-last-r0";
if (manifest.checks.some(check => check.id === id)) throw new Error("Already bound");
manifest.checks.push({ id, command: "node " + file, timeoutMs: 5000, rejectExitCodes: [10] });
manifest.claims.push({ id: "last", description: "Propagate the final error", checks: [id] });
manifest.counterexamples.push({ id: "first", claim: "last", dir: "fixtures/first" });
for (const fixture of ["good", "constant", "first"]) {
  const dir = "fixtures/" + fixture;
  mkdirSync(dir + "/test/last-round-0", { recursive: true });
  writeFileSync(dir + "/" + file, probe, { flag: "wx" });
}
writeFileSync("checks.yaml", JSON.stringify(manifest, null, 2) + "\n");
