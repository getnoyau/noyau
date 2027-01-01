// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { ContextAutoFresh } from "../apps/server/context-autofresh.js";

const START = Date.parse("2026-11-02T10:00:00Z");
const MIN = 60_000;
const SATURATED = { contextPercent: 3, remainingTokens: 6000 };

function memoryStore(data = {}) {
  return { data, get: (id) => data[id] || null, all: () => data, async set(id, value) { data[id] = value; }, async remove(id) { delete data[id]; } };
}

function harness(entry = {}) {
  const clock = { now: START };
  const store = memoryStore({ "noyau-a": { name: "A", assistant: "claude", agentSessionId: "s1", transcriptPath: "/x/s1.jsonl", ...entry } });
  const state = { usage: SATURATED, blocked: false, fresh: [], notified: [], measured: 0, blockerCalls: 0 };
  const service = new ContextAutoFresh({
    store, now: () => clock.now, log: {},
    list: async () => [{ id: "noyau-a" }],
    measure: async () => { state.measured += 1; return state.usage; },
    blocker: async () => { state.blockerCalls += 1; return state.blocked; },
    fresh: async (id) => { state.fresh.push(id); },
    notify: async (target, title) => { state.notified.push(title); },
  });
  return { clock, store, state, service };
}

test("saturated and idle: one restart", async () => {
  const { service, state, store } = harness();
  await service.tick();
  assert.deepEqual(state.fresh, ["noyau-a"]);
  assert.ok(store.get("noyau-a").autoFreshState.lastAt);
});

test("turn running, awaiting reply, sub-agent, draft: re-evaluated later without using up the restart", async () => {
  const { service, state, store } = harness();
  state.blocked = true;
  await service.tick();
  assert.equal(state.fresh.length, 0);
  assert.equal(store.get("noyau-a").autoFreshState, undefined);
  state.blocked = false;
  await service.tick();
  assert.equal(state.fresh.length, 1);
});

test("loop guard: one restart per hour, one notification, persistent counter", async () => {
  const { service, state, store, clock } = harness();
  await service.tick();
  clock.now += 10 * MIN;
  await service.tick();
  await service.tick();
  assert.equal(state.fresh.length, 1);
  assert.equal(state.notified.length, 1);
  // New service = restarted server: the state comes from the store.
  const restarted = new ContextAutoFresh({ store, now: () => clock.now, log: {}, list: service.list, measure: service.measure, blocker: service.blocker, fresh: service.fresh, notify: service.notify });
  await restarted.tick();
  assert.equal(state.fresh.length, 1);
  assert.equal(state.notified.length, 1);
  clock.now += 51 * MIN;
  await restarted.tick();
  assert.equal(state.fresh.length, 2);
  clock.now += MIN;
  await restarted.tick();
  assert.equal(state.notified.length, 2, "nouvelle relance, nouvelle notification possible");
});
