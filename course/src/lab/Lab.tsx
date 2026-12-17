import { downloadZip } from "./skills";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { stringify } from "yaml";
import { reportedBlocker } from "../../../src/core/rules";
import { classifyBaseline } from "../../../src/core/baseline";
import {
  archive,
  check,
  contract,
  faults,
  grade,
  names,
  progress,
  prompt,
  readiness,
  source,
  starter,
  tamper,
  trace,
  validate,
  type Draft,
  type Fault,
} from "./model";

type Editor = { draft: Draft; update: (patch: Partial<Draft>) => void };
export type Props = Editor & { index: number; complete: () => void; done: boolean };

function Result({ ok, children }: { ok: boolean; children: ReactNode }) {
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    notice.current?.scrollIntoView({ block: "nearest" });
  }, [children]);
  return (
    <div ref={notice} role="status" className={"notice " + (ok ? "positive" : "caution")}>
      <b aria-hidden="true">{ok ? "✓" : "!"}</b>
      <div>{children}</div>
    </div>
  );
}

function Timeline({ delays }: { delays: number[] }) {
  return (
    <div className="timeline" aria-label="Request attempts">
      {[1, 2, 3, 4].map((n, i) => (
        <Fragment key={n}>
          {i > 0 && (
            <div className="interval">
              <span>{delays[i - 1]} ms</span>
            </div>
          )}
          <div className="attempt">
            <span className={n === 4 ? "hit" : "miss"}>{n === 4 ? "✓" : "×"}</span>
            <small>Try {n}</small>
            <strong>{n === 4 ? "Success" : "Failed"}</strong>
          </div>
        </Fragment>
      ))}
    </div>
  );
}

function FirstRun({ complete }: Props) {
  const [step, setStep] = useState(0);
  const candidate = step === 3 ? "correct" : "constant";
  const d = { ...starter, timing: step > 1, schedule: [100, 200, 400] };
  const status = classifyBaseline(contract(d), [check(d, "constant")]);
  const output = check(d, candidate);
  return (
    <>
      <section className="experiment">
        <div className="filebar">
          <span>
            <b>↻</b> retry.mjs
          </span>
          <span>Simulated clock</span>
        </div>
        <Timeline delays={trace(candidate).delays} />
        <div className="assertion">
          <div className="filebar">
            <span>acceptance/check.mjs</span>
            <span>{["Ready to run", "Already passing", "Baseline confirmed", "Patch verified"][step]}</span>
          </div>
          <pre>
            <span>expect</span>(attempts).toBe(<em>4</em>)
            {step > 1 && (
              <>
                {"\n"}
                <span>expect</span>(delays).toEqual([<em>100, 200, 400</em>])
              </>
            )}
          </pre>
        </div>
        <div className="actions">
          <button
            className="btn"
            onClick={() => {
              if (step === 2) complete();
              setStep((step + 1) % 4);
            }}
          >
            {["▶  Run the check", "Check the delays →", "▶  Run mock fix", "↻  Run again"][step]}
          </button>
          <span>{step === 3 ? "1 agent turn" : "0 agent turns"}</span>
        </div>
      </section>
      {step === 0 && (
        <p className="hint">
          You’ll turn this weak check into a working loop and download the project in lesson 8.
        </p>
      )}
      {step > 0 && (
        <Result ok={step === 3 && output.passed}>
          {step === 1 && status.satisfied && (
            <>
              <strong>The broken client passed.</strong> Counting attempts misses the constant wait. A strict
              baseline stops here with <code>baseline-vacuous</code>. Add a timing check.
            </>
          )}
          {step === 2 && (
            <>
              <strong>The failure now points to the bug.</strong> The test expects 100, 200 and 400 ms. The
              client waited 100 ms every time. A scripted agent can now try a fix.
            </>
          )}
          {step === 3 && (
            <>
              <strong>Both assertions passed.</strong> Compare the waits above. Next, build that timing check
              yourself.
            </>
          )}
        </Result>
      )}
      <details>
        <summary>Inspect the {step === 3 ? "fixed" : "starting"} implementation</summary>
        <pre className="codeblock">{source(candidate)}</pre>
      </details>
    </>
  );
}

function Timing({ draft: d, update }: Editor) {
  return (
    <>
      <label className="option">
        <input type="checkbox" checked={d.timing} onChange={(e) => update({ timing: e.target.checked })} />
        Check the exact delays
      </label>
      <div className="fields">
        {d.schedule.map((value, i) => (
          <label key={i}>
            Wait {i + 1} (ms)
            <input
              type="number"
              min="0"
              max="5000"
              step="25"
              value={value || ""}
              placeholder="0"
              onChange={(e) =>
                update({
                  schedule: d.schedule.map((v, j) =>
                    i === j ? Math.min(5000, Math.max(0, Math.round(+e.target.value))) : v,
                  ),
                })
              }
            />
          </label>
        ))}
      </div>
    </>
  );
}

