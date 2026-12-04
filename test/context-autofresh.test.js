// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { boundSource, ContextAutoFresh } from "../apps/server/context-autofresh.js";
import { replaceContext, freshStartPrompt } from "../apps/server/fresh-start.js";
import { newAutonomy } from "../apps/server/autonomy.js";

const START = Date.parse("2026-11-02T10:00:00Z");
const MIN = 60_000;
const SATURATED = { contextPercent: 3, remainingTokens: 6000 };
const HEALTHY = { contextPercent: 60, remainingTokens: 120000 };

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

test("below saturated: nothing, and no costly check", async () => {
  const { service, state } = harness();
  state.usage = HEALTHY;
  await service.tick();
  state.usage = { contextPercent: 10, remainingTokens: 20000 };
  await service.tick();
  state.usage = null;
  await service.tick();
  assert.equal(state.fresh.length, 0);
  assert.equal(state.blockerCalls, 0);
});

test("not linked to its transcript: no measure and no restart", async () => {
  const claude = harness({ agentSessionId: "s1", transcriptPath: "/x/autre.jsonl" });
  await claude.service.tick();
  assert.equal(claude.state.measured, 0);
  assert.equal(boundSource({ assistant: "codex" }), null);
  assert.equal(boundSource({ assistant: "codex", threadId: "t" }), "t");
  assert.equal(boundSource({ assistant: "antigravity", conversationId: "c" }), "c");
  assert.equal(boundSource({ assistant: "shell" }), null);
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

test("provider switch or context transition in progress: no restart", async () => {
  for (const entry of [{ migrationState: "summarizing" }, { contextTransition: { kind: "fresh" } }]) {
    const { service, state } = harness(entry);
    await service.tick();
    assert.equal(state.fresh.length, 0);
  }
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

test("per-agent setting: on by default, can be turned off", async () => {
  const off = harness({ autoFresh: false });
  await off.service.tick();
  assert.equal(off.state.measured, 0);
  assert.equal(off.state.fresh.length, 0);
});

test("mission agent: no restart over the cap, the next cycle starts fresh", async () => {
  const mission = harness({ autonomy: newAutonomy({ mission: { text: "M" } }) });
  await mission.service.tick();
  assert.equal(mission.state.fresh.length, 0);
  const plain = harness({ autonomy: newAutonomy({}) });
  await plain.service.tick();
  assert.equal(plain.state.fresh.length, 1);
});

test("terminal and Claude Design: never concerned; freshly restarted agent: waits", async () => {
  for (const entry of [{ assistant: "shell" }, { assistant: "claude-design" }]) {
    const { service, state } = harness(entry);
    await service.tick();
    assert.equal(state.fresh.length, 0);
  }
  const started = harness({ restoredAt: new Date(START - 10_000).toISOString() });
  await started.service.tick();
  assert.equal(started.state.fresh.length, 0);
});

test("restart failure: the hour stays counted, no loop", async () => {
  const { service, store, state, clock } = harness();
  service.fresh = async () => { state.fresh.push("x"); throw new Error("failure"); };
  await service.tick();
  clock.now += MIN;
  await service.tick();
  assert.equal(state.fresh.length, 1);
  assert.ok(store.get("noyau-a").autoFreshState.lastAt);
});

test("replaceContext: distinct auto banner, resume posted once, no history in a cycle prompt", async () => {
  const store = memoryStore({ "noyau-a": { name: "A", assistant: "claude", cwd: "/tmp", agentSessionId: "s1", transcriptPath: "/x/s1.jsonl", threadId: "t", contextEvents: [] } });
  const submitted = [];
  const tmux = { restartAgent: async (options) => { assert.equal(options.resume, false); }, capture: async () => "", submit: async (id, text) => { submitted.push(text); } };
  const { delivered } = await replaceContext({ id: "noyau-a", tmux, store, messages: [{ direction: "in", text: "X" }], paneState: () => "available", auto: true, wait: async () => {}, buildPrompt: () => "[Mission] Cycle" });
  assert.equal(store.get("noyau-a").contextTransition.auto, true);
  assert.equal(store.get("noyau-a").agentSessionId, undefined);
  assert.equal(store.get("noyau-a").conversationHistory.length, 1);
  await delivered;
  assert.deepEqual(submitted, ["[Mission] Cycle"]);
  assert.equal(store.get("noyau-a").contextTransition, null);
  assert.equal(store.get("noyau-a").contextEvents[0].auto, true);
  assert.equal(store.get("noyau-a").contextEvents[0].kind, "fresh");
});

test("manual restart: event without auto, same resume prompt", async () => {
  const store = memoryStore({ "noyau-a": { name: "A", assistant: "codex", cwd: "/tmp" } });
  const tmux = { restartAgent: async () => {}, capture: async () => "", submit: async () => {} };
  const { delivered } = await replaceContext({ id: "noyau-a", tmux, store, messages: [], paneState: () => "available", wait: async () => {}, buildPrompt: () => freshStartPrompt({ messages: [] }) });
  await delivered;
  assert.equal(store.get("noyau-a").contextEvents[0].auto, undefined);
});

test("a dormant agent is not restarted, even when saturated", async () => {
  const { service, state, clock } = harness();
  state.usage = { ...SATURATED, lastActivityMs: clock.now - 3 * 60 * MIN };
  await service.tick();
  assert.deepEqual(state.fresh, []);
  state.usage = { ...SATURATED, lastActivityMs: clock.now - 10 * MIN };
  await service.tick();
  assert.deepEqual(state.fresh, ["noyau-a"]);
});

test("several saturated agents restart one at a time", async () => {
  const { service, state, store, clock } = harness();
  await store.set("noyau-b", { name: "B", assistant: "claude", agentSessionId: "s2", transcriptPath: "/x/s2.jsonl" });
  service.list = async () => [{ id: "noyau-a" }, { id: "noyau-b" }];
  await service.tick();
  assert.deepEqual(state.fresh, ["noyau-a"]);
  clock.now += 6 * MIN;
  await service.tick();
  assert.deepEqual(state.fresh, ["noyau-a", "noyau-b"]);
});

test("an unknown context window never triggers a restart", async () => {
  const { service, state } = harness();
  state.usage = { contextPercent: null, remainingTokens: null };
  await service.tick();
  assert.deepEqual(state.fresh, []);
});
