// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { createRunningWatch } from "./running-watch.js";

const running = { id: "a", status: "running" };
const settle = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };

function setup() {
  const world = { nowMs: 0, ids: ["a"], isHidden: false, answer: async () => ({ calls: [running] }), asked: 0, aborted: 0, calls: [], lost: [], back: 0, tick: null };
  world.watch = createRunningWatch({
    ask: (_ids, signal) => { world.asked += 1; signal.addEventListener("abort", () => { world.aborted += 1; }); return world.answer(); },
    ids: () => world.ids, isHidden: () => world.isHidden, onCalls: (calls) => world.calls.push(calls), onLost: (since) => world.lost.push(since), onBack: () => { world.back += 1; },
    now: () => world.nowMs, setTimer: (tick) => { world.tick = tick; return 1; }, clearTimer: () => { world.tick = null; },
  });
  world.run = async (seconds) => { for (let i = 0; i < seconds; i += 1) { world.nowMs += 1000; world.tick(); await settle(); } };
  return world;
}

test("a silent server is said lost after five seconds, with the time of its last answer, then found again", async () => {
  const world = setup();
  await world.run(2);
  world.answer = () => new Promise(() => {});
  await world.run(4);
  assert.deepEqual(world.lost, []);
  await world.run(1);
  assert.deepEqual(world.lost, [2000]);
  world.answer = async () => ({ calls: [{ id: "a", status: "ok" }] });
  await world.run(2);
  assert.deepEqual(world.lost, [2000, null]);
  assert.equal(world.back, 1);
  assert.equal(world.calls.at(-1)[0].status, "ok");
  assert.ok(world.aborted >= 1, "the requests without an answer are given up");
});

test("a locked phone: no false loss on return, and what was asked before is asked again", async () => {
  const world = setup();
  await world.run(1);
  world.answer = () => new Promise(() => {});
  await world.run(1);
  world.nowMs += 60_000;
  world.answer = async () => ({ calls: [running] });
  world.watch.wake();
  await settle();
  assert.equal(world.back, 1);
  assert.equal(world.calls.length, 2);
  // Frozen without a word from the page: the first tick does not blame the server.
  world.nowMs += 60_000;
  await world.run(1);
  assert.deepEqual(world.lost, []);
});
