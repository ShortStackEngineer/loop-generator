// Run once in the generated example after inspecting the promoted probe.
// The generated manifest uses JSON syntax, a subset of YAML.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

import { dirname } from "node:path";
import { binding, file } from "./binding.mjs";

const probe = readFileSync("app/" + file, "utf8");
const manifest = JSON.parse(readFileSync("checks.yaml", "utf8"));
for (const [name, contents] of Object.entries(binding(manifest, probe))) {
  mkdirSync(dirname(name), { recursive: true });
  writeFileSync(name, contents, { flag: name === "checks.yaml" ? "w" : "wx" });
}
