#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "--version") process.exit(0);
const prompt = fs.readFileSync(0, "utf8");
const emit = event => console.log(JSON.stringify(event));
emit({ type: "thread.started", thread_id: "thread-id" });
emit({ type: "turn.started" });
if (prompt === "hang") {
  fs.writeFileSync("ready", "");
  setInterval(() => {}, 1000);
  return;
}
if (prompt === "fail") {
  emit({ type: "turn.failed", error: { message: "quota exceeded" } });
  process.exitCode = 1;
  return;
}
if (prompt === "truncate") return;
if (prompt === "bad exit") {
  console.error("run codex login");
  process.exitCode = 2;
}
const task = prompt.match(/^(Create a file named|Update) OUTPUT\.txt .*exactly: (\S+)/);
if (task) {
  if (task[1] === "Update" && !prompt.includes("loopgen:structured-feedback:v1")) {
    throw Error("missing structured feedback");
  }
  fs.writeFileSync("OUTPUT.txt", task[2]);
} else {
  fs.writeFileSync("request.json", JSON.stringify({ args, prompt, env: process.env.TEST_CODEX_ENV }));
}
console.log("non-JSON log");
emit({ type: "error", message: "reconnecting" });
emit({ type: "item.completed", item: { type: "agent_message", text: "Working" } });
emit({ type: "item.completed", item: {
  type: "file_change", status: "completed",
  changes: [{ path: process.cwd() + "/OUTPUT.txt" }, { path: "OUTPUT.txt" }, { path: "../outside" }]
} });
emit({ type: "item.completed", item: { type: "agent_message", text: "All\n done" } });
emit({ type: "turn.completed", usage: { input_tokens: 20, cached_input_tokens: 5, output_tokens: 8 } });
