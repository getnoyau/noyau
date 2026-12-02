// SPDX-License-Identifier: AGPL-3.0-only
// Faux agent ACP pour les tests : écho, un outil soumis à permission, usage et reprise.
import path from "node:path";
import readline from "node:readline";

let nextId = 1000;
const waiting = new Map();
const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const request = (method, params) => new Promise((resolve, reject) => { const id = nextId++; waiting.set(id, { resolve, reject }); send({ id, method, params }); });
const update = (sessionId, value) => send({ method: "session/update", params: { sessionId, update: value } });
const sessions = new Map();
const requireAuth = process.env.FAKE_ACP_AUTH === "1";

async function handle(message) {
  const { method, params = {} } = message;
  if (method === "initialize") return { protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [{ id: "login", name: "fake login" }], agentInfo: { name: "fake-acp", title: "Faux ACP", version: "0.1.0" } };
  if (method === "session/new") {
    if (requireAuth) throw Object.assign(new Error("Authentication required"), { code: -32000 });
    const sessionId = `sess-${sessions.size + 1}-${process.pid}`;
    sessions.set(sessionId, params.cwd);
    return { sessionId, models: { currentModelId: "base", availableModels: [{ modelId: "base", name: "Base" }, { modelId: "fast", name: "Fast" }] } };
  }
  if (method === "session/load") {
    sessions.set(params.sessionId, params.cwd);
    update(params.sessionId, { sessionUpdate: "user_message_chunk", content: { type: "text", text: "historique repris\n" } });
    return {};
  }
  if (method === "session/set_model") { process.stderr.write(`model=${params.modelId}\n`); return {}; }
  if (method === "session/prompt") {
    const { sessionId } = params;
    const text = params.prompt.map((block) => block.text).join("");
    update(sessionId, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "je réfléchis" } });
    update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `écho : ${text}\n` } });
    if (text.includes("écris")) {
      update(sessionId, { sessionUpdate: "tool_call", toolCallId: "t1", title: "Écrire out.txt", kind: "edit", status: "pending" });
      const answer = await request("session/request_permission", { sessionId, toolCall: { toolCallId: "t1", title: "Écrire out.txt" }, options: [{ optionId: "yes", name: "Autoriser une fois", kind: "allow_once" }, { optionId: "no", name: "Refuser", kind: "reject_once" }] });
      if (answer.outcome.outcome === "selected" && answer.outcome.optionId === "yes") {
        await request("fs/write_text_file", { sessionId, path: path.join(sessions.get(sessionId), "out.txt"), content: text });
        update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed" });
      } else update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "t1", status: "failed" });
      try { await request("fs/read_text_file", { sessionId, path: "/etc/hostname" }); update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "lecture hors dossier permise\n" } }); }
      catch { update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "lecture hors dossier refusée\n" } }); }
    }
    update(sessionId, { sessionUpdate: "usage_update", used: 2500, size: 10000, cost: { amount: 0.0125, currency: "USD" } });
    return { stopReason: "end_turn", usage: { totalTokens: 50, inputTokens: 40, outputTokens: 10 } };
  }
  throw Object.assign(new Error(`unknown ${method}`), { code: -32601 });
}

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  const message = JSON.parse(line);
  if (message.id != null && !message.method) {
    const pending = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.error) pending?.reject(new Error(message.error.message)); else pending?.resolve(message.result);
    return;
  }
  if (message.id == null) return;
  handle(message).then((result) => send({ id: message.id, result }), (error) => send({ id: message.id, error: { code: error.code || -32603, message: error.message } }));
});
