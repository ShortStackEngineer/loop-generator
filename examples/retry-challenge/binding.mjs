// Same evaluator preview and fixture binding for the workshop and offline example.
export const file = "test/last-round-0/probe.mjs";
export const evaluator = {
  uses: "command",
  as: "promoted-last-r0",
  options: { command: "node " + file, timeoutMs: 5000 },
  guard: [file],
};

export function binding(manifest, probe) {
  const id = evaluator.as;
  if (manifest.checks.some(check => check.id === id)) throw new Error("Already bound");
  manifest.checks.push({ id, ...evaluator.options, rejectExitCodes: [10] });
  manifest.claims.push({ id: "last", description: "Propagate the final error", checks: [id] });
  manifest.counterexamples.push({ id: "first", claim: "last", dir: "fixtures/first" });
  const files = {};
  for (const fixture of ["good", "constant", "first"]) {
    files["fixtures/" + fixture + "/" + file] = probe;
  }
  return { ...files, "checks.yaml": JSON.stringify(manifest, null, 2) + "\n" };
}
