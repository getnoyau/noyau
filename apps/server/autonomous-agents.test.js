// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { AutonomousAgents, AUTONOMY_POLICY } from "./autonomous-agents.js";
import { newAutonomy } from "./autonomy.js";

const START = Date.parse("2026-11-01T10:00:00Z");
const MIN = 60_000;

function memoryStore(data = {}) {
  return { data, get: (id) => data[id] || null, all: () => data, async set(id, value) { data[id] = value; }, async remove(id) { delete data[id]; } };
}

function harness({ entry = {}, busy = false, modules = [], live = true, quotaBlocked = false } = {}) {
  const clock = { now: START };
  const store = memoryStore({ "noyau-a": { name: "Veille", assistant: "claude", cwd: "/tmp", projectId: "p1", profileId: "me", autoRestore: true, autonomy: newAutonomy({}, START), ...entry } });
  const state = { busy, modules, live, submitted: [], restored: [], restarted: [] };
  const tmux = {
    list: async () => (state.live ? [{ id: "noyau-a" }] : []),
    submit: async (id, text) => { state.submitted.push(text); },
    restoreOne: async (id) => { state.restored.push(id); state.live = true; },
    restartAgent: async (options) => { state.restarted.push(options); },
  };
  const service = new AutonomousAgents({
    store, tmux, now: () => clock.now, log: {},
    agentBusy: async () => state.busy,
    quotaBlocked: () => quotaBlocked,
    sources: { modules: async () => state.modules },
    policy: { ...AUTONOMY_POLICY, modulesTtlMs: 0 },
  });
  const advance = async (minutes) => { clock.now += minutes * MIN; await service.tick(); await Promise.race([service.lastDelivery, new Promise((resolve) => { setImmediate(resolve); })]); };
  return { clock, store, state, service, advance, autonomy: () => store.get("noyau-a").autonomy };
}

const FAILED = [{ id: "m1", name: "Bot", units: ["bot.service"] }];

test("paused: no wake-up, and no restart of a fallen agent", async () => {
  const { state, service, advance } = harness({ modules: FAILED, live: false });
  await service.update("noyau-a", { paused: true });
  await advance(10);
  assert.equal(state.submitted.length, 0);
  assert.equal(state.restored.length, 0);
});

test("fallen agent: restarted, and abandoned after the cap with a notification", async () => {
  const notified = [];
  const { state, service, advance, store, autonomy } = harness({ live: false });
  service.notify = async (entry, title) => { notified.push(title); };
  await advance(1);
  assert.deepEqual(state.restored, ["noyau-a"]);
  for (let index = 0; index < 6; index += 1) {
    state.live = false;
    await advance(1);
  }
  assert.equal(state.restored.length, AUTONOMY_POLICY.maxRestartsPerHour);
  assert.equal(autonomy().keepAliveExhausted, true);
  assert.equal(notified.length, 1);
  assert.equal(store.get("noyau-a").name, "Veille");
});

test("a requested stop is never cancelled by the loop", async () => {
  const { state, advance } = harness({ live: false, entry: { autoRestore: false } });
  await advance(1);
  assert.equal(state.restored.length, 0);
});
