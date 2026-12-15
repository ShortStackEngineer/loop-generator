import { lazy, Suspense, useEffect, useState } from "react";
import { lessons } from "./modules";
import { empty, load, save } from "./progress";
import { Assisted } from "./lab/Assisted";
import { Lab } from "./lab/Lab";
import { prerequisites, type Draft } from "./lab/model";

const ChallengeLesson = lazy(() => import("./lab/ChallengeLesson"));

function route(fallback: number) {
  const index = lessons.findIndex((m) => "#/" + m.id === location.hash);
  return index < 0 ? fallback : index;
}

export function App() {
  const [state, set] = useState(() => {
    const previous = load();
    return { ...previous, current: route(previous.current) };
  });
  const [revision, refresh] = useState(0);
  const [stored, setStored] = useState(true);
  const [menu, showMenu] = useState(false);
  const { current, completed, draft } = state;
  const lesson = lessons[current]!;
  const guideBase = import.meta.env.DEV
    ? "https://shortstackengineer.github.io/loop-generator/docs/"
    : "../docs/";
  const Extra = lesson.extra?.[1];
  const done = completed.includes(current);
  const next = lessons[current + 1];
  const bonus = lesson.id === "challenge";
  const core = lessons.filter(m => m.id !== "challenge");
  useEffect(() => {
    setStored(save(state));
  }, [state]);
  useEffect(() => {
    function change() {
      set((s) => ({ ...s, current: route(0) }));
      showMenu(false);
      window.scrollTo(0, 0);
      document.querySelector("main")?.focus({ preventScroll: true });
    }
    addEventListener("hashchange", change);
    return () => removeEventListener("hashchange", change);
  }, []);
  useEffect(() => {
    document.title = lesson.title + " · loop-generator workshop";
  }, [lesson]);
  function complete() {
    set((s) => (s.completed.includes(current) ? s : { ...s, completed: [...s.completed, current] }));
  }
  function update(patch: Partial<Draft>) {
    set((s) => ({
      ...s,
      draft: { ...s.draft, ...patch },
      completed: s.completed.filter((i) => i !== 7 && i !== current),
    }));
  }
  function reset() {
    if (confirm("Reset this workshop? Your saved contract and lesson progress will be cleared.")) {
      set(empty);
      refresh((n) => n + 1);
      window.scrollTo(0, 0);
      location.hash = "/big-picture";
      showMenu(false);
    }
  }
  return (
    <div className="workshop">
      <header className="top">
        <a className="wordmark" href="#/big-picture">
          <svg
            viewBox="0 0 36 36"
            width="33"
            height="33"
            fill="none"
            stroke="currentColor"
            strokeWidth="3.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M30 16A12 12 0 0 0 9 10L5 15m0-8v8h8M6 20a12 12 0 0 0 21 6l4-5m0 8v-8h-8" />
          </svg>
          loop-generator
        </a>
        <span className="section-name">Workshop</span>
        <a className="docs" href={guideBase + "getting-started.html"}>
          Documentation ↗
        </a>
        <button className="toggle" aria-expanded={menu} onClick={() => showMenu(!menu)}>
          Lessons {menu ? "−" : "+"}
        </button>
      </header>
      <div className="frame">
        <aside className={menu ? "rail open" : "rail"}>
          <div className="rail-head">
            <strong>Build a trustworthy loop</strong>
            <div className="track">
              {core.map((m, i) => (
                <i key={m.id} className={completed.includes(i) ? "filled" : ""} />
              ))}
            </div>
            <small>{completed.filter(i => i < core.length).length} of {core.length} complete · 36 min workshop</small>
          </div>
          <nav aria-label="Workshop lessons">
            {lessons.map((m, i) => (
              <a
                key={m.id}
                aria-current={i === current ? "step" : undefined}
                href={"#/" + m.id}
                onClick={() => showMenu(false)}
              >
                <span className={completed.includes(i) ? "number earned" : "number"}>
                  {completed.includes(i) ? "✓" : i + 1}
                </span>
                {m.id === "challenge" ? <span><small>Optional</small><br />{m.title}</span> : m.title}
              </a>
            ))}
          </nav>
          <div className="persistence">
            <small>{stored ? "Progress saved on this device" : "Progress is temporary in this browser"}</small>
            <button onClick={reset}>Reset workshop</button>
          </div>
        </aside>
        <main tabIndex={-1} key={lesson.id + revision}>
          <div className="eyeline">
            <span>{bonus ? "Optional · 09" : `Lesson 0${current + 1} / 08`}</span> <b>·</b> {lesson.minutes} min
            <a href={guideBase + lesson.doc}>Read the guide ↗</a>
          </div>
          <h1>{lesson.title}</h1>
          <div className="segments paths" role="group" aria-label="Workshop path">
            {[
              { label: "Delegate with skills", assisted: true },
              { label: "Build it yourself", assisted: false },
            ].map(({ label, assisted }) => (
              <button
                key={label}
                aria-pressed={state.assisted === assisted}
                onClick={() => set((s) => ({ ...s, assisted }))}
              >
                {label}
              </button>
            ))}
          </div>
          {state.assisted ? (
            <p className="hint">
              Scripted practice · No model calls. {bonus ? "This example leaves your draft intact." : "Both paths share your draft and progress."}
            </p>
          ) : (
            <p className="intro">{lesson.intro}</p>
          )}
          {!bonus && current >= 2 && (current < 7 || state.assisted) && !completed.includes(current - 1) && !done && (
            <details className="catchup">
              <summary>Joining at this lesson?</summary>
              <p>
                Load the earlier exercise settings to follow along. This replaces the earlier settings in your
                draft and keeps your progress.
              </p>
              <button
                className="btn secondary"
                onClick={() => {
                  update(prerequisites(current));
                  refresh((n) => n + 1);
                }}
              >
                Load earlier settings
              </button>
            </details>
          )}
          {bonus ? (
            <Suspense fallback={<p role="status">Loading the retry example…</p>}>
              <ChallengeLesson assisted={state.assisted} done={done} complete={complete} draft={draft} />
            </Suspense>
          ) : state.assisted ? (
            <Assisted index={current} draft={draft} update={update} complete={complete} done={done} />
          ) : (
            <Lab index={current} draft={draft} update={update} complete={complete} done={done} />
          )}
          <footer className="lesson-end">
            <span aria-live="polite">{done ? "✓ Exercise complete" : "Try the exercise above"}</span>
            {next && (
              <a className={done ? "btn" : "skip"} href={"#/" + next.id}>
                {next.id === "challenge" ? "Optional" : done ? "Next" : "Preview"} · {next.title} →
              </a>
            )}
            {!next && <a href="#/big-picture">Back to the first loop ↑</a>}
          </footer>
          {Extra && (
            <details className="extra">
              <summary>Optional practice · {lesson.extra![0]}</summary>
              <Extra />
            </details>
          )}
          <p className="boundary">
            This workshop runs JavaScript checks locally. Agent edits, file protection and time are simulated.
            No credentials or installation required.
          </p>
        </main>
      </div>
    </div>
  );
}
