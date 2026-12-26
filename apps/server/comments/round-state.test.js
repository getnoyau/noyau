// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CommentService } from "./comment-service.js";
import { ASKED_LIFE_MS } from "./round-state.js";

const START = Date.parse("2026-12-26T07:00:00Z");
const NEXT = Date.parse("2026-12-26T08:00:00Z");
const AGENT = { agentId: "s1", name: "Comments" };

async function setup(t, { status = "active", task = { enabled: true, nextRunAt: NEXT, destination: { supervised: true } }, run = async () => ({ status: "ok" }) } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-comment-round-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const world = { now: START, status, task, runs: 0 };
  const comments = new CommentService({ file: path.join(dir, "comments.json"), now: () => world.now, deps: { runStatus: () => world.status, roundTask: () => world.task, runRound: () => { world.runs += 1; return run(world); } } });
  await comments.load();
  return { comments, world, round: () => comments.view("p1").round };
}
const byHand = (comments) => comments.setNetwork("p1", "x", { isOn: true, handle: "acme" });

test("the next round is a moment, not a text: each reader sees it in their own time zone", async (t) => {
  const { comments, world, round } = await setup(t);
  await byHand(comments);
  assert.equal(round().nextAt, NEXT);
  const at = (timeZone) => new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" }).format(round().nextAt);
  assert.deepEqual([at("Europe/Paris"), at("America/New_York"), at("Asia/Tokyo")], ["09:00", "03:00", "17:00"]);
  assert.equal(round().asksPermission, true);
  world.status = "paused";
  assert.equal(round().nextAt, null, "paused: nothing is planned");
  world.status = "active";
  world.task = { ...world.task, enabled: false };
  assert.deepEqual([round().nextAt, round().isScheduleOff], [null, true]);
});

test("a double click starts one round, and an open round refuses a second", async (t) => {
  const { comments, world, round } = await setup(t);
  await byHand(comments);
  const results = await Promise.allSettled([comments.startRoundNow("p1"), comments.startRoundNow("p1")]);
  assert.deepEqual(results.map((result) => result.reason?.code || result.status).sort(), ["fulfilled", "starting"]);
  assert.equal(world.runs, 1);
  assert.equal(round().isStarting, true);
  await comments.startRound("p1", AGENT);
  assert.deepEqual([round().code, round().open.sessionId, round().isStarting], ["roundOpen", "s1", false]);
  await assert.rejects(comments.startRoundNow("p1"), { code: "roundOpen", statusCode: 409 });
  await comments.endRound("p1", { found: 7, dropped: 7 }, AGENT);
  assert.deepEqual([round().canStart, round().last.found, round().last.proposed], [true, 7, 0]);
});

test("an agent that never came does not block the button for ever", async (t) => {
  const { comments, world, round } = await setup(t);
  await byHand(comments);
  await comments.startRoundNow("p1");
  world.now += ASKED_LIFE_MS;
  assert.equal(round().canStart, true);
});

test("paused, not started, no schedule, no network ready: refused with the reason, nothing runs", async (t) => {
  const { comments, world } = await setup(t);
  const refused = async (code) => { await assert.rejects(comments.startRoundNow("p1"), { code, statusCode: 409 }); };
  await refused("noneReady");
  await comments.setNetwork("p1", "instagram", { isOn: true, handle: "acme", mode: "browserAuto", confirmRisk: true });
  await refused("noneReady");
  await byHand(comments);
  world.status = "paused";
  await refused("paused");
  world.status = "none";
  await refused("notStarted");
  world.status = "active";
  world.task = null;
  await refused("noSchedule");
  assert.equal(world.runs, 0);
});

test("a start that fails says why and can be tried again", async (t) => {
  const { comments, round } = await setup(t, { run: async () => ({ status: "error", error: "No engine has quota." }) });
  await byHand(comments);
  await assert.rejects(comments.startRoundNow("p1"), { message: "No engine has quota.", code: "roundFailed" });
  assert.equal(round().canStart, true);
});

test("before starting: which networks send alone, which only prepare", async (t) => {
  const { comments, round } = await setup(t);
  await byHand(comments);
  assert.deepEqual([round().sendsAlone, round().prepares], [[], [{ network: "x", kind: "others", label: "X" }]]);
});

test("Instagram and Facebook: comments on the computer, answers on an API that was never connected: the round starts and sends", async (t) => {
  const { comments, world, round } = await setup(t);
  Object.assign(comments.deps, { chromeWay: () => "extension", checkAccount: async () => ({ outcome: "match", seen: "acme", inSwitcher: false }) });
  for (const network of ["instagram", "facebook"]) {
    await comments.setNetwork("p1", network, { isOn: true, handle: "acme", mode: "browserAuto", confirmRisk: true, ownAnswersOn: true, ownMode: "auto", confirmOwnConsent: true });
  }
  assert.equal(round().code, "noneReady", "nothing was checked yet");
  await comments.checkNetwork("p1", "instagram");
  assert.deepEqual([round().canStart, round().sendsAlone.map(({ label }) => label), round().prepares], [true, ["Instagram"], []]);
  await comments.checkNetwork("p1", "facebook");
  await comments.setNetwork("p1", "facebook", { ownMode: "copy" });
  assert.deepEqual([round().sendsAlone.map(({ label }) => label), round().prepares.map(({ label }) => label)], [["Instagram", "Facebook"], ["Facebook answers"]]);
  await comments.startRoundNow("p1");
  assert.equal(world.runs, 1);
});
