// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { SilentAgents, lastWorkAt, silenceCause, silenceNotice } from "./silent-agents.js";

const AGENT = "noyau-agent-a";
const MINUTE = 60_000;

function setup() {
  const world = { now: 1_000_000, cause: "input", items: [], told: [], retried: 0, alerts: new Set() };
  const send = () => world.items.push({ sessionId: AGENT, atMs: world.now });
  const open = () => new SilentAgents({
    now: () => world.now, waiting: () => world.items, look: async () => { if (world.cause === "unreadable") throw new Error("no terminal"); return world.cause; },
    // The queue that is stuck never answers: the alert must not wait for it.
    retry: () => { world.retried += 1; return new Promise(() => {}); },
    mark: async (_id, atMs) => { for (const item of world.items) item.silentToldAtMs = atMs || undefined; },
    tell: async (id, silence) => { world.told.push({ ...silence, atMs: world.now }); world.alerts.add(id); },
    alerts: () => [...world.alerts], clear: async (id) => { world.alerts.delete(id); },
  });
  const pass = async (agents, minutes) => { for (let tick = 0; tick < minutes * 4; tick += 1) { world.now += 15_000; await agents.tick(); } };
  return { world, send, open, pass };
}

test("the night of 2026-12-31: a text stuck in the input is told once, between 5 and 6 minutes, after one more try", async () => {
  const { world, send, open, pass } = setup();
  const startMs = world.now;
  send();
  const first = open();
  await pass(first, 4);
  assert.deepEqual([world.retried, world.told.length], [1, 0]);
  send();
  await pass(first, 2);
  assert.equal(world.told.length, 1);
  assert.ok(world.told[0].atMs - startMs >= 5 * MINUTE && world.told[0].atMs - startMs <= 6 * MINUTE);
  assert.deepEqual([world.told[0].cause, world.told[0].count], ["input", 2]);
  for (let hour = 0; hour < 5; hour += 1) { send(); await pass(first, 60); }
  await pass(open(), 20);
  assert.deepEqual([world.told.length, world.retried], [1, 1], "nor after a restart of the server");

  world.items = [];
  await pass(open(), 1);
  assert.equal(world.alerts.size, 0, "the alert leaves by itself once the messages went");
  send();
  await pass(open(), 7);
  assert.equal(world.told.length, 2, "a new silence is told again");
});

test("an agent that works, or takes its messages one after the other, is never told", async () => {
  const { world, send, open, pass } = setup();
  const agents = open();
  world.cause = null;
  send();
  await pass(agents, 30);
  // Its turn just ended: the message waited for 30 minutes, the agent was not silent.
  world.cause = "terminal";
  await pass(agents, 1);
  for (let index = 0; index < 10; index += 1) { send(); await pass(agents, 3); world.items.shift(); }
  assert.deepEqual(world.told, []);
});

test("one look that says nothing does not hide a silence, and an unreadable terminal is one", async () => {
  const { world, send, open, pass } = setup();
  const agents = open();
  send();
  await pass(agents, 4);
  world.cause = null;
  await pass(agents, 0.25);
  world.cause = "unreadable";
  await pass(agents, 2);
  assert.deepEqual(world.told.map(({ cause }) => cause), ["terminal"]);
});

test("the cause: real work, a stop, a draft being typed and a known quota limit are not silences", () => {
  for (const facts of [
    { state: "working", quietMs: 2 * MINUTE }, { state: "working", quietMs: null }, { state: "working", quietMs: 60 * MINUTE, hasSubagents: true },
    { state: "limited", hasMenu: true }, { isStopped: true, state: "available" }, { isTyping: true, hasText: true },
  ]) assert.equal(silenceCause(facts), null, JSON.stringify(facts));
  assert.equal(silenceCause({ state: "working", quietMs: 12 * MINUTE }), "stalled");
  assert.equal(silenceCause({ state: "available", hasText: true }), "input");
  assert.equal(silenceCause({ state: "waiting", hasMenu: true, hasText: true }), "menu");
  assert.equal(silenceCause({ state: "waiting", isBlocked: true }), "signIn");
  assert.equal(silenceCause({ isAsleep: true }), "asleep");
  assert.equal(silenceCause({ hasFailed: true }), "failed");
  assert.equal(silenceCause({ state: "available" }), "terminal");
  assert.equal(silenceNotice({ name: "Lead", cause: "input", count: 7, waitedMs: 5.4 * MINUTE }).body, "7 messages have been waiting for up to 5 min. A text that was not sent is in its input. Send it or clear it.");
});

test("messages that queue up behind a stuck turn are not its work", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-silent-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "conversation.jsonl");
  const line = (type, at) => `${JSON.stringify({ type, timestamp: at, content: "x" })}\n`;
  await fs.writeFile(file, line("assistant", "2027-01-01T10:00:00.000Z") + line("queue-operation", "2027-01-01T10:30:00.000Z"));
  assert.equal(await lastWorkAt(file), Date.parse("2027-01-01T10:00:00.000Z"));
  assert.equal(await lastWorkAt(path.join(dir, "none.jsonl")), null);
});
