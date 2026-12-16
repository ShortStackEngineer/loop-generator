const fs = require("node:fs");
const path = require("node:path");
const lines = require("node:readline").createInterface({ input: process.stdin });
const send = data => console.log(JSON.stringify({ jsonrpc: "2.0", ...data }));
const reply = (id, result) => send({ id, result });
let sessionId, promptId, prompt;
const update = update => send({ method: "session/update", params: { sessionId, update } });
const text = text => update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });

lines.on("line", line => {
  const { method, params, id, result } = JSON.parse(line);
  switch (method) {
    case "initialize":
      if (params.protocolVersion !== 1 || Object.keys(params.clientCapabilities).length) process.exit(2);
      return reply(id, {
        protocolVersion: process.env.FAKE_VERSION === "2" ? 2 : 1,
        agentCapabilities: { loadSession: !process.env.NO_LOAD },
      });
    case "session/new":
    case "session/load":
      if (fs.realpathSync(params.cwd) !== process.cwd() || params.mcpServers.length) process.exit(3);
      sessionId = params.sessionId ?? "new-thread";
      if (method === "session/load") text("history");
      return reply(id, { sessionId });
    case "session/cancel":
      fs.writeFileSync("cancelled", params.sessionId);
      if (prompt === "ignore") return;
      return reply(promptId, { stopReason: "cancelled" });
    case "session/prompt":
      if (params.sessionId !== sessionId) process.exit(4);
      promptId = id;
      prompt = params.prompt[0].text;
      if (prompt === "hang" || prompt === "ignore") return fs.writeFileSync("ready", "");
      if (prompt === "exit") process.exit(1);
      if (prompt === "auth") return send({ id, error: { code: -32000, message: "Authentication required" } });
      if (prompt.startsWith("stop ")) return reply(id, { stopReason: prompt.slice(5) });
      return send({ id: "permission", method: "session/request_permission", params: {
        sessionId,
        toolCall: { toolCallId: "write", kind: "edit", locations: [{ path: path.resolve("OUTPUT.txt") }] },
        options: ["allow_always", "allow_once", "reject_once"].map(kind => ({ optionId: kind, name: kind, kind })),
      } });
    default:
      if (id !== "permission") return;
      if (result.outcome.optionId !== "allow_once") return reply(promptId, { stopReason: "refusal" });
      update({ sessionUpdate: "tool_call", toolCallId: "write", title: "Edit", status: "in_progress" });
      const task = prompt.match(/exactly: (\S+)/);
      if (prompt.startsWith("Update") && !prompt.includes("loopgen:structured-feedback:v1")) process.exit(5);
      fs.writeFileSync("OUTPUT.txt", task ? task[1] : prompt);
      update({ sessionUpdate: "tool_call_update", toolCallId: "write", status: "completed" });
      text("All ");
      text("done");
      update({ sessionUpdate: "usage_update", size: 5000, used: 42, cost: { amount: 0.1, currency: "USD" } });
      return reply(promptId, { stopReason: "end_turn" });
  }
});
