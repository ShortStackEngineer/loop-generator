import { useState } from "react";
import { practice } from "./prepare";

const steps = [
  ["Read the issue", "The client waits 100 ms after every failure. The policy requires 100, 200 and 400 ms. The issue describes the symptom. The policy tells you what to test."],
  ["Find the missing evidence", "The policy sets three retries and immediate propagation of permanent errors. Which request would need a product decision?"],
  ["Catch the unwanted wait", "A faulty client waits before throwing the original error. Try strengthening the permanent-error check."],
  ["Check the runner", "Replay the same fault with a broken runner. Can an exit code prove the check saw the bug?"],
  ["Separate the two jobs", "Preparation prompts ask for evidence, cases and faults. Only a later run asks for an implementation. The CLI can prepare without installing a skill."],
  ["Review the contract", "Inspect the guarded runner, case data, allowed edits and budgets. Real authoring may cost money even before a fix. Missing cost data means unknown."],
  ["Decide when to stop", "An escaped fault calls for a stronger check. Repeated gaps stop refinement. If policies disagree, ask the owner. A broken runner needs repair before judging a patch."],
  ["Take the evidence home", "Your ZIP includes the workshop draft and a separate prepare/ example. Its scripted first round misses an unwanted wait. Compare the two rounds before trying the mock fix."],
] as const;

export function Preparation({ index }: { index: number }) {
  const [title, copy] = steps[index]!;
  const [waits, setWaits] = useState(index === 3);
  const [broken, setBroken] = useState(false);
  const [choice, choose] = useState("");
  const result = practice(waits, broken);
  return (
    <details className="extra preparation" open={index === 2 || index === 3}>
      <summary>Prepare · {title}</summary>
      <p>{copy}</p>
      {index === 1 && <>
        <div className="btn-row">
          {["Stop after three retries", "Add random jitter"].map(label =>
            <button key={label} className="btn secondary" aria-pressed={choice === label} onClick={() => choose(label)}>{label}</button>)}
        </div>
        {choice && <p role="status">{choice === "Add random jitter"
          ? "Correct. Ask whether to add jitter and how much variation is acceptable."
          : "The policy already gives the limit. Which change has no stated requirement?"}</p>}
      </>}
      {(index === 2 || index === 3) && <>
        <label className="option"><input type="checkbox" checked={waits} onChange={e => setWaits(e.target.checked)} /> Require zero waits on permanent errors</label>
        <label className="option"><input type="checkbox" checked={broken} onChange={e => setBroken(e.target.checked)} /> Simulate missing runner</label>
        <div role="status" className="prepare-result">
          <strong>{result.status}</strong>
          <span>{broken ? "Exit 127 · No assertion ran" :
            `1 call · ${result.observation.delays[0]} ms wait · Exit ${result.code} · Fault ${result.fault}`}</span>
        </div>
        <p className="hint">Browser practice for one claim. The CLI checks the full contract twice. This exercise leaves the main draft unchanged.</p>
      </>}
    </details>
  );
}
