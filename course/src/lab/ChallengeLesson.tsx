import { useState } from "react";
import { stringify } from "yaml";
import { TryLocally } from "./Assisted";
import { challengeArchive, evaluator, observe, sources } from "./challenge";
import { reviews } from "./delegation";
import type { Draft } from "./model";
import { downloadZip } from "./skills";

type Props = { assisted: boolean; done: boolean; complete: () => void; draft: Draft };
type Stage = "probe" | "repair" | "promote" | "validate" | "complete";

export default function ChallengeLesson({ assisted, done, complete, draft }: Props) {
  const [stage, advance] = useState<Stage>(done ? "complete" : "probe");
  const [distinct, vary] = useState(done);
  const [code, reject] = useState(10);
  const [tested, show] = useState(done);
  const [warning, warn] = useState("");

  const probe = observe("first", distinct, code);
  const control = observe("fixed", true);
  const repaired = stage !== "probe" && stage !== "repair";
  const proposal = reviews[8];
  const primary = observe(repaired ? "fixed" : "first", false);
  const active = repaired ? observe("fixed", true) : probe;

  function run(separate: boolean, rejection = 10) {
    reject(rejection);
    vary(separate);
    show(true);
    const result = observe("first", separate, rejection);
    if (result.status === "rejected") advance("repair");
  }

  function validate() {
    if (observe("first", true).status !== "rejected" || control.status !== "passed" || primary.failures.length) {
      warn("Require the saved failure to be caught and the control to pass.");
      return;
    }
    advance("complete");
    complete();
  }

  return (
    <>
      {assisted && <p className="intro">The client must rethrow the last error. Review the proposed evidence.</p>}
      <div className="experiment">
        <div className="filebar">
          <span>{repaired ? "Repaired client" : "First candidate"}</span>
          <span>{primary.failures.length ? "Primary failed" : "✓ Primary passed"}</span>
        </div>
        <div className={repaired ? "timeline" : "timeline unrepaired"}>
          {Array.from({ length: primary.calls }, (_, i) => (
            <div key={i} className="error-event">
              <span className={distinct && tested && active.attempt === i + 1 ? "caught" : ""}>
                {distinct && tested ? "E" + (i + 1) : "E"}
              </span>
              <small>Try {i + 1}</small>
            </div>
          ))}
        </div>
        <div className="assertion">
          <pre>{primary.delays.join(" → ")} ms{"\n"}
            {tested && distinct
              ? `Expected E4 · Caught E${active.attempt} · Exit ${active.code}`
              : "One shared error · Which attempt threw it?"}</pre>
        </div>
      </div>
      <details>
        <summary>Inspect the candidate{repaired && " and repair"}</summary>
        <pre className="codeblock">{sources["first.mjs"]}</pre>
        {repaired && <pre className="codeblock">{sources["correct.mjs"]}</pre>}
      </details>
      <div className="workbench conversation">
        {stage === "probe" && (
          <>
            <h2>1. Challenge the result</h2>
            {assisted ? (
              <>
                <div className="proposal"><b>{proposal.skill} · Scripted proposal</b><p>{proposal.proposal}</p></div>
                <p>What evidence would you ask for?</p>
                <div className="choices">
                  <button className="btn secondary" onClick={() => run(false)}>Repeat the same outage</button>
                  <button className="btn secondary" onClick={() => run(true)}>
                    Give each failure a different error and compare the thrown object
                  </button>
                </div>
              </>
            ) : (
              <>
                <p>Build a probe for the outage. Its assertion exits 10 on mismatch. A script crash can exit 1.</p>
                <div className="fields">
                  <label>Each attempt throws
                    <select value={String(distinct)} onChange={e => { vary(e.target.value === "true"); show(false); }}>
                      <option value="false">The same error</option>
                      <option value="true">A new error</option>
                    </select>
                  </label>
                  <label>Reject exit code
                    <select value={code} onChange={e => { reject(Number(e.target.value)); show(false); }}>
                      <option>1</option><option>10</option>
                    </select>
                  </label>
                </div>
                <button className="btn" onClick={() => run(distinct, code)}>Run probe</button>
              </>
            )}
            {tested && <p role="status" className="notice caution">
              {probe.status === "error" ? "Inconclusive. The probe exited 10. Reserve that code for rejection."
                : "Survived. With a shared error, the first and fourth objects are identical. Change the input."}
            </p>}
          </>
        )}
        {stage === "repair" && (
          <>
            <h2>2. Replay the counterexample</h2>
            <p role="status" className="notice caution">Falsified · {probe.failures.join(", ")} · Exit {probe.code}</p>
            <p>The worker saved the first error. Have it throw the current error when retries run out.
              The engine must replay the captured file before a fresh verifier round.</p>
            <details><summary>Inspect the captured probe and helper</summary>
              <pre className="codeblock">{sources["probe.mjs"]}{"\n"}{sources["outage.mjs"]}</pre>
            </details>
            <button className="btn" onClick={() => {
              if (control.status === "passed") advance("promote");
              else warn("The saved probe still rejects this repair.");
            }}>
              {assisted ? "Request the repair and replay" : "Throw the current error and replay"}
            </button>
            {warning && <p role="status">{warning}</p>}
          </>
        )}
        {stage === "promote" && (
          <>
            <h2>3. Keep the discovery</h2>
            <p role="status" className="notice positive">Replay passed · Fresh probe survived · Exit {active.code}</p>
            <p>Inspect the proposed evaluator. The guard protects the saved file and the existing
              all-pass rule requires it on every turn.</p>
            <pre className="codeblock">{stringify(evaluator)}</pre>
            <button className="btn" onClick={() => advance("validate")}>
              {assisted ? "Approve promotion" : "Promote round 0"}
            </button>
          </>
        )}
        {stage === "validate" && (
          <>
            <h2>4. Validate the regression</h2>
            <p>Autonomous preflight found an unmapped check. How should we prove the new evaluator works?</p>
            <div className="choices">
              <button className="btn secondary" onClick={() => warn("A passing control alone cannot show whether the check catches the original bug.")}>
                Run the fixed client alone
              </button>
              <button className="btn secondary" onClick={validate}>
                Bind the evaluator in checks.yaml and test both clients
              </button>
            </div>
            {warning && <p className="notice caution" role="status">{warning}</p>}
          </>
        )}
        {stage === "complete" && (
          <>
            <h2>Now the primary checks catch the mistake</h2>
            <div className="results" role="status">
              <div><b>First client</b>Original check passed · Promoted probe rejected with exit {probe.code}</div>
              <div><b>Repaired control</b>Both checks passed · Exit {control.code}</div>
            </div>
            <p>The verifier can now look for a different mistake. This exercise covers a synchronous outage
              with a fake clock. Real network timing remains untested.</p>
            <button className="btn" onClick={() => downloadZip("retry-challenge.zip", challengeArchive())}>
              ↓ Download both projects
            </button>
            <p className="hint">Start with discovery/README.md to replay the CLI workflow. Compare it
              with strengthened/ for the validated regression. Your lesson 8 download is unchanged.</p>
            <button className="link" onClick={() => { advance("probe"); vary(false); show(false); warn(""); }}>
              Try the exercise again
            </button>
          </>
        )}
      </div>
      {assisted && <TryLocally index={8} draft={draft} />}
    </>
  );
}
