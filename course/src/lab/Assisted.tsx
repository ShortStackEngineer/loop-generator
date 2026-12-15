import { downloadZip, skillPack } from "./skills";
import { useState } from "react";
import { stringify } from "yaml";
import { TakeHome, type Props } from "./Lab";
import { contract, grade, starter } from "./model";
import { canAccept, evidence, localPrompt, reviews, revision } from "./delegation";
import type { Progress } from "../progress";

type Host = Progress["host"];
type Options = { host: Host; setHost: (host: Host) => void };

function TryLocally({ index, host, setHost, draft }: Props & Options) {
  const [goal, setGoal] = useState(draft.requirements);
  const [status, setStatus] = useState("");
  const text = localPrompt(index, host, goal);
  return (
    <details className="extra">
      <summary>Try this in {host} · Copy a prompt</summary>
      <p>
        Open the loop-generator checkout or download and extract the skills. Copy the six folders inside{" "}
        <code>skills/</code> into your project’s <code>{host === "Codex" ? ".agents" : ".grok"}/skills/</code>{" "}
        without replacing existing work. Start a new session. Make the matching loopgen CLI available.
      </p>
      <div className="segments">
        {(["Codex", "Grok"] as const).map((h) => (
          <button
            key={h}
            aria-pressed={host === h}
            onClick={() => {
              setHost(h);
              setStatus("");
            }}
          >
            {h}
          </button>
        ))}
      </div>
      <button className="btn secondary" onClick={() => downloadZip("loopgen-skills.zip", skillPack())}>
        ↓ Download skills for {host}
      </button>
      <label className="select">
        Describe your goal for the local assistant
        <textarea
          rows={4}
          value={goal}
          onChange={(e) => {
            setGoal(e.target.value);
            setStatus("");
          }}
        />
      </label>
      <p className="hint">
        Editing the goal adapts the local prompt. The scripted practice stays on the retry example.
      </p>
      <pre className="codeblock">{text}</pre>
      <button
        className="btn secondary"
        disabled={!goal.trim()}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setStatus("Copied");
          } catch {
            setStatus("Select the prompt above and copy it manually.");
          }
        }}
      >
        Copy prompt
      </button>{" "}
      <span role="status">{status}</span>
      <p>
        Both assistants can author a loop. The exported project uses the offline mock driver. A real run needs a
        configured driver and may cost money. Review commands before verification because they run on your
        machine.
      </p>
      <p>
        For an entire app, ask <code>frame-app</code> to plan the build order first. Use <code>add-driver</code>{" "}
        only when extending loop-generator with a new backend.
      </p>
    </details>
  );
}

function Audit({ draft, update, complete, done }: Props) {
  const [tested, test] = useState(done);
  const report = grade(draft);
  return (
    <>
      <p>
        Inspect the proposal. Can an implementation retry once too often and still pass? Ask for revisions, then
        review the evidence before accepting.
      </p>
      <details>
        <summary>Inspect proposed task.loop.yaml</summary>
        <pre className="codeblock">{stringify(contract(draft))}</pre>
      </details>
      <button className="btn" onClick={() => test(true)}>
        Run the challenge
      </button>
      {tested && (
        <>
          <div className="results" aria-live="polite">
            {report.checks.map((c) => (
              <div key={c.label}>
                <b>
                  {c.pass ? "✓" : "×"} {c.label}
                </b>{" "}
                {c.pass ? "Passed" : c.hint}
              </div>
            ))}
          </div>
          {!report.passed && (
            <div className="btn-row">
              {!draft.limit && (
                <button
                  className="btn secondary"
                  onClick={() => {
                    update({ limit: true });
                    test(false);
                  }}
                >
                  Require three retries and the last error
                </button>
              )}
              {!draft.fixtures.includes("extra") && (
                <button
                  className="btn secondary"
                  onClick={() => {
                    update({ fixtures: [...draft.fixtures, "extra"] });
                    test(false);
                  }}
                >
                  Add a faulty fourth-retry fixture
                </button>
              )}
              <p className="hint">
                For gaps from earlier lessons, revisit their proposals or switch to Build it yourself to edit
                the contract here.
              </p>
            </div>
          )}
          {report.passed &&
            (done ? (
              <TakeHome draft={draft} />
            ) : (
              <button className="btn" onClick={complete}>
                Accept verified contract
              </button>
            ))}
        </>
      )}
    </>
  );
}

export function Assisted(props: Props & Options) {
  const { index, draft, update, complete, done } = props;
  const review = reviews[index]!;
  const [reply, setReply] = useState<"weak" | "strong" | null>(null);
  const patch = revision(index, draft);
  const candidate = { ...draft, ...patch };
  const ready = canAccept(index, candidate);
  return (
    <>
      <div className="workbench conversation">
        <h2>
          Ask <code>{review.skill}</code>
        </h2>
        <p>
          {index === 0 && starter.requirements + " "}
          {review.request}
        </p>
        <div className="proposal">
          <b>Skill proposal</b>
          <p>{review.proposal}</p>
        </div>
        {"weak" in review ? (
          <>
            <h3>How would you respond?</h3>
            <div className="choices">
              {(index % 2 ? (["strong", "weak"] as const) : (["weak", "strong"] as const)).map((choice) => (
                <button
                  key={choice}
                  className="btn secondary"
                  aria-pressed={reply === choice}
                  onClick={() => setReply(choice)}
                >
                  {review[choice]}
                </button>
              ))}
            </div>
            <div aria-live="polite">
              {reply === "weak" && <p className="notice caution">{review.why}</p>}
              {reply === "strong" && (
                <>
                  <h3>Revised proposal</h3>
                  <p>{review.revision}</p>
                  <pre className="codeblock">{evidence(index, candidate)}</pre>
                  {!ready && (
                    <p className="notice caution">
                      Earlier checks are missing or inconsistent. Revisit earlier lessons or switch to Build it
                      yourself to repair the draft.
                    </p>
                  )}
                  <button
                    disabled={!ready}
                    className="btn"
                    onClick={() => {
                      if (Object.keys(patch).length) update(patch);
                      complete();
                      setReply(null);
                    }}
                  >
                    Accept revision
                  </button>
                </>
              )}
              {done && !reply && (
                <p className="notice positive">✓ Lesson complete. Continue with this draft in either path.</p>
              )}
            </div>
          </>
        ) : (
          <Audit {...props} />
        )}
      </div>
      <TryLocally {...props} />
    </>
  );
}
