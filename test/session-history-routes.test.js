// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { sessionHistoryRoutes } from "../apps/server/routes/session-history.js";
import { SessionReset } from "../apps/server/sessions/session-reset.js";

async function serve(t, sessionReset) {
  const meta = { a1: { name: "Atlas", assistant: "claude", pinnedMessages: [{ at: "2026-12-01T10:00:00.000Z" }, { at: "2026-12-03T10:00:00.000Z" }] } };
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.profile = { id: "owner" }; next(); });
  app.use(sessionHistoryRoutes({
    LLM_PROXY_URL: "", aiFetch: {}, assertSessionWritable: () => {}, sessionReset,
    store: { get: (id) => meta[id] || null, set: async (id, value) => { meta[id] = value; } },
  }));
  app.use((error, _request, response, _next) => response.status(500).json({ error: error.message }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const post = (action, body = {}) => fetch(`http://127.0.0.1:${server.address().port}/api/sessions/a1/${action}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
  return { meta, post };
}

test("a refused rewind keeps the pins, an accepted one drops those after the cut", async (t) => {
  let answer = { status: 409, body: { error: "This message is no longer in the agent's history." } };
  const { meta, post } = await serve(t, { rewind: async () => answer });
  const at = "2026-12-02T10:00:00.000Z";
  assert.equal((await post("rewind", { at, text: "again" })).status, 409);
  assert.equal(meta.a1.pinnedMessages.length, 2);
  answer = { status: 200, body: { ok: true, dropped: 1 } };
  assert.equal((await post("rewind", { at, text: "again" })).status, 200);
  assert.deepEqual(meta.a1.pinnedMessages, [{ at: "2026-12-01T10:00:00.000Z" }]);
});

test("clearing a conversation reports an agent that could not restart", async (t) => {
  const meta = { a1: { name: "Atlas", assistant: "claude", agentState: "available", pinnedMessages: [{ at: 1 }] } };
  let live = true;
  let restart = async () => {};
  const sessionReset = new SessionReset({
    agentMemory: {}, conversationResponses: new Map(), historyFolders: () => [], interruptSession: async () => {},
    store: { get: (id) => meta[id] || null, set: async (id, value) => { meta[id] = value; } },
    tmux: { list: async () => (live ? [{ id: "a1" }] : []), capture: async () => "", clearHistory: async () => {}, restartAgent: () => restart() },
    usage: { discoverClaudeTranscript: async () => null },
  });
  const { meta: routeMeta, post } = await serve(t, sessionReset);
  assert.deepEqual(await post("clear-conversation"), { status: 200, body: { ok: true, message: "Conversation cleared." } });
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "error", () => {});
  restart = async () => { throw new Error("no space left on device"); };
  const failed = await post("clear-conversation");
  assert.equal(failed.status, 500);
  assert.equal(failed.body.error, "The conversation was cleared, but the agent could not restart: no space left on device");
  assert.deepEqual(routeMeta.a1.pinnedMessages, []);
  // An agent that was already stopped had nothing to restart.
  live = false;
  restart = async () => { throw new Error("can't find pane"); };
  assert.equal((await post("clear-conversation")).status, 200);
});