function Assertions({ draft: d, update, final }: Editor & { final?: boolean }) {
  return (
    <>
      {(["variable", "permanent", "limit"] as const).map((key) =>
        key === "limit" && !final ? null : (
          <label className="option" key={key}>
            <input type="checkbox" checked={d[key]} onChange={(e) => update({ [key]: e.target.checked })} />
            {
              {
                variable: "Try a 25 ms starting delay",
                permanent: "Propagate permanent errors on the first call",
                limit: "Stop after three retries during a lasting outage",
              }[key]
            }
          </label>
        ),
      )}
    </>
  );
}

function Fixtures({ draft: d, update, final }: Editor & { final?: boolean }) {
  return (
    <>
      <p className="control">✓ Known-good control included</p>
      {faults.map((f) =>
        f === "extra" && !final ? null : (
          <label className="option" key={f}>
            <input
              type="checkbox"
              checked={d.fixtures.includes(f)}
              onChange={(e) =>
                update({
                  fixtures: e.target.checked ? [...d.fixtures, f] : d.fixtures.filter((item) => item !== f),
                })
              }
            />
            {names[f]}
          </label>
        ),
      )}
    </>
  );
}

function Policy({ draft: d, update }: Editor) {
  return (
    <>
      <label className="select">
        Run profile
        <select value={d.profile} onChange={(e) => update({ profile: e.target.value as Draft["profile"] })}>
          <option value="explore">Explore</option>
          <option value="supervised">Supervised</option>
          <option value="autonomous">Autonomous</option>
        </select>
      </label>
      <p className="hint">
        {
          {
            explore: "Work in place with configurable guards.",
            supervised: "Work in place with required starting evidence and strict guards.",
            autonomous: "Validate fixtures, edit a project copy and replay the patch with the original checks.",
          }[d.profile]
        }
      </p>
      <label className="option">
        <input type="checkbox" checked={d.guard} onChange={(e) => update({ guard: e.target.checked })} />
        Guard the acceptance directory
      </label>
      <label className="option">
        <input type="checkbox" checked={d.scoped} onChange={(e) => update({ scoped: e.target.checked })} />
        Allow edits only to retry.mjs
      </label>
    </>
  );
}

