// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { accessLevel, canAccess, isShared, normalizeSharing, sharingFromLegacy, strongestAccess, leaveSharing } from "./access-control.js";

test("private resource is reachable by its owner only", () => {
  const atlas = { ownerId: "alex", sharing: normalizeSharing(null) };
  assert.equal(accessLevel(atlas, "alex"), "owner");
  assert.equal(accessLevel(atlas, "sam"), null);
  assert.equal(canAccess(atlas, "sam", "read"), false);
});

test("users sharing grants read or write to named profiles only", () => {
  const orbit = { ownerId: "alex", sharing: normalizeSharing({ mode: "users", users: [{ id: "sam", access: "read" }, { id: "kim", access: "write" }] }, { ownerId: "alex" }) };
  assert.equal(canAccess(orbit, "sam", "read"), true);
  assert.equal(canAccess(orbit, "sam", "write"), false);
  assert.equal(canAccess(orbit, "kim", "write"), true);
  assert.equal(canAccess(orbit, "lou", "read"), false);
});

test("normalizeSharing drops the owner, duplicates, unknown and invalid ids", () => {
  const sharing = normalizeSharing({ mode: "users", users: [{ id: "alex" }, { id: "sam", access: "write" }, { id: "sam" }, { id: "../x" }, { id: "ghost" }] }, { ownerId: "alex", knownProfile: (id) => id !== "ghost" });
  assert.deepEqual(sharing, { mode: "users", users: [{ id: "sam", access: "write" }] });
  assert.deepEqual(normalizeSharing({ mode: "users", users: [] }), { mode: "private", users: [] });
  assert.deepEqual(normalizeSharing({ mode: "nope" }), { mode: "private", users: [] });
});

test("everyone sharing applies its access level to every profile", () => {
  const board = { ownerId: "alex", sharing: normalizeSharing({ mode: "everyone", access: "read" }) };
  assert.equal(accessLevel(board, "sam"), "read");
  assert.equal(canAccess(board, "sam", "write"), false);
  assert.equal(isShared(board.sharing), true);
});

test("legacy shared:true keeps the same people with write access", () => {
  assert.deepEqual(sharingFromLegacy(true, "alex", ["alex", "sam"]), { mode: "users", users: [{ id: "sam", access: "write" }] });
  assert.deepEqual(sharingFromLegacy(false, "alex", ["alex", "sam"]), { mode: "private", users: [] });
  assert.deepEqual(sharingFromLegacy(true, "alex", ["alex"]), { mode: "private", users: [] });
});

test("strongestAccess picks the highest grant", () => {
  assert.equal(strongestAccess(null, "read", "write"), "write");
  assert.equal(strongestAccess(null, null), null);
  assert.equal(strongestAccess("owner", "read"), "owner");
});

test("leaveSharing removes a named recipient, excludes from everyone, and ignores strangers", () => {
  const named = { mode: "users", users: [{ id: "sam", access: "read" }, { id: "kim", access: "write" }] };
  assert.deepEqual(leaveSharing(named, "sam"), { mode: "users", users: [{ id: "kim", access: "write" }] });
  assert.deepEqual(leaveSharing({ mode: "users", users: [{ id: "sam", access: "read" }] }, "sam"), { mode: "private", users: [] });
  assert.equal(leaveSharing(named, "lou"), null);
  const everyone = leaveSharing({ mode: "everyone", access: "read", users: [] }, "sam");
  assert.deepEqual(everyone, { mode: "everyone", access: "read", users: [], excluded: ["sam"] });
  assert.equal(accessLevel({ ownerId: "alex", sharing: everyone }, "sam"), null);
  assert.equal(accessLevel({ ownerId: "alex", sharing: everyone }, "kim"), "read");
  assert.equal(leaveSharing(everyone, "sam"), null);
  assert.deepEqual(normalizeSharing({ ...everyone, excluded: ["sam", "alex", "Bad id"] }, { ownerId: "alex" }).excluded, ["sam"]);
});
