import {
  check,
  faults,
  progress,
  prompt,
  readiness,
  starter,
  tamper,
  trace,
  validate,
  type Draft,
} from "./model";

export const reviews = [
  {
    skill: "create-loop",
    request: "Create one verifiable loop for this goal. Show what a weak test would miss.",
    proposal: "I can count calls. Four calls mean the client retried successfully.",
    weak: "Accept four calls as proof",
    strong: "Ask for a trace of the waits",
    why: "The broken client makes four calls too. Ask what observation would separate it from a working client.",
    revision:
      "Both clients make four calls. Record the three waits with a fake clock. Keep this task to one loop.",
  },
  {
    skill: "frame-checks",
    request: "Define a failing acceptance check for exponential backoff using a fake clock.",
    proposal: "I’ll check that every delay is at least 100 ms.",
    weak: "Raise the minimum to 200 ms",
    strong: "Assert 100, 200 and 400 ms in order",
    why: "A higher minimum rejects the correct first delay. The doubling rule applies to the sequence.",
    revision:
      "Compare every wait with the expected sequence. Require the broken implementation to fail for that reason.",
  },
  {
    skill: "frame-checks",
    request:
      "Find two plausible patches that pass the default schedule while violating the request. Test both.",
    proposal: "The schedule matches at 100 ms. I think we have enough evidence.",
    weak: "Repeat the same example ten times",
    strong: "Vary the base and inject a permanent error",
    why: "Repeated identical inputs cannot expose a memorized schedule or the wrong error policy.",
    revision: "Try another base delay and require immediate propagation of a permanent error.",
  },
  {
    skill: "author-loop",
    request: "Write a fixture manifest for the retry check. Show the control and rejection evidence.",
    proposal: "I’ll treat any nonzero exit, even a missing dependency, as a rejected counterexample.",
    weak: "Accept every nonzero exit",
    strong: "Reserve exit 10 for assertion failures and run a good control",
    why: "A broken check could reject every implementation. Establish that it can also pass.",
    revision:
      "Bind the retry command and timeout to the manifest. Use the same check for working and faulty fixtures.",
  },
  {
    skill: "author-loop",
    request:
      "Show what the agent sees after a failed patch. Include the original requirement and observed feedback.",
    proposal: "On retry I’ll send only ‘try again’ to save tokens.",
    weak: "Send just the latest exit code",
    strong: "Keep the goal and show the failing observation",
    why: "An exit code tells the agent that something failed. It needs the actual mismatch to fix it.",
    revision: "Keep the original goal and feed the hard-coded patch’s diagnostic into the next turn.",
  },
  {
    skill: "create-loop",
    request: "Prepare autonomous review with edits limited to retry.mjs. Explain protected inputs and replay.",
    proposal: "I’ll let the agent edit the entire project, including the check that decides success.",
    weak: "Allow changes anywhere if tests pass",
    strong: "Protect acceptance/ and allow only retry.mjs",
    why: "The agent could change the test. Limit edits and require a fresh replay of the candidate.",
    revision:
      "Use autonomous mode with a protected acceptance directory and replay on another copy. Commands still have host access.",
  },
  {
    skill: "debug-loop",
    request:
      "Diagnose repeated failures from the available evidence. Propose limits for idle and alternating turns.",
    proposal: "The workspace never changes. Let’s double the iteration budget.",
    weak: "Give it ten more identical attempts",
    strong: "Stop after two idle turns and allow up to five for cycles",
    why: "More turns alone won’t resolve a missing decision. Look for repeated states and ask what is blocking progress.",
    revision:
      "Stop after two unchanged failures. Leave room for A-B-A-B detection. Escalate blockers before retrying.",
  },
  {
    skill: "create-loop",
    request:
      "Audit the loop for a sustained outage. Show any escaping patch, strengthen the contract and verify again.",
    proposal: "I’ve tested eventual success and permanent errors. Is this ready for a prolonged outage?",
  },
  {
    skill: "author-loop",
    request: "Find an executable counterexample to a passing retry client and propose a guarded regression.",
    proposal: "The client threw an error after four attempts. I’d accept it.",
  },
] as const;

export function revision(index: number, d: Draft): Partial<Draft> {
  switch (index) {
    case 1:
      return { timing: true, schedule: [100, 200, 400] };
    case 2:
      return { variable: true, permanent: true };
    case 3:
      return { fixtures: [...new Set([...d.fixtures, ...faults.slice(0, 3)])] };
    case 4:
      return { requirements: d.requirements.trim() || starter.requirements };
    case 5:
      return { profile: "autonomous", guard: true, scoped: true };
    case 6:
      return { turns: 5, stall: 2 };
    default:
      return {};
  }
}

export function canAccept(index: number, d: Draft) {
  if (index === 0) return true;
  if (!d.timing || !check(d, "correct").passed || check(d, "constant").passed) return false;
  if (index >= 2 && (check(d, "hardcoded").passed || check(d, "permanent").passed)) return false;
  if (
    index >= 3 &&
    (validate(d).outcome !== "validated" || !faults.slice(0, 3).every((f) => d.fixtures.includes(f)))
  )
    return false;
  if (index >= 4 && !d.requirements.trim()) return false;
  if (index >= 5 && (d.profile !== "autonomous" || !d.scoped || !d.guard || readiness(d).errors.length))
    return false;
  if (index === 6)
    return progress(d, false).outcome === "stalled" && progress(d, true).outcome === "oscillating";
  return true;
}

export function evidence(index: number, d: Draft) {
  const result = readiness(d);
  switch (index) {
    case 0:
      return `Observed waits    ${trace("constant").delays.join(" → ")} ms\nRequired waits    ${trace("correct").delays.join(" → ")} ms`;
    case 1:
      return check(d, "constant").feedback + "\nControl: " + check(d, "correct").feedback;
    case 2:
      return [
        "Hard-coded schedule",
        check(d, "hardcoded").feedback,
        "Permanent error",
        check(d, "permanent").feedback,
      ].join("\n");
    case 3: {
      const v = validate(d);
      return [
        v.outcome,
        ...v.control.map((c) => "Control: " + c.status),
        ...v.cases.map((c) => c.id + ": " + c.status),
      ].join("\n");
    }
    case 4:
      return prompt(d, 2);
    case 5:
      return ["Baseline: " + result.baseline.status, "Editing a check: " + tamper(d), ...result.errors].join(
        "\n",
      );
    case 6:
      return "Idle: " + progress(d, false).outcome + "\nAlternating: " + progress(d, true).outcome;
    default:
      return "";
  }
}

// A custom task may have nothing to do with the retry exercise.
const instructions = [
  "Create one verifiable loop. Show a plausible bad implementation the checks reject.",
  "Identify the observable outcome, starting failure and existing behavior to preserve.",
  "Find two plausible incorrect implementations and propose checks to catch them.",
  "Build a working control and faulty fixtures. Bind them to the actual commands and timeouts.",
  "Show the task and the evidence an agent would receive after a failed patch.",
  "Propose protected inputs, editable paths and a profile. Explain replay prerequisites.",
  "Diagnose the available evidence. Recommend when to stop and which decisions to escalate.",
  "Audit the contract for an untested edge case. Strengthen the checks and verify again.",
  "Challenge a passing implementation. Show the probe, replay evidence and a plan to validate the regression.",
];

export function localPrompt(index: number, goal: string) {
  const { skill, request } = reviews[index]!;
  return [
    `Use the ${skill} skill.`,
    goal.trim(),
    goal.trim() === starter.requirements ? request : instructions[index]!,
    "Show assumptions and gaps. Stop for review before running an agent.",
  ].join("\n");
}