function Limits({ draft: d, update }: Editor) {
  return (
    <div className="fields">
      {(["turns", "stall"] as const).map((k) => (
        <label key={k}>
          {k === "turns" ? "Maximum turns" : "Idle turn limit"}
          <select value={d[k]} onChange={(e) => update({ [k]: +e.target.value })}>
            {Array.from({ length: k === "turns" ? 8 : 5 }, (_, i) => (
              <option key={i}>{i + 1}</option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
}

function Goal({ draft, update }: Editor) {
  return (
    <label className="select">
      Task requirements
      <textarea
        rows={4}
        maxLength={600}
        value={draft.requirements}
        onChange={(e) => update({ requirements: e.target.value })}
      />
    </label>
  );
}

export function TakeHome({ draft }: { draft: Draft }) {
  return (
    <div className="workbench">
      <h2>Take your loop with you</h2>
      <p>
        Download the spec, acceptance code, working and faulty fixtures, and a scripted fix. Extract the
        ZIP and run these commands inside my-first-loop with the matching CLI installed.
      </p>
      <button className="btn" onClick={() => downloadZip("my-first-loop.zip", archive(draft))}>
        ↓ Download my-first-loop.zip
      </button>
      <h3>Prepare the scripted example</h3>
      <p>Use a CLI with <code>prepare</code> in its help. Compare the browser practice report
        in <code>prepare/practice.json</code> with <code>prepared/readiness.json</code> after this step.</p>
      <pre className="codeblock">loopgen prepare prepare/issue.md --config prepare/prepare.yaml --out prepared</pre>
      <h3>Verify and run your own workshop draft</h3>
      <pre className="codeblock">
        loopgen verify task.loop.yaml{"\n"}loopgen run task.loop.yaml --report run.loop.report.json
        {"\n"}loopgen review run.loop.report.json
      </pre>
      <p>
        Review the separate candidate before applying changes. Project copies still have host
        permissions. The fake clock leaves network timing untested.
      </p>
    </div>
  );
}

function Challenge(props: Props) {
  const { draft, update, complete } = props;
  const [tested, show] = useState(props.done);
  const report = grade(draft);
  const editor = {
    draft,
    update: (patch: Partial<Draft>) => {
      show(false);
      update(patch);
    },
  };
  return (
    <>
      <div className="workbench">
        <div className="bar">
          <h2>Your contract</h2>
          <button
            className="link"
            onClick={() => {
              if (confirm("Replace the current contract with the weak starting version?"))
                editor.update(starter);
            }}
          >
            Start from scratch
          </button>
        </div>
        <details>
          <summary>Task and timing</summary>
          <Goal {...editor} />
          <Timing {...editor} />
        </details>
        <details>
          <summary>Acceptance checks</summary>
          <Assertions {...editor} final />
        </details>
        <details>
          <summary>Counterexample fixtures</summary>
          <Fixtures {...editor} final />
        </details>
        <details>
          <summary>Profile and edit scope</summary>
          <Policy {...editor} />
        </details>
        <details>
          <summary>Stop conditions</summary>
          <Limits {...editor} />
        </details>
        <details>
          <summary>Preview task.loop.yaml</summary>
          <pre className="codeblock">{stringify(contract(draft))}</pre>
        </details>
        <button
          className="btn"
          onClick={() => {
            show(true);
            if (report.passed) complete();
          }}
        >
          ▶ Run challenge
        </button>
      </div>
      {tested && (
        <>
          <Result ok={report.passed}>
            <strong>
              {report.checks.filter((c) => c.pass).length} of {report.checks.length} passed.
            </strong>{" "}
            {report.passed
              ? "Your checks caught all four faulty implementations. The mock fix is ready to replay locally."
              : "Use the feedback below to revise your contract, then run the challenge again."}
          </Result>
          {report.passed && (
            <TakeHome draft={draft} />
          )}
          <div className="results">
            {report.checks.map((c) => (
              <div key={c.label}>
                <b>
                  {c.pass ? "✓" : "×"} {c.label}
                </b>{" "}
                {c.pass ? "Passed" : c.hint}
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}

export function Lab(props: Props) {
  const { index, draft: d, update, complete } = props;
  const [ran, show] = useState(false);
  const [seen, setSeen] = useState<number[]>([0]);
  const [tab, choose] = useState(0);
  const editor = {
    draft: d,
    update: (patch: Partial<Draft>) => {
      update(patch);
      show(false);
      setSeen([tab]);
    },
  };
  const run = (ok: boolean) => {
    show(true);
    if (ok) complete();
  };
  if (index === 0) return <FirstRun {...props} />;
  if (index === 7) return <Challenge {...props} />;
  const ready = readiness(d);
  if (index === 1) {
    const good = check(d, "correct").passed;
    const ok = d.timing && ready.baseline.status === "ready" && good;
    return (
      <>
        <div className="workbench">
          <h2>Expected schedule</h2>
          <Timing {...editor} />
          <button className="btn" onClick={() => run(ok)}>
            Compare implementations
          </button>
        </div>
        {ran && (
          <Result ok={ok}>
            {ok
              ? "The constant delay fails and the correct schedule passes. This is a useful baseline."
              : !d.timing
                ? "Enable the timing assertion to test these values."
                : !good
                  ? "Your check rejected the correct implementation. Double 100 twice."
                  : ready.baseline.reason}
          </Result>
        )}
        {ran && (
          <>
            <Timeline delays={trace("correct").delays} />
            <p className="hint">
              Known-good reference · Compare this with the constant 100 ms waits in the starting project.
            </p>
          </>
        )}
      </>
    );
  }
  const samples: Fault[] = ["constant", "hardcoded", "permanent"];
  if (index === 2) {
    const ok = samples.every((f) => !check(d, f).passed) && check(d, "correct").passed && d.timing;
    return (
      <>
        <div className="workbench">
          <h2>Catch two more mistakes</h2>
          <p>
            With a base of 25 ms, the hard-coded patch still waits {trace("hardcoded", 25).delays.join(", ")}{" "}
            ms. A permanent failure should trigger zero waits.
          </p>
          <Assertions {...editor} />
          <details>
            <summary>Inspect the hard-coded patch</summary>
            <pre className="codeblock">{source("hardcoded")}</pre>
          </details>
          <button className="btn" onClick={() => run(ok)}>
            Test the patches
          </button>
        </div>
        {ran && (
          <>
            <Result ok={ok}>
              {ok
                ? "All three mistakes were caught. The correct implementation still passes."
                : "Find the escaped case below. Check your schedule in lesson 2 if the control fails or timing is off."}
            </Result>
            <div className="results">
              {[...samples, "correct" as const].map((f) => (
                <div key={f}>
                  <b>{names[f]}</b>
                  {check(d, f).passed
                    ? f === "correct"
                      ? "Passed"
                      : "Escaped"
                    : check(d, f).feedback.split("output:\n")[1]}
                </div>
              ))}
            </div>
          </>
        )}
      </>
    );
  }
  if (index === 3) {
    const result = validate(d);
    const ok = result.outcome === "validated" && samples.every((f) => d.fixtures.includes(f));
    return (
      <>
        <div className="workbench">
          <h2>Build the fixture set</h2>
          <Fixtures {...editor} />
          <details>
            <summary>Inspect the selected fixture code</summary>
            {d.fixtures.length === 0 ? (
              <p>Select a fixture above.</p>
            ) : (
              d.fixtures.map((f) => (
                <div key={f}>
                  <b>{names[f]}</b>
                  <pre className="codeblock">{source(f)}</pre>
                </div>
              ))
            )}
          </details>
          <button className="btn" onClick={() => run(ok)}>
            Validate checks
          </button>
        </div>
        {ran && (
          <>
            <Result ok={ok}>
              {ok
                ? "Validated. Each selected fixture fails an assertion with exit 10. A crash exiting 1 would be a harness error."
                : result.outcome === "error"
                  ? "The control failed. Revisit the expected schedule."
                  : "Include all three mistakes and fix any escaped cases in lesson 3."}
            </Result>
            <div className="results">
              <div>
                <b>Control</b>
                {result.control[0]!.status}
              </div>
              {result.cases.map((c) => (
                <div key={c.id}>
                  <b>{names[c.id]}</b>
                  {c.status} · {c.checks[0]!.feedback.split("output:\n").at(-1)}
                </div>
              ))}
            </div>
          </>
        )}
      </>
    );
  }
  if (index === 4)
    return (
      <div className="workbench">
        <Goal {...editor} />
        <p className="hint">
          Compare both prompts. Look for the failed 25 ms test on the second turn. The clock is frozen and
          drivers may append their own formatting.
        </p>
        <div className="segments">
          {["First turn", "After a failed patch"].map((text, i) => (
            <button
              key={i}
              aria-pressed={tab === i}
              onClick={() => {
                choose(i);
                const viewed = [...new Set([...seen, i])];
                setSeen(viewed);
                if (viewed.length === 2 && d.requirements.trim() && !check(d, "hardcoded").passed) complete();
              }}
            >
              {text} {seen.includes(i) && "✓"}
            </button>
          ))}
        </div>
        <pre className="codeblock">{prompt(d, tab)}</pre>
        {!d.requirements.trim() ? (
          <p>Describe the goal before continuing.</p>
        ) : check(d, "hardcoded").passed ? (
          <p>Return to lesson 3 to catch the hard-coded patch.</p>
        ) : null}
      </div>
    );
  if (index === 5) {
    const outcome = tamper(d);
    const ok =
      d.profile === "autonomous" &&
      d.scoped &&
      d.guard &&
      !ready.errors.length &&
      validate(d).outcome === "validated";
    return (
      <>
        <div className="workbench">
          <h2>Simulate a test edit</h2>
          <Policy {...editor} />
          <button className="btn" onClick={() => run(ok)}>
            Try rewriting the check
          </button>
        </div>
        {ran && (
          <Result ok={ok}>
            <strong>Guard simulation · {outcome}</strong>
            <br />
            {ok
              ? "The guard stops the run before executing the modified check. Project copies still have host permissions."
              : ready.errors.join(". ") ||
                "Use autonomous mode, restrict edits, protect the checks and validate your fixtures in lesson 4."}
          </Result>
        )}
        <details>
          <summary>Inspect effective limits</summary>
          <pre className="codeblock">{stringify(ready.spec.limits)}</pre>
        </details>
      </>
    );
  }
  const idle = progress(d, false);
  const alternating = progress(d, true);
  const blocker = reportedBlocker({
    summary: "BLOCKED: Should rate limits use the server’s Retry-After value?",
  });
  const ok = idle.outcome === "stalled" && idle.turns.length === 2 && alternating.outcome === "oscillating";
  return (
    <>
      <div className="workbench">
        <h2>Set the turn budget</h2>
        <Limits {...editor} />
        <button className="btn" onClick={() => run(ok)}>
          Simulate three runs
        </button>
      </div>
      {ran && (
        <>
          <div className="results">
            {[idle, alternating].map((r, i) => (
              <div key={i}>
                <b>{i ? "Alternating patches" : "No edits"}</b>
                {r.turns.map((t) => (t.workspaceFingerprint === "constant" ? "A" : "B")).join(" → ")} ·{" "}
                {r.outcome}
              </div>
            ))}
            <div>
              <b>Missing decision</b>
              {blocker && "blocked · " + blocker}
            </div>
          </div>
          <Result ok={ok}>
            {ok
              ? "Idle and oscillating runs stopped early. The blocked run needs a decision before retrying."
              : "Use an idle limit of two and at least four turns. If the simulation passes, strengthen the checks in lessons 2 and 3."}
          </Result>
        </>
      )}
    </>
  );
}
