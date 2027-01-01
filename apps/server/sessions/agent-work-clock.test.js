// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { AgentWorkClock } from "./agent-work-clock.js";

const MINUTE = 60_000;
const NOON = Date.parse("2027-01-01T12:00:00Z");
const working = { state: "working" };
const idle = { state: "available" };

function bench(entry) {
  const time = { now: NOON };
  const writes = [];
  const store = { data: { a: entry }, get: (id) => store.data[id] || null, set: async (id, value) => { writes.push(id); store.data[id] = value; } };
  return { time, writes, store, start: () => new AgentWorkClock({ store, now: () => time.now }) };
}
const minutesAgo = (time, value) => (time.now - Date.parse(value)) / MINUTE;

test("work counts without being opened; then the date stays where the work stopped, after a restart too", () => {
  const { time, writes, start } = bench({ workedAt: new Date(NOON - 90 * MINUTE).toISOString() });
  let clock = start();
  assert.equal(minutesAgo(time, clock.read("a", idle, "screen")), 90);
  for (let minute = 0; minute < 4; minute += 1) { assert.equal(minutesAgo(time, clock.read("a", working, "screen")), 0); time.now += MINUTE; }
  assert.equal(writes.length, 1, "not a write for each refresh");
  time.now += 29 * MINUTE;
  assert.equal(minutesAgo(time, clock.read("a", idle, "screen")), 30);
  clock = start();
  time.now += 10 * MINUTE;
  assert.equal(minutesAgo(time, clock.read("a", idle, "screen")), 40);
  clock.worked("a");
  assert.equal(minutesAgo(time, clock.read("a")), 0, "a message arrived");
});

test("opening, redrawing or relaunching an agent is not work, and an unknown date stays unknown", () => {
  const { time, store, start } = bench({ agentStateUpdatedAt: new Date(NOON - 60 * MINUTE).toISOString() });
  const clock = start();
  assert.equal(minutesAgo(time, clock.read("a", working, "  ")), 60, "nothing on screen: working is only a guess from the visit");
  store.data.a = { ...store.data.a, agentStateUpdatedAt: new Date(NOON).toISOString() };
  assert.equal(minutesAgo(time, clock.read("a", idle, "screen")), 60, "a relaunch moves the state, not the work");
  store.data.b = { createdAt: new Date(NOON).toISOString(), agentStateUpdatedAt: "not a date" };
  assert.equal(clock.read("b", idle, "screen"), null);
  assert.equal(clock.read("gone"), null);
});
