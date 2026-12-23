// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { featureStatus, MAX_FEATURES, progressCounts, removeFeature, renderProgress, upsertFeature } from "../apps/server/mission-progress.js";
import { TrackingService } from "../apps/server/tracking-service.js";

test("feature statuses accept the usual aliases", () => {
  assert.equal(featureStatus("en cours"), "inProgress");
  assert.equal(featureStatus("WIP"), "inProgress");
  assert.equal(featureStatus("passing"), "done");
  assert.equal(featureStatus("bloqué"), "blocked");
  assert.equal(featureStatus("maybe"), null);
});

test("a feature is created, then updated by id or exact title, and done needs a proof", () => {
  let { features, feature, created } = upsertFeature([], "Export CSV");
  assert.equal(created, true);
  assert.equal(feature.status, "planned");
  assert.deepEqual(feature.proof, {});

  assert.throws(() => upsertFeature(features, "export csv", { status: "done" }), /needs a proof/);
  assert.throws(() => upsertFeature(features, "export csv", { status: "done", commit: "not-a-sha" }), /git hash/);
  assert.throws(() => upsertFeature(features, "export csv", { status: "shipped" }), /Unknown status/);

  ({ features, feature, created } = upsertFeature(features, "EXPORT CSV", { status: "done", commit: "ABCDEF1234", test: "test/export.test.js" }));
  assert.equal(created, false);
  assert.equal(features.length, 1);
  assert.deepEqual(feature.proof, { test: "test/export.test.js", commit: "abcdef1234" });

  // Clearing one proof keeps the others; an id addresses the same feature.
  ({ feature } = upsertFeature(features, `#${feature.id}`, { test: "" }));
  assert.deepEqual(feature.proof, { commit: "abcdef1234" });
  assert.equal(feature.status, "done");

  const counts = progressCounts([...features, ...upsertFeature([], "Import").features]);
  assert.deepEqual(counts, { planned: 1, inProgress: 0, review: 0, done: 1, blocked: 0, total: 2 });

  const removed = removeFeature(features, feature.id);
  assert.equal(removed.features.length, 0);
  assert.throws(() => removeFeature([], "ghost"), /not found/);
});

test("the feature list is capped", () => {
  let features = [];
  for (let index = 0; index < MAX_FEATURES; index += 1) features = upsertFeature(features, `F${index}`).features;
  assert.throws(() => upsertFeature(features, "one more"), /Maximum/);
  assert.equal(upsertFeature(features, "F3", { status: "doing" }).feature.status, "inProgress");
});

test("progress renders one line per feature with its proof", () => {
  const { features } = upsertFeature(upsertFeature([], "Login").features, "Logout", { status: "done", capture: "logout.png" });
  const text = renderProgress([{ id: "auth", title: "Auth", features }, { id: "empty", title: "Empty", features: [] }]);
  assert.match(text, /^### Auth \(mission auth\) · 1\/2 done/);
  assert.match(text, /- \[planned\] Login \(#[0-9a-f]{6}\)/);
  assert.match(text, /- \[done\] Logout \(#[0-9a-f]{6}\) · capture logout\.png/);
  assert.doesNotMatch(text, /Empty/);
  assert.match(renderProgress([{ id: "auth", title: "Auth", features }], { limit: 20 }), /\[…\]$/);
});

test("the first feature creates the mission, owned by its agent; others stay out of that agent's context", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-progress-"));
  const service = new TrackingService({ dir });
  try {
    await service.setFeature("p1", "csv", "Export", {}, { agentId: "noyau-agent-a", agentName: "Builder" });
    await service.setFeature("p1", "csv", "Import");
    const result = await service.setFeature("p1", "csv", "export", { status: "done", commit: "1234567" });
    assert.equal(result.created, false);
    assert.deepEqual(result.progress, { planned: 1, inProgress: 0, review: 0, done: 1, blocked: 0, total: 2 });
    const { boards } = await service.list("p1");
    assert.equal(boards[0].agentId, "noyau-agent-a");
    assert.deepEqual([boards[0].done, boards[0].total, boards[0].current.title], [1, 2, "Import"]);
    await service.removeFeature("p1", "csv", "import");

    await service.setFeature("p1", "other", "Other", {}, { agentId: "noyau-agent-b" });
    const mine = await service.progressOf("p1", ["noyau-agent-a", "noyau-claude-a"]);
    assert.deepEqual(mine.map((entry) => entry.id), ["csv"]);
    assert.deepEqual(await service.progressOf("p1", []), []);
    assert.deepEqual(await service.progressOf("../p1", ["noyau-agent-a"]), []);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
