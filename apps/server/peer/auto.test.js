// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { FAST, machines } from "../test-support/peer-machines.js";
import { takeoverNotice } from "./takeover.js";

const until = async (what, check, ms = 30_000) => {
  const end = Date.now() + ms;
  while (!await check()) {
    assert.ok(Date.now() < end, `timed out: ${what}`);
    await new Promise((done) => setTimeout(done, 50));
  }
};

/** An active computer, one that can take over and one that only keeps the copy: the third voter. */
async function three(t) {
  const world = await machines(t);
  const [a, b, c] = [await world.machine("atlas"), await world.machine("borea"), await world.machine("cass")];
  await world.fill(a);
  await world.pair(a, b);
  await world.pair(a, c, "keep");
  await a.formGroup();
  await a.copy();
  const id = async (box) => (await box.member.identity()).id;
  return { a, b, c, id };
}
const start = (...boxes) => { for (const box of boxes) box.auto.start(50); };

test("a majority replaces an active computer that left, which stops first and comes back on standby", { timeout: 120_000 }, async (t) => {
  const { a, b, c, id } = await three(t);
  assert.equal((await b.group()).auto, undefined, "off by default");
  assert.deepEqual(await a.auto.set(true), { unreached: [] });
  assert.equal((await b.group()).auto, true);
  let ran = false;
  a.hold.start("schedules", () => { ran = true; });
  start(a, b, c);
  await new Promise((done) => setTimeout(done, FAST.quiet + FAST.spread + 1_000));
  assert.deepEqual([ran, a.hold.held(), a.auto.frozen(), b.wantsRestart], [true, false, false, false], "with everyone there, nothing changes");

  const left = Date.now();
  a.cut = true;
  await until("the old active stops", () => a.auto.frozen());
  assert.throws(() => a.hold.assertAllowed(), /majority/);
  assert.equal(a.stops, 1, "its agents stop");
  // Asked once the agents are stopped and the restart noted on disk: after the freeze itself.
  await until("what it had started stops with a restart", () => a.wantsRestart);
  assert.equal(b.wantsRestart, false, "nobody is elected before the lease is over");

  await until("another one is elected", () => b.wantsRestart);
  assert.ok(Date.now() - left >= FAST.quiet - FAST.heartbeat);
  assert.equal(c.wantsRestart, false, "a machine that only keeps the copy votes, never leads");
  const { taken } = await b.restart();
  assert.equal(taken?.status, "taken");
  assert.equal(taken.automatic, true);
  assert.match(takeoverNotice(taken).body, /Automations are off/);
  const list = await b.group();
  assert.deepEqual([list.activeId, list.by, list.auto, list.epoch], [await id(b), "election", true, 2]);
  start(b);
  await until("the new active holds its lease and acts", () => !b.hold.held() && !b.auto.frozen());
  await until("the third one follows the elected list", async () => (await c.group()).activeId === await id(b));

  a.cut = false;
  await a.member.check();
  await until("the old one is on standby", () => a.hold.current() !== null);
  await until("its own brake is lifted, the standby one stays", () => !a.auto.frozen() && a.hold.held());
});

test("turned on only with three computers that all answer, and off again above every vote when no majority is left", { timeout: 120_000 }, async (t) => {
  const { a, b, c } = await three(t);
  c.cut = true;
  await assert.rejects(a.auto.set(true), /cass does not answer/);
  c.cut = false;
  await a.auto.set(true);
  start(a);
  b.cut = true;
  c.cut = true;
  await until("alone, it stops", () => a.auto.frozen());
  const before = (await a.group()).epoch;
  const { unreached } = await a.auto.set(false);
  assert.deepEqual(unreached.sort(), ["borea", "cass"]);
  const list = await a.group();
  assert.deepEqual([list.auto, list.by, list.epoch > before], [undefined, "owner", true]);
  assert.deepEqual([a.auto.frozen(), a.hold.held()], [false, false]);
});

