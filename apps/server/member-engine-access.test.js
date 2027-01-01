// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { migrateMemberAccess } from "./member-engine-access.js";

const memoryStore = (initial = {}) => {
  const data = { ...initial };
  return { data, get: (key) => data[key], set: async (key, value) => { data[key] = value; } };
};

test("engine access: shared subscription is the default setting, an already saved choice is kept", async () => {
  const fresh = memoryStore();
  assert.equal(await migrateMemberAccess(fresh, { hasMembers: () => false }), "subscription");
  assert.deepEqual(fresh.data, { memberAccess: "subscription", shareSubscriptions: true, memberAccessMigration: 2 });
  assert.equal(await migrateMemberAccess(fresh, { hasMembers: () => true }), null, "the migration runs once");

  const disabled = memoryStore({ shareSubscriptions: false });
  assert.equal(await migrateMemberAccess(disabled, { hasMembers: () => true }), "own", "sharing turned off by an admin stays off");

  // 0.290.0 wrote "own" by itself on installs without members.
  const automatic = memoryStore({ memberAccess: "own", shareSubscriptions: false });
  assert.equal(await migrateMemberAccess(automatic, { hasMembers: () => false }), "subscription");
  assert.equal(automatic.data.shareSubscriptions, true);

  for (const [initial, members] of [
    [{ memberAccess: "own", shareSubscriptions: false }, true],
    [{ memberAccess: "own", shareSubscriptions: false, memberAccessOverrides: { kim: "apiKey" } }, false],
    [{ memberAccess: "apiKey", shareSubscriptions: false }, false],
  ]) {
    const kept = memoryStore(initial);
    assert.equal(await migrateMemberAccess(kept, { hasMembers: () => members }), null);
    assert.equal(kept.data.memberAccess, initial.memberAccess, "an admin's choice is never changed");
    assert.equal(kept.data.memberAccessMigration, 2);
  }

  const later = memoryStore({ memberAccess: "own", memberAccessMigration: 2 });
  assert.equal(await migrateMemberAccess(later, { hasMembers: () => false }), null, "after the migration, own is an admin's choice");
  assert.equal(later.data.memberAccess, "own");
});
