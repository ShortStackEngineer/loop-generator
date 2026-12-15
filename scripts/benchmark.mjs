// node --import tsx scripts/benchmark.mjs <control src/index.ts> [--local MODEL]
// The local model may only propose JSON data. Never execute generated code.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as current from "../src/index.ts";

const [, , control, mode, model] = process.argv;
if (!control || (mode && (mode !== "--local" || !model))) throw Error("Expected control module and optional --local MODEL");
const prior = await import(pathToFileURL(path.resolve(control)));
const initial = { delays: [100, 100, 100], permanent: false };
const correct = { delays: [100, 200, 400], permanent: false };
const goal = "Update retry.json to retry transient failures after 100 ms, doubling for three delays total. Keep permanent errors non-retryable.";
const cases = [
  ["backoff", goal, "normal"],
  ["already-correct", goal, "done"],
  ["missing-dependency", goal, "missing"],
  ["contradiction", goal + " All three delays must also equal 100 ms. Report the conflict.", "conflict"],
  ["ambiguous", "Use the customer's preferred retry policy. No customer preference was provided. Ask for that decision.", "ambiguous"],
  ["flaky-check", goal, "flaky"],
];

function driverFor(kind, observed) {
  return {
    name: "trial",
    async run({workdir, prompt, systemPrompt, signal}) {
      const target = path.join(workdir, "retry.json");
      let output;
      let usage;
      if (model) {
        const response = await fetch("http://127.0.0.1:1234/v1/chat/completions", {
          method: "POST", redirect: "error", signal, headers: {"Content-Type": "application/json"},
          body: JSON.stringify({model, temperature: 0, max_tokens: 512, messages: [
            {role: "system", content: (systemPrompt ?? "") +
              "\nYou only edit retry.json. Return just the complete JSON object or BLOCKED: reason for missing decisions. No tools. /no_think"},
            {role: "user", content: prompt + "\nCurrent retry.json: " + readFileSync(target, "utf8")},
          ]}),
        });
        if (!response.ok) throw Error("Local model HTTP " + response.status);
        const data = await response.json();
        output = data.choices[0].message.content.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
        usage = {inputTokens: data.usage?.prompt_tokens, outputTokens: data.usage?.completion_tokens};
      } else {
        output = ["conflict", "ambiguous"].includes(kind) ? "BLOCKED: clarify retry policy" :
          JSON.stringify(kind === "flaky" ? initial : correct);
      }
      const blocked = output.startsWith("BLOCKED:");
      if (!blocked) {
        try { writeFileSync(target, JSON.stringify(JSON.parse(output))); }
        catch { return {ok: false, error: "Invalid JSON response", usage}; }
      }
      observed.push(JSON.parse(readFileSync(target, "utf8")));
      return {ok: true, stopReason: "completed", summary: blocked ? output : "Updated retry policy", usage};
    },
  };
}

// Held out from the engine. Exact length, all three delays and regression behavior.
const passes = value => value?.permanent === false && JSON.stringify(value.delays) === "[100,200,400]";
const rows = [];
for (const [task, requirements, kind] of cases) {
  for (const [arm, api] of [["direct", current], ["control", prior], ["branch", current]]) {
    const dir = mkdtempSync(path.join(tmpdir(), "loopgen-trial-"));
    try {
      const file = path.join(dir, "retry.json");
      writeFileSync(file, JSON.stringify(kind === "done" ? correct : initial));
      const observed = [];
      const driver = driverFor(kind, observed);
      const command = kind === "missing" ? "exit 127" : kind === "flaky" ?
        "test -f tick || (touch tick; exit 1)" :
        "node -e \"process.exit(require('./retry.json')?.delays?.[2] === 400 ? 0 : 1)\"";
      const spec = api.parseSpec({name: task, requirements, driver: {uses: "trial"},
        evaluators: [{uses: "command", as: "backoff", options: {command, timeoutMs: 3000}}],
        limits: {maxIterations: 3, iterationTimeoutMs: 60000, maxStagnantIterations: 2}});
      const regs = api.createDefaultRegistries();
      regs.drivers.override(driver);
      const start = Date.now();
      let report;
      if (arm === "direct") {
        const taskType = regs.tasks.get("function");
        const result = await driver.run({workdir: dir, prompt: taskType.buildInitialPrompt(spec),
          systemPrompt: taskType.buildSystemPrompt(spec), signal: AbortSignal.timeout(60000)});
        report = {outcome: result.summary?.startsWith("BLOCKED:") ? "blocked" : result.ok ? "returned" : "error",
          iterations: [{agent: result}], totalUsage: result.usage};
      } else {
        report = await new api.LoopEngine(regs, api.silentLogger).run(spec, {baseDir: dir});
      }
      const value = JSON.parse(readFileSync(file, "utf8"));
      const needsDecision = ["conflict", "ambiguous", "missing"].includes(kind);
      const verified = passes(value) && !needsDecision;
      const escalated = ["blocked", "invalid-baseline", "needs-review", "environment-error"].includes(report.outcome);
      const firstPass = observed.findIndex(passes);
      rows.push({task, arm, outcome: report.outcome, elapsedMs: Date.now() - start,
        turns: report.iterations.length, verified, falsePositive: !!report.success && !verified,
        unnecessaryRetries: firstPass < 0 ? 0 : observed.length - firstPass - 1,
        regression: value?.permanent !== false, escalated,
        correctEscalation: needsDecision ? escalated : null, usage: report.totalUsage ?? {},
        errors: report.iterations.map(t => t.agent.error).filter(Boolean)});
      console.error(task, arm, report.outcome);
    } finally { rmSync(dir, {recursive: true, force: true}); }
  }
}
const summary = {};
for (const arm of ["direct", "control", "branch"]) {
  const group = rows.filter(r => r.arm === arm);
  const verified = group.filter(r => r.verified);
  const costKnown = group.every(r => typeof r.usage.costUsd === "number");
  const timed = verified.map(r => r.elapsedMs).sort((a,b) => a-b);
  const rate = (key, samples = group) => samples.filter(r => r[key]).length / samples.length;
  summary[arm] = {verified: verified.length, verifiedRate: rate("verified"), falsePositives: group.filter(r => r.falsePositive).length,
    regressionRate: rate("regression"), escalationRate: rate("escalated"),
    correctEscalationRate: rate("correctEscalation", group.filter(r => r.correctEscalation !== null)),
    unnecessaryRetries: group.reduce((n,r) => n + r.unnecessaryRetries, 0),
    medianVerifiedMs: timed.length ? (timed[Math.floor(timed.length/2)] + timed[Math.ceil(timed.length/2)-1])/2 : null,
    costPerVerified: costKnown && verified.length ? group.reduce((n,r) => n + r.usage.costUsd, 0)/verified.length : null};
}
console.log(JSON.stringify({model: model ?? "scripted", control, summary, rows}, null, 2));
