// SPDX-License-Identifier: AGPL-3.0-only
// A member who shares the owner's subscription can switch an agent to one of the shared Claude accounts.
import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { sessionMigrateRoutes } from "../apps/server/routes/session-migrate.js";
import { SessionHandover } from "../apps/server/sessions/session-handover.js";

async function serve(t, profileId, sharing, { submit = async () => {} } = {}) {
  const spawned = [];
  const migrations = new Map();
  t.after(() => { for (const { timer } of migrations.values()) clearTimeout(timer); });
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.profile = { id: profileId }; next(); });
  const meta = new Map([["a1", { assistant: "codex", profileId: "owner" }]]);
  app.use(sessionMigrateRoutes({
    assertSessionWritable: () => {},
    claudeAccounts: { connected: async () => true, assertCompatible: async () => {}, prepare: async () => {} },
    canUseSubscription: (id, key) => id === "owner" || (sharing && id === "member" && key !== "claude:router"),
    claudeAccountsStore: { get: (id) => ({ acc: { id: "acc" }, router: { id: "router", router: true } })[id] },
    installedAssistants: { claude: true, codex: true },
    logoUrl: () => "",
    migrations,
    primaryProfileId: "owner",
    projects: { get: () => null },
    push: { send: async () => {} },
    sessionHandover: {
      sourceQuotaRemaining: async () => null,
      prompt: async () => ({ prompt: "p", history: [] }),
      spawn: async (input) => { spawned.push(input); return { id: "a1", assistant: "claude" }; },
      switchFromTranscript(input) { return SessionHandover.prototype.switchFromTranscript.call(this, input); },
    },
    store: { get: (id) => meta.get(id), set: async (id, value) => meta.set(id, value) },
    subscriptions: { enabled: () => true },
    tmux: { list: async () => [{ id: "a1", assistant: "codex", cwd: "/tmp" }], capture: async () => "", submit },
  }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const post = (claudeAccountId, mode) => fetch(`http://127.0.0.1:${server.address().port}/api/sessions/a1/migrate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ target: "claude", claudeAccountId, mode }) }).then(async (response) => ({ status: response.status, body: await response.json() }));
  return { post, spawned, migrations, meta };
}

test("a sharing member switches an agent to a shared Claude account", async (t) => {
  const { post, spawned } = await serve(t, "member", true);
  assert.equal((await post("acc")).status, 201);
  assert.equal(spawned[0].claudeAccountId, "acc");
});

test("a member cannot pick a router account nor any account without sharing", async (t) => {
  const sharing = await serve(t, "member", true);
  assert.equal((await sharing.post("router")).body.error, "Invalid Claude account.");
  const own = await serve(t, "member", false);
  assert.equal((await own.post("acc")).body.error, "Invalid Claude account.");
});

test("the owner keeps every account", async (t) => {
  const { post } = await serve(t, "owner", false);
  assert.equal((await post("router")).status, 201);
});

test("switch with a recap over a covered composer: refused at once, nothing left pending", async (t) => {
  // As TmuxController.submit over a menu: only a forced send is refused, another one stays held.
  const submit = (id, text, { force = false } = {}) => (force ? Promise.reject(Object.assign(new Error("Message not sent."), { statusCode: 409 })) : new Promise(() => {}));
  const { post, migrations, meta, spawned } = await serve(t, "owner", false, { submit });
  assert.deepEqual(await post(null, "agent"), { status: 409, body: { error: "Message not sent." } });
  assert.deepEqual([migrations.size, meta.get("a1").migrationState, meta.get("a1").contextTransition, spawned], [0, "failed", null, []]);
});
