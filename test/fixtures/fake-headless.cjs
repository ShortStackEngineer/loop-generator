#!/usr/bin/env node
// Behave like agy, legacy Cursor or the Grok Build version of agent.
const fs = require("node:fs");
const args = process.argv.slice(2);
const dialect = process.env.FAKE_CLI || "agy";
const value = flag => args[args.indexOf(flag) + 1];
if (args[0] === "--version") {
  console.log("1.4.7");
  return;
}
if (args.includes("--help")) {
  if (dialect === "unknown") console.log("unrelated agent");
  if (dialect === "legacy") console.log("-p --output-format --workspace --force --trust");
  if (dialect === "unified") console.log("-p --output-format --cwd --always-approve --permission-mode acceptEdits");
  return;
}
if (!args.includes("-p") || value("--output-format") !== "json") process.exit(2);
if (dialect !== "agy") {
  const cwd = value(dialect === "legacy" ? "--workspace" : "--cwd");
  if (fs.realpathSync(cwd) !== process.cwd()) process.exit(3);
}
const prompt = value("-p");
const emit = event => console.log(JSON.stringify(event));
if (prompt === "hang") {
  fs.writeFileSync("ready", "");
  setInterval(() => {}, 1000);
  return;
}
if (prompt === "partial") return emit({ type: "assistant", text: "Working on it" });
if (prompt === "garbage") return console.log("invalid output");
if (prompt === "auth") {
  console.error("Authentication required");
  process.exitCode = 1;
  return;
}
if (prompt === "bad exit") process.exitCode = 2;
const task = prompt.match(/^(Create a file named|Update) OUTPUT\.txt .*exactly: (\S+)/);
if (task) {
  if (task[1] === "Update" && !prompt.includes("loopgen:structured-feedback:v1")) process.exit(4);
  fs.writeFileSync("OUTPUT.txt", task[2]);
} else if (process.env.FAKE_RETRY_FIX) {
  fs.copyFileSync(process.env.FAKE_RETRY_FIX, "retry.cjs");
} else {
  fs.writeFileSync("request.json", JSON.stringify({ args, env: process.env.FAKE_VALUE }));
}
const text = "Done.\n Updated login and max turns reached messages.";
if (dialect === "agy") {
  const status = prompt.startsWith("status ") ? prompt.slice(7) : "SUCCESS";
  return emit({
    conversation_id: "conversation-1", status, num_turns: 3,
    response: status === "WAITING" ? "Approve the edit?" : status === "SUCCESS" ? text : "",
    error: status === "ERROR" ? "invalid model" : "",
    usage: { input_tokens: 100, cache_read_tokens: 70, output_tokens: 24, thinking_tokens: 20, total_tokens: 124 },
  });
}
if (prompt === "failed") return emit({ type: "result", subtype: "error", is_error: true, result: "quota exceeded" });
if (prompt === "limit") {
  process.exitCode = 1;
  return emit({ type: "result", subtype: "error_max_turns", is_error: true, result: "partial" });
}
if (dialect === "legacy") {
  emit({ type: "system", session_id: "session-1" });
  emit({ type: "result", subtype: "success", result: text, usage: { inputTokens: 100, outputTokens: 24 } });
} else {
  emit({ result: text, session_id: "session-1", num_turns: 3, usage: { input_tokens: 100, output_tokens: 24 } });
}
