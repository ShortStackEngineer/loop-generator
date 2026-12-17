import { classifyCheckExecution, classifyCounterexample, classifyClaim } from "@src/check-validation/aggregate";
import { probe, type Retry } from "./probe.mjs";

// Deliberately wait once before surfacing the same permanent failure.
const unwantedWait: Retry = (operation, wait) => {
  try { return operation(); }
  catch (error) { wait(100); throw error; }
};

export function practice(assertWaits: boolean, broken = false) {
  const observation = probe(unwantedWait, 100, "permanent");
  const rejected = observation.calls !== 1 || observation.result !== "propagated" ||
    (assertWaits && observation.delays.length !== 0);
  const code = broken ? 127 : rejected ? 10 : 0;
  const check = {
    check: "permanent", exitCode: code, feedback: "",
    status: classifyCheckExecution({ code, timedOut: false, rejectExitCodes: [10] }),
  };
  const fault = {
    id: "unwanted-wait", claim: "permanent", checks: [check],
    status: classifyCounterexample([check], ["permanent"]),
  };
  const claim = classifyClaim("permanent", [fault]);
  return {
    observation, code, fault: fault.status,
    status: claim.status === "validated" ? "ready" : claim.status === "gap" ? "needs-review" : "error",
  };
}

// Explicit list keeps local output directories and run reports out of the ZIP.
const sample = import.meta.glob<string>(
  "../../../examples/prepare-retry/{issue.md,prepare.yaml,check.cjs,source/retry.cjs,control/retry.cjs,README.md}",
  { query: "?raw", import: "default", eager: true },
);
export function preparationFiles() {
  return {
    ...Object.fromEntries(Object.entries(sample).map(([name, content]) =>
      ["prepare/" + name.split("prepare-retry/")[1], content])),
    "prepare/practice.json": JSON.stringify({
      scope: "Browser practice for the permanent-error claim only. Run loopgen prepare for full verification.",
      before: practice(false), after: practice(true), broken: practice(true, true),
    }, null, 2),
  };
}
