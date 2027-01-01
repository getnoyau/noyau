// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LoginSessions, REMEMBER_SESSION_MS, SHORT_SESSION_MS } from "./login-sessions.js";
import { ProfileService } from "./profile-service.js";
import { SessionStore } from "./session-store.js";

const memoryStore = () => {
  const data = {};
  return { get: (id) => data[id] || null, all: () => data, set: async (id, value) => { data[id] = value; }, remove: async (id) => { delete data[id]; } };
};

test("sessions expire, stay per profile and can be revoked one by one or all at once", async () => {
  let clock = 1_000_000;
  const sessions = new LoginSessions({ store: memoryStore(), now: () => clock });
  const short = await sessions.create("sam", { userAgent: "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0", address: "192.168.1.42" });
  const long = await sessions.create("sam", { remember: true, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/605.1" });
  const other = await sessions.create("kim", { remember: true });
  assert.equal(short.expiresAt - short.createdAt, SHORT_SESSION_MS);
  assert.equal(long.expiresAt - long.createdAt, REMEMBER_SESSION_MS);
  assert.equal(short.device, "Firefox · Linux");
  assert.equal(short.address, "192.168.1.x");
  assert.ok(sessions.check(short.id, "sam"));
  assert.equal(sessions.check(short.id, "kim"), null, "a session belongs to one profile");
  assert.equal(sessions.check("not-an-id", "sam"), null);
  assert.deepEqual(sessions.list("sam").map((session) => session.id).sort(), [short.id, long.id].sort());

  clock += SHORT_SESSION_MS + 1;
  assert.equal(sessions.check(short.id, "sam"), null, "short sessions end");
  assert.ok(sessions.check(long.id, "sam"), "remembered sessions last");

  assert.equal(await sessions.revokeProfile("sam", { except: long.id }), 1);
  assert.ok(sessions.check(long.id, "sam"));
  assert.equal(await sessions.revoke(long.id), true);
  assert.equal(sessions.check(long.id, "sam"), null);
  assert.ok(sessions.check(other.id, "kim"));
});

test("migration keeps every account: the primary one becomes admin, the others stay members without email", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-login-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new SessionStore(path.join(dir, "profiles.json"));
  store.data = { atlas: { name: "Atlas", primary: true, passwordHash: "h", passwordSalt: "s" }, orbit: { name: "Orbit", passwordHash: "h2", passwordSalt: "s2" } };
  const profiles = new ProfileService({ store, dataDir: dir, primaryTodoFile: path.join(dir, "a.md") });
  await profiles.initialize();
  assert.equal(profiles.isAdmin("atlas"), true);
  assert.equal(profiles.get("orbit").role, "user");
  assert.equal(profiles.get("orbit").passwordHash, "h2", "passwords survive");
  assert.equal(profiles.get("orbit").pending, false);
  assert.deepEqual(profiles.get("orbit").limits, { engines: null, maxAgents: null });
  assert.equal(profiles.findByIdentifier("Orbit"), "orbit", "people sign in with the name they already had");
});
