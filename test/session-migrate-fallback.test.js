// SPDX-License-Identifier: AGPL-3.0-only
// A switch that failed to start must not fire its fallback later, on another switch or on a removed agent.
import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { sessionMigrateRoutes } from "../apps/server/routes/session-migrate.js";

const FALLBACK_MS = 150;
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function serve(t) {
  const spawned = [];
  const migrations = new Map();
  const meta = new Map([["a1", { name: "Atlas", assistant: "codex", profileId: "owner" }]]);
  const state = { submitFails: false, spawnFails: false };
  const app = express();
  app.use(express.json());
  app.use((request, _response, next) => { request.profile = { id: "owner" }; next(); });
  app.use(sessionMigrateRoutes({
    assertSessionWritable: () => {}, claudeAccounts: {}, claudeAccountsStore: { get: () => null }, fallbackMs: FALLBACK_MS,
    installedAssistants: { claude: true, codex: true, antigravity: true }, logoUrl: () => "", migrations, notify: async () => {}, primaryProfileId: "owner",
    projects: { get: () => null },
    sessionHandover: {
      sourceQuotaRemaining: async () => null,
      prompt: async () => ({ prompt: "p", history: [] }),
      spawn: async (input) => { if (state.spawnFails) throw new Error("gone"); spawned.push(input.target); return { id: "a1", assistant: input.target }; },
    },
    store: { get: (id) => meta.get(id) || null, set: async (id, value) => meta.set(id, value) },
    subscriptions: { enabled: () => true },
    tmux: { list: async () => [{ id: "a1", assistant: "codex", cwd: "/tmp" }], capture: async () => "", submit: async () => { if (state.submitFails) throw new Error("pane busy"); } },
  }));
  app.use((error, _request, response, _next) => response.status(500).json({ error: error.message }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const migrate = (target) => fetch(`http://127.0.0.1:${server.address().port}/api/sessions/a1/migrate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ target, mode: "agent" }) }).then((response) => response.status);
  return { meta, migrate, migrations, spawned, state };
}

test("a second switch uses its own target after the first one failed to start", async (t) => {
  const { meta, migrate, migrations, spawned, state } = await serve(t);
  state.submitFails = true;
  assert.equal(await migrate("claude"), 500);
  assert.equal(meta.get("a1").migrationState, "failed");
  await wait(FALLBACK_MS / 2);
  state.submitFails = false;
  assert.equal(await migrate("antigravity"), 202);
  await wait(FALLBACK_MS * 2);
  assert.deepEqual(spawned, ["antigravity"]);
  assert.equal(migrations.size, 0);
});

test("a refused request leaves the switch under way alone", async (t) => {
  const { meta, migrate, spawned } = await serve(t);
  assert.equal(await migrate("claude"), 202);
  assert.equal(await migrate("codex"), 500);
  assert.equal(meta.get("a1").migrationState, "summarizing");
  await wait(FALLBACK_MS * 2);
  assert.deepEqual(spawned, ["claude"]);
});

test("an agent removed before the fallback does not come back", async (t) => {
  const { meta, migrate, state } = await serve(t);
  state.spawnFails = true;
  assert.equal(await migrate("claude"), 202);
  meta.delete("a1");
  await wait(FALLBACK_MS * 2);
  assert.equal(meta.has("a1"), false);
});
