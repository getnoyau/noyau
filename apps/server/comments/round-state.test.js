// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CommentService } from "./comment-service.js";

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
