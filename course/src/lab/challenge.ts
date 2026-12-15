import { strToU8, zipSync } from "fflate";
import { classifyCheckExecution } from "../../../src/check-validation/aggregate";
import { retry as first } from "../../../examples/retry-challenge/first.mjs";
import { retry as fixed } from "../../../examples/retry-challenge/correct.mjs";
import { outage } from "../../../examples/retry-challenge/outage.mjs";
import { project } from "../../../examples/retry-challenge/project.mjs";
import { binding, evaluator, file } from "../../../examples/retry-challenge/binding.mjs";

const raw = import.meta.glob<string>("../../../examples/retry-challenge/*.{mjs,md}", {
  query: "?raw", import: "default", eager: true,
});
export const sources = Object.fromEntries(Object.entries(raw).map(([name, body]) => [name.split("/").pop()!, body]));
export { evaluator };

export function observe(candidate: "first" | "fixed", distinct: boolean, rejectCode = 10) {
  const result = outage(candidate === "first" ? first : fixed, distinct);
  const code = result.failures.length ? 10 : 0;
  const status = classifyCheckExecution({ code, rejectExitCodes: [rejectCode], timedOut: false });
  return { ...result, code, status };
}

export function challengeArchive() {
  const before: Record<string, string> = project(sources);
  const spec = JSON.parse(before["task.loop.yaml"]!);
  spec.evaluators.push(evaluator);
  const after = {
    ...before,
    "task.loop.yaml": JSON.stringify(spec, null, 2),
    ["app/" + file]: sources["probe.mjs"]!,
    ...binding(JSON.parse(before["checks.yaml"]!), sources["probe.mjs"]),
    "README.md": `# Strengthened contract

Use Node 20+ and the matching loopgen CLI. Review these scripts before
running them with host permissions. The probe is already promoted and bound.

    loopgen verify task.loop.yaml
    loopgen run task.loop.yaml --report strengthened.json
    loopgen review strengthened.json

Check that promoted-last-r0 rejects the first worker edit and the fixed
client passes. To reproduce the discovery, use the sibling discovery folder.
`,
  };
  const entries: Record<string, Uint8Array> = {};
  for (const [dir, files] of Object.entries({ discovery: before, strengthened: after })) {
    for (const [name, text] of Object.entries(files)) entries[dir + "/" + name] = strToU8(text);
  }
  return zipSync(entries);
}
