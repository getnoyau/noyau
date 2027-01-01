// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { startAgentMemoryGuard } from "./agent-memory-guard.js";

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

test("something that starts while the lock is awaited keeps the agent awake", async (t) => {
  let checks = 0;
  const agents = idleAgents(t, { a: {} }, { awakeReason: async (_session, _entry, { isLocked }) => { checks += 1; return isLocked ? "unsent" : null; } });
  assert.equal(await agents.sweep(), 0);
  assert.equal(checks, 2);
});
