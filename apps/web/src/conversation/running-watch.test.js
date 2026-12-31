// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { activeIds, createRunningWatch, remember, withLatest } from "./running-watch.js";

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

test("asks once a second only while a shown call runs and the page is visible", async () => {
  const world = setup();
  await world.run(3);
  assert.equal(world.asked, 3);
  world.isHidden = true;
  await world.run(5);
  world.isHidden = false;
  world.ids = [];
  await world.run(5);
  assert.equal(world.asked, 3);
  assert.deepEqual(world.lost, []);
});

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

test("a slow link is not a lost one, and a late answer never replaces a newer one", async () => {
  const world = setup();
  const waiting = [];
  world.answer = () => new Promise((resolve) => { waiting.push({ readyAtMs: world.nowMs + 4000, resolve }); });
  for (let i = 0; i < 20; i += 1) {
    await world.run(1);
    for (const item of waiting) if (item.readyAtMs <= world.nowMs) item.resolve({ calls: [running] });
    await settle();
  }
  assert.deepEqual(world.lost, []);
  assert.ok(world.calls.length >= 5);
  waiting.length = 0;
  await world.run(4);
  waiting.at(-1).resolve({ calls: [{ id: "a", status: "ok" }] });
  await settle();
  const count = world.calls.length;
  waiting[0].resolve({ calls: [running] });
  await settle();
  assert.equal(world.calls.length, count);
});

test("a refusal is an answer, a proxy without its server is not", async () => {
  const world = setup();
  world.answer = async () => { throw Object.assign(new Error("Bad gateway"), { status: 502 }); };
  await world.run(7);
  assert.equal(world.lost.length, 1);
  const older = setup();
  older.answer = async () => { throw Object.assign(new Error("Not found"), { status: 404 }); };
  await older.run(9);
  assert.equal(older.asked, 1, "a server that does not know this route is not asked again");
  assert.deepEqual(older.lost, []);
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

test("the end of a call is never undone by an older reading", () => {
  const ended = { id: "a", status: "ok" };
  let latest = remember(new Map(), [ended]);
  latest = remember(latest, [{ id: "b", status: "running" }]);
  assert.deepEqual(withLatest([running, { id: "b", status: "running" }], latest), [ended, { id: "b", status: "running" }]);
  const same = [{ id: "a", status: "error" }];
  assert.equal(withLatest(same, latest), same, "nor a finished call by a light one");
  assert.deepEqual(activeIds([running, ended, { id: "c", status: "background" }, { id: "d", status: "background", isQuiet: true }]), ["a", "c"]);
});
