// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { TrackingService } from "../apps/server/tracking-service.js";
import { currentMission, isMissionShown, missionSteps, MISSION_DONE_VISIBLE_MS, MISSION_STALE_MS, summarizeSteps } from "../packages/shared/mission-steps.js";

const NOW = Date.parse("2026-12-19T12:00:00Z");
const mission = (boardId, done, total, age) => ({ boardId, done, total, updatedAt: new Date(NOW - age).toISOString() });

test("mission steps are the features, or the board items when the agent lists none", () => {
  const items = [{ id: "a", title: "Ask for the budget", column: "waiting" }, { id: "b", title: "Post", column: "done" }, { id: "c", title: "Plan", column: "planned" }];
  assert.deepEqual(summarizeSteps(missionSteps({ features: [], items })), { done: 1, total: 3, blocked: 1, current: { title: "Ask for the budget", status: "waiting" } });
  const features = [{ id: "f", title: "Export", status: "blocked" }, { id: "g", title: "Import", status: "inProgress" }];
  assert.deepEqual(summarizeSteps(missionSteps({ features, items })), { done: 0, total: 2, blocked: 1, current: { title: "Import", status: "inProgress" } });
  assert.deepEqual(summarizeSteps([]), { done: 0, total: 0, blocked: 0, current: null });
});

test("an abandoned, long finished or empty mission is not shown; unfinished ones come first", () => {
  assert.equal(isMissionShown(mission("a", 1, 3, MISSION_STALE_MS + 1), NOW), false);
  assert.equal(isMissionShown(mission("a", 3, 3, MISSION_DONE_VISIBLE_MS + 1), NOW), false);
  assert.equal(isMissionShown(mission("a", 0, 0, 0), NOW), false);
  assert.equal(currentMission([mission("finished", 3, 3, 10), mission("older", 1, 3, 5000), mission("open", 1, 3, 1000)], NOW).boardId, "open");
  assert.equal(currentMission([], NOW), null);
});

test("missionOf follows an agent's board through every change", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-mission-"));
  const service = new TrackingService({ dir });
  try {
    assert.equal(await service.missionOf("p1", ["a1"]), null);
    await service.set("p1", "launch", { title: "Launch", agentId: "a1" });
    assert.equal(await service.missionOf("p1", ["a1"]), null);
    await service.setFeature("p1", "launch", "Page", { status: "inProgress" });
    const started = await service.missionOf("p1", ["a1", "session-1"]);
    assert.equal(started.boardId, "launch");
    assert.equal(started.projectId, "p1");
    assert.deepEqual([started.done, started.total, started.current.title], [0, 1, "Page"]);
    await service.setFeature("p1", "launch", "Page", { status: "done", commit: "abc1234" });
    assert.deepEqual([(await service.missionOf("p1", ["a1"])).done, (await service.missionOf("p1", ["a1"])).current], [1, null]);
    assert.equal(await service.missionOf("p1", ["other", undefined]), null);
    assert.equal(await service.missionOf(null, ["a1"]), null);
    await service.dismissMission("p1", "launch");
    assert.equal(await service.missionOf("p1", ["a1"]), null);
    await service.setKpi("p1", "launch", { label: "Visits", value: "12" });
    await service.setFeature("p1", "launch", "Page", { note: "Checked again" });
    assert.equal(await service.missionOf("p1", ["a1"]), null, "still closed while nothing is left to do");
    await service.setFeature("p1", "launch", "Footer", { status: "inProgress" });
    assert.equal((await service.missionOf("p1", ["a1"])).total, 2);
    await assert.rejects(service.dismissMission("p1", "launch"), /still has steps/);
    await service.setFeature("p1", "launch", "Footer", { status: "done", commit: "abc1234" });
    assert.equal((await service.missionOf("p1", ["a1"])).done, 2, "a new end shows again");
    await service.removeFeature("p1", "launch", "Footer");
    await service.removeFeature("p1", "launch", "Page");
    assert.equal(await service.missionOf("p1", ["a1"]), null);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
