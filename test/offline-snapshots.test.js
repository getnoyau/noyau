// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { sameSnapshotScope } from "../apps/web/src/offline-snapshots.js";

test("late cached responses cannot cross profiles or server origins", () => {
  const expected = { profile: "owner", server: "https://home" };
  assert.equal(sameSnapshotScope(expected, { ...expected }), true);
  assert.equal(sameSnapshotScope(expected, { profile: "other", server: expected.server }), false);
  assert.equal(sameSnapshotScope(expected, { profile: "owner", server: "https://elsewhere" }), false);
  assert.equal(sameSnapshotScope({ profile: "", server: "https://home" }, { profile: "", server: "https://home" }), false);
});
