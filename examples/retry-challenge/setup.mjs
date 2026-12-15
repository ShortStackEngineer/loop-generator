import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { project } from "./project.mjs";

const sources = {};
for (const name of ["constant", "first", "correct", "outage", "check", "probe", "bind", "binding"]) {
  sources[name + ".mjs"] = readFileSync(new URL(name + ".mjs", import.meta.url), "utf8");
}
sources["README.md"] = readFileSync(new URL("README.md", import.meta.url), "utf8");
const output = path.resolve(process.argv[2] ?? "target");
mkdirSync(output);
for (const [name, content] of Object.entries(project(sources))) {
  const dest = path.join(output, name);
  mkdirSync(path.dirname(dest), { recursive: true });
  writeFileSync(dest, content, { flag: "wx" });
}
console.log("Created " + output);
