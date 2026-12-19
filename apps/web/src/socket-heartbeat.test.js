// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { HEARTBEAT_TICK_MS, startSocketHeartbeat } from "./socket-heartbeat.js";

function clock() {
  let at = 1000; let tick = null; const pings = []; let dead = 0;
  const heart = startSocketHeartbeat({ send: () => pings.push(at), onDead: () => { dead += 1; }, now: () => at, every: (fn) => { tick = fn; return 1; }, cancel: () => { tick = null; } });
  return { heart, pings, dead: () => dead, run(ms) { for (let left = ms; left > 0; left -= HEARTBEAT_TICK_MS) { at += HEARTBEAT_TICK_MS; tick?.(); } }, jump(ms) { at += ms; tick?.(); } };
}

test("a socket that answered and then goes silent is dead within 16 s", () => {
  const lab = clock();
  assert.equal(lab.pings.length, 1, "asks at once");
  assert.equal(lab.heart.heard("pong"), true);
  lab.run(16_000);
  assert.equal(lab.dead(), 1);
  lab.run(60_000);
  assert.equal(lab.dead(), 1, "reported once");
});

test("a server without pongs is never judged, and any message counts as life", () => {
  const old = clock();
  old.run(120_000);
  assert.equal(old.dead(), 0);
  const busy = clock(); busy.heart.heard("pong");
  for (let index = 0; index < 30; index += 1) { busy.run(4_000); assert.equal(busy.heart.heard("output"), false); }
  assert.equal(busy.dead(), 0);
});

test("a page that slept checks its link at once instead of waiting for the next round", () => {
  const lab = clock(); lab.heart.heard("pong");
  lab.jump(30_000);
  assert.equal(lab.pings.length, 2);
  lab.run(3_000);
  assert.equal(lab.dead(), 1);
});

test("after a freeze the socket gets one more chance, then is replaced", () => {
  const lab = clock(); lab.heart.heard("pong");
  lab.run(8_000);
  lab.jump(300_000);
  assert.equal(lab.dead(), 0, "answers may still be queued");
  lab.heart.heard("pong"); lab.run(6_000);
  assert.equal(lab.dead(), 0);
  lab.run(2_000); lab.jump(300_000); lab.run(6_000);
  assert.equal(lab.dead(), 1);
});
