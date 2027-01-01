// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { progressCounts, removeFeature, upsertFeature } from "../apps/server/mission-progress.js";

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
