# Observing runs

Evaluators tell you *what* failed; the trace tells you *why the agent didn't fix it*. Every run can stream its telemetry — loop outcomes, iteration diffs, and the agent's inner tool-call trajectory — to a JSONL file, standard OTLP spans, or a custom observer you write yourself.

<!-- id: layers -->
## Three layers of evidence

A run produces evidence at three depths, each answering a different question:

| Layer | What it holds | Question it answers |
| --- | --- | --- |
| **Outcome** | `LoopReport`: outcome, reason, warnings, total usage, overall diff, replay/challenge status | Did it work, and can I trust the green? |
| **Iteration** | Per-iteration evaluations, changed files, diff stat, stop reason, usage | Which check blocked the loop, and when? |
| **Trajectory** | `AgentEvent` stream: turns, model messages, tool calls and results, errors | What was the agent actually *doing* inside that turn? |

The first two layers live in `--report run.json`. Observability adds the third: drivers emit a vendor-neutral event stream from inside `driver.run()`, and the engine forwards it tagged with the run ID and iteration. Forwarding is isolated so a throwing sink can never fail a run.

<!-- id: trace -->
## The quickest path: `--trace`

```bash
npm run loopgen -- run my.loop.yaml --trace run-trace.jsonl
```

This writes a JSONL execution trace — one JSON object per line, across five record kinds: `run.start`, `agent.event`, `iteration.end`, `signal`, and `run.end`. Trust-guard warnings become `signal` records (deduplicated, iteration scope preferred over run scope), so a suspicious green is visible in the trace as well as the terminal.

Try it offline:

```bash
npm run loopgen -- run examples/building-blocks/mock-demo.loop.yaml --trace trace.jsonl
```

<!-- id: observers -->
## Observers in the spec

For anything beyond a one-off trace file, declare observers in your `.loop.yaml`. An **Observer** is the fourth plug-in point alongside drivers, evaluators, and task types, using the same `uses` / `as` / `options` syntax:

```yaml
observability:
  observers:
    - uses: jsonl
      options: { file: trace.jsonl }
    - uses: otlp
      options:
        file: trace.otlp.json
        endpoint: http://localhost:4318/v1/traces
```

Observers obey four guarantees:

- **Non-interfering** — hooks are isolated so a broken observer degrades telemetry without ever changing a run's pass/fail outcome.
- **Preflighted** — invalid observer options fail before any agent budget is spent.
- **Flushed on every exit** — `onRunEnd` may be async, is awaited before `run` resolves, and fires on every terminal outcome (not just `success`).
- **Opt-in** — the `observability:` block is optional; existing specs are unaffected.

<!-- id: jsonl -->
## The `jsonl` observer

The offline default. It writes the same JSONL execution trace as `--trace`, keyed by the engine's run ID so traces correlate directly with `LoopReport`.

| Option | Default | Meaning |
| --- | --- | --- |
| `file` | `loopgen-trace.jsonl` | Output trace path; relative paths resolve against the run's base directory. |

<!-- id: otlp -->
## The `otlp` observer

Assembles each run into standard OTLP/JSON spans with **zero OpenTelemetry SDK dependencies**. The span tree nests four levels — **run → iteration → turn → tool call** — attaching model output on turn spans and trust warnings as span events. Drivers without turn detail produce a flatter tree with tool spans directly under the iteration.

| Option | Default | Meaning |
| --- | --- | --- |
| `file` | `loopgen-trace.otlp.json` | Output file; relative paths resolve against the run's base directory. |
| `serviceName` | `loop-generator` | `service.name` resource attribute on emitted spans. |
| `endpoint` | — | OTLP/HTTP traces URL to POST spans to verbatim (e.g. `http://localhost:4318/v1/traces`). Falls back to `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` / `OTEL_EXPORTER_OTLP_ENDPOINT`; omit for file-only export. |
| `headers` | — | Extra HTTP headers for authenticated collectors (e.g. API write keys). |
| `timeoutMs` | `10000` | Export HTTP POST timeout in milliseconds. |

Because output is standard OTLP, it plugs into Jaeger, Grafana Tempo, Honeycomb, agent-trace debuggers, or any collector you already run.

<!-- id: fidelity -->
## Driver event fidelity

Drivers emit what their underlying backend exposes and skip what they cannot observe — honesty over artificial uniformity:

| Driver | Trajectory detail |
| --- | --- |
| `claude-agent-sdk` | **Fine-grained, live.** Model messages, tool calls, and results stamped with agent turns (full 4-level OTLP tree). |
| `acp` | Live assistant text, tool calls, and completion status within one prompt turn; fresh sessions can report USD cost. Context occupancy stays in the raw report and is not added to token totals. |
| `codex` | Post-run turn boundaries, assistant messages, token usage when available, and terminal errors. |
| `github-copilot` | Coarser post-parse trajectory with turn-tagged model output (produces turn spans). |
| `grok` | Coarse post-parse trajectory and errors; flat on the iteration span. |
| `antigravity` | Final assistant response, reported usage, and errors after CLI exit, plus conversation ID for resume. |
| `cursor` | Final assistant response and errors after CLI exit; session IDs and usage included when supplied by the selected CLI. |
| `opencode` | Coarse post-parse trajectory and errors. |
| `mock` | Loop-level records only (no agent events or tool calls). |

<!-- id: custom -->
## Writing a custom observer

Implement `Observer` by returning a per-run session from `begin(info)` with any combination of `onIteration`, `onAgentEvent`, and `onRunEnd`, then register it on `registries.observers`:

```ts
import { type Observer, createDefaultRegistries, LoopEngine } from "loop-generator";

const slack: Observer = {
  name: "slack",
  begin({ runId, spec, log }) {
    return {
      onIteration(report) { /* per-iteration report */ },
      onAgentEvent(event, { iteration }) { /* live trajectory */ },
      async onRunEnd(report) {
        // awaited by the engine — safe to flush network exports
        await postToSlack(`${spec.name}: ${report.outcome}`);
      },
    };
  },
};

const registries = createDefaultRegistries();
registries.observers!.register(slack);
const engine = new LoopEngine(registries);
```

Keep hooks side-effect-only and non-throwing (the engine isolates every call regardless). Add an optional `preflight` method to validate observer options before a run spends tokens.

<!-- id: library -->
## Library seams

Embedding `LoopEngine` directly instead of running the CLI? Two lower-level seams are exported from `loop-generator`:

- **`RunOptions.onAgentEvent`** — direct callback for every driver event, tagged with `{ runId, iteration }` (the primitive observers build on).
- **`runWithTrace()` / `createTraceRecorder()`** — the trace recorder behind `--trace`, exported alongside `jsonlFileSink` and `arraySink` so it composes with your own callbacks.

Code contracts: [`src/observers/types.ts`](../src/observers/types.ts), [`src/observability/`](../src/observability/), and [`src/drivers/types.ts`](../src/drivers/types.ts).

<!-- id: prepare -->
## Preparation receipts (`loopgen prepare`)

Before an implementation run ever starts, [`loopgen prepare`](./authoring-loops.md#experimental-prepare-a-contract-from-an-issue-loopgen-prepare) writes its own audit trail to `readiness.json` — recording each drafting round's prompt revision, input hash, driver, elapsed time, and which faulty cases escaped or were caught (see the [scripted two-round example](../site/examples/prepare-ready.json)).

By default, preparation allows **2 refinement rounds** after the initial attempt and **5 minutes** overall. If you configure `maxCostUsd`, missing usage data fails closed rather than spending blind, and hitting the exact cap permits verifying completed work without starting another author call. Implementation and replay evidence are recorded separately when you run `loopgen run --report`.
