// Both the CLI example and workshop ZIP assemble identical files from these sources.
export function project(files) {
  const json = value => JSON.stringify(value, null, 2) + "\n";
  const requirements = "During an outage wait 100, 200 and 400 ms, then rethrow the fourth error.";
  const primary = { command: "node check.mjs", timeoutMs: 5000 };
  const probe = ".loopgen/challenges/probe.mjs";
  const step = name => ({ files: { "retry.mjs": files[name] } });
  const spec = {
    version: 1, name: "retry-outage", profile: "autonomous", requirements,
    workspace: { dir: "app" }, editable: ["retry.mjs"],
    driver: { uses: "mock", options: { steps: [step("first.mjs"), step("correct.mjs")] } },
    checkValidation: { manifest: "checks.yaml" },
    evaluators: [{
      uses: "command", as: "retry", guard: ["check.mjs", "outage.mjs"],
      expectedFailure: "expected delays 100,200,400", options: primary,
    }],
    limits: { maxIterations: 3, maxDurationMs: 60000 },
    challenge: {
      driver: { uses: "mock", options: { steps: [{ files: { [probe]: files["probe.mjs"] } }] } },
      command: "node " + probe, rejectExitCodes: [10], timeoutMs: 5000, onFalsified: "retry",
    },
  };
  const manifest = {
    version: 1, name: spec.name, goal: requirements,
    claims: [{ id: "backoff", description: "Three increasing delays", checks: ["retry"] }],
    checks: [{ id: "retry", ...primary, rejectExitCodes: [10] }],
    control: { dir: "fixtures/good" },
    counterexamples: [{ id: "constant", claim: "backoff", dir: "fixtures/constant" }],
    gaps: ["Only a synchronous outage with a fake clock is exercised."],
  };
  const result = {
    "task.loop.yaml": json(spec),
    "checks.yaml": json(manifest),
    "binding.mjs": files["binding.mjs"],
    "bind.mjs": files["bind.mjs"],
    "README.md": files["README.md"],
  };
  for (const [dir, name] of Object.entries({
    app: "constant", "fixtures/constant": "constant", "fixtures/good": "correct", "fixtures/first": "first",
  })) {
    result[dir + "/retry.mjs"] = files[name + ".mjs"];
    result[dir + "/check.mjs"] = files["check.mjs"];
    result[dir + "/outage.mjs"] = files["outage.mjs"];
  }
  return result;
}
