// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { startAgentMemoryGuard } from "./agent-memory-guard.js";

test("critical memory unloads the local model at once, and pressure keeps it unloaded", async (t) => {
  let stops = 0;
  const localLlm = { stop: () => { stops += 1; }, isHeld: async () => false };
  const tmux = { list: async () => [], run: async () => ({ stdout: "" }) };
  const { memoryGuard, stop } = startAgentMemoryGuard({ localLlm, promptWatcher: {}, relaunchAgent: async () => {}, store: { all: () => ({}), get: () => null }, tmux });
  t.after(stop);
  t.mock.method(console, "warn", () => {});
  memoryGuard.read = async () => ({ availableMb: 2000, totalMb: 16_000, swapUsedRatio: 0 });
  await memoryGuard.tick();
  assert.equal(stops, 0, "tight: a loaded model finishes its work");
  assert.equal(await localLlm.isHeld(), true);
  memoryGuard.read = async () => ({ availableMb: 500, totalMb: 16_000, swapUsedRatio: 0 });
  await memoryGuard.tick();
  assert.equal(stops, 1);
});

const MINUTE_MS = 60_000;
const NOW = Date.parse("2026-12-31T12:00:00Z");
const ago = (minutes) => new Date(NOW - minutes * MINUTE_MS).toISOString();

function idleAgents(t, entries, options = {}) {
  const asleep = [];
  const data = Object.fromEntries(Object.entries(entries).map(([id, entry]) => [id, { assistant: "claude", agentState: "available", agentStateUpdatedAt: ago(60), createdAt: ago(9000), ...entry }]));
  const clock = { nowMs: NOW };
  const locks = [];
  const tmux = {
    run: async () => ({ stdout: "" }),
    list: async () => Object.keys(data).map((id) => ({ id, assistant: data[id].assistant, command: "claude", activityAt: ago(5000) })),
    withSubmitLock: async (id, operation) => { locks.push(id); return operation(); },
    hibernate: async (id, { isStillIdle }) => {
      if (!isStillIdle()) return false;
      data[id].hibernatedAt = new Date(clock.nowMs).toISOString();
      asleep.push(id);
      return true;
    },
  };
  const guard = startAgentMemoryGuard({ relaunchAgent: async () => {}, store: { all: () => data, get: (id) => data[id] || null }, tmux, awakeReason: async () => null, now: () => clock.nowMs, ...options });
  t.after(guard.stop);
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "warn", () => {});
  return { asleep, clock, data, locks, sweep: (level = "ok") => guard.hibernateIdleAgents({ level }) };
}

test("an agent idle for more than 45 minutes sleeps, a more recent one does not", async (t) => {
  const agents = idleAgents(t, { old: { agentStateUpdatedAt: ago(46) }, recent: { agentStateUpdatedAt: ago(44) }, undated: { agentStateUpdatedAt: undefined, createdAt: undefined }, asleep: { hibernatedAt: ago(5) } });
  assert.equal(await agents.sweep(), 1);
  assert.deepEqual(agents.asleep, ["old"]);
  assert.deepEqual(agents.locks, ["old"], "under the lock of the messages");
});

test("agents kept awake do not take the place of the others, and a pass stops at ten", async (t) => {
  const kept = Object.fromEntries(Array.from({ length: 6 }, (_, index) => [`kept-${index}`, { agentStateUpdatedAt: ago(900) }]));
  const idle = Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`idle-${index}`, {}]));
  const agents = idleAgents(t, { ...kept, ...idle }, { awakeReason: async (session) => (session.id.startsWith("kept") ? "commands" : null) });
  assert.equal(await agents.sweep(), 10);
  assert.equal(await agents.sweep(), 2);
  assert.ok(agents.asleep.every((id) => id.startsWith("idle")));
});

test("something that starts while the lock is awaited keeps the agent awake", async (t) => {
  let checks = 0;
  const agents = idleAgents(t, { a: {} }, { awakeReason: async (_session, _entry, { isLocked }) => { checks += 1; return isLocked ? "unsent" : null; } });
  assert.equal(await agents.sweep(), 0);
  assert.equal(checks, 2);
});

test("a conversation opened at the last moment keeps its agent awake, except out of memory", async (t) => {
  const agents = idleAgents(t, { a: {} }, { isInUse: () => true });
  assert.equal(await agents.sweep(), 0);
  assert.equal(await agents.sweep("critical"), 1);
});

test("an agent left 'working' by a missed end of turn sleeps after 45 minutes seen idle, and a new turn starts the wait again", async (t) => {
  const agents = idleAgents(t, { a: { assistant: "codex", agentState: "working", agentStateUpdatedAt: ago(1100) } });
  assert.equal(await agents.sweep(), 0, "seen idle for the first time");
  agents.clock.nowMs += 40 * MINUTE_MS;
  agents.data.a.agentStateUpdatedAt = ago(1);
  agents.clock.nowMs += 10 * MINUTE_MS;
  assert.equal(await agents.sweep(), 0, "another turn began since");
  agents.clock.nowMs += 46 * MINUTE_MS;
  assert.equal(await agents.sweep(), 1);
});

test("an agent seen at work in between is not counted as idle all along", async (t) => {
  let reason = null;
  const agents = idleAgents(t, { a: { agentState: "working", agentStateUpdatedAt: ago(1100) } }, { awakeReason: async () => reason });
  await agents.sweep();
  agents.clock.nowMs += 30 * MINUTE_MS;
  reason = "working";
  await agents.sweep();
  agents.clock.nowMs += 20 * MINUTE_MS;
  reason = null;
  assert.equal(await agents.sweep(), 0);
});
