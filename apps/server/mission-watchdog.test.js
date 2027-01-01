// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { answerFeature, upsertFeature } from "./mission-progress.js";
import { MissionWatchdog } from "./mission-watchdog.js";
import { TrackingService } from "./tracking-service.js";

test("an answer sends the feature back to work and keeps what was said", () => {
  const { features } = upsertFeature([], "Ship", { status: "blocked", question: "Which?", choices: "A|B" });
  const { feature } = answerFeature(features, "Ship", "A");
  assert.equal(feature.status, "inProgress");
  assert.equal(feature.question, undefined);
  assert.deepEqual({ question: feature.answer.question, text: feature.answer.text }, { question: "Which?", text: "A" });
  assert.throws(() => answerFeature(features, "Ship", " "), /Answer required/);
  assert.throws(() => answerFeature([feature], "Ship", "x"), /not waiting/);
});

test("a question leaves the inbox when its feature is removed, even the last one of the mission", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-mission-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const missions = new TrackingService({ dir });
  const inbox = new Set();
  const watchdog = new MissionWatchdog({ deps: {
    projectIds: () => ["atlas"], boards: (id) => missions.watchable(id), patch: (...args) => missions.patchWatch(...args),
    sessionOf: () => null, notifyQuestion: (_project, _board, feature) => inbox.add(feature.id), clearQuestion: (_project, _board, id) => inbox.delete(id),
  } });
  const { feature } = await missions.setFeature("atlas", "shop", "Ship", { status: "blocked", question: "Now?" }, { agentId: "lead" });
  await watchdog.tick();
  assert.deepEqual([...inbox], [feature.id]);
  await missions.removeFeature("atlas", "shop", feature.id);
  await watchdog.tick();
  assert.equal(inbox.size, 0);
});