test("a person's takeover goes above every vote and turns automatic mode off", { timeout: 120_000 }, async (t) => {
  const { a, b, c, id } = await three(t);
  await a.auto.set(true);
  // A vote nobody signed a list after.
  const { writeVote } = await import("./votes.js");
  await writeVote(c.data, (await a.group()).groupId, { votedEpoch: 7, votedFor: "someone", won: false });
  await b.takeover.start((await a.group()).groupId);
  const { taken } = await b.restart();
  assert.equal(taken?.status, "taken");
  const list = await b.group();
  assert.deepEqual([list.activeId, list.by, list.auto, list.epoch], [await id(b), "owner", undefined, 8]);
});

test("an elected computer does not sign once another leads at its epoch", { timeout: 120_000 }, async (t) => {
  const { a, b, c } = await three(t);
  await a.auto.set(true);
  const groupId = (await a.group()).groupId;
  // Elected at epoch 2, but by then the owner had pressed on the third computer.
  await b.takeover.start(groupId, { elected: { epoch: 2, votes: [] } });
  const { signList } = await import("./group.js");
  const identity = await a.member.identity();
  const held = await a.group();
  const { sig: _sig, auto: _auto, ...body } = held;
  const manual = signList({ ...body, by: "owner", epoch: 2, version: held.version + 1 }, identity);
  await c.member.groups.set(manual);
  const { taken } = await b.restart({ beforeFinish: () => b.member.groups.accept(groupId, [manual]) });
  assert.equal(taken?.status, "superseded");
  assert.equal((await b.group()).activeId, identity.id);
  assert.ok(b.hold.held(), "what was restored does nothing on its own");
});

test("the active computer of an automatic group starts stopped, and keeps its agents when a majority answers in time", { timeout: 120_000 }, async (t) => {
  const { a, b, c } = await three(t);
  await a.auto.set(true);
  start(a, c);
  await a.restart();
  assert.equal(a.hold.held(), true, "nothing goes out before a majority answers");
  start(a);
  await until("it acts again", () => !a.hold.held());
  assert.equal(a.stops, 0);

  b.cut = true;
  c.cut = true;
  await a.restart();
  start(a);
  await new Promise((done) => setTimeout(done, FAST.lease / 2));
  assert.equal(a.stops, 0, "a majority still has time to answer");
  await until("then its agents stop", () => a.stops === 1);
});

test("restarts caused by a lost majority wait longer each time, and a computer without a group pays nothing", { timeout: 120_000 }, async (t) => {
  const world = await machines(t);
  const alone = await world.machine("dune");
  await alone.auto.tick();
  await assert.rejects(fs.stat(path.join(alone.data, "peers")), { code: "ENOENT" });

  const { a, b, c } = await three(t);
  await a.auto.set(true);
  start(a, b, c);
  a.hold.start("schedules", () => {});
  const cut = async () => { a.wantsRestart = false; b.cut = c.cut = true; await until("it stops", () => a.auto.frozen()); };
  const back = async () => { b.cut = c.cut = false; await until("it acts again", () => !a.auto.frozen()); };
  // Only the active's own restarts are watched here: nobody else should stand. The other one still answers and votes,
  // it only never looks by itself: once back, it would race the active's first heartbeat to a vote.
  b.auto.stop();
  await cut();
  await until("the first restart is at once", () => a.wantsRestart, 2_000);
  await back();
  await cut();
  await new Promise((done) => setTimeout(done, 300));
  assert.equal(a.wantsRestart, false, "the second one waits");
  assert.ok(a.hold.held(), "and nothing goes out meanwhile");
  await until("then happens, the majority still missing", () => a.wantsRestart);
  await back();
});

test("the active computer acts again when the elected one cannot take over", { timeout: 120_000 }, async (t) => {
  const { a, b, c } = await three(t);
  await a.auto.set(true);
  let tries = 0;
  b.takeover.start = async () => { tries += 1; throw new Error("no space left on device"); };
  start(a, b, c);
  await new Promise((done) => setTimeout(done, FAST.quiet));
  a.cut = true;
  await until("elected, and the takeover fails", () => tries === 1);
  a.cut = false;
  await until("the active one acts again", () => !a.auto.frozen() && !a.hold.held());
});
