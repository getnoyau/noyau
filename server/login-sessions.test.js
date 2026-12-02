// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { describeAgent, LoginSessions, maskAddress, MAX_SESSIONS_PER_PROFILE, REMEMBER_SESSION_MS, SHORT_SESSION_MS } from "./login-sessions.js";
import { ProfileService } from "./profile-service.js";
import { createSessionToken, verifySessionToken } from "./security.js";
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

test("tokens carry the session id and nothing else new", () => {
  const token = createSessionToken({ profileId: "sam", issuedAt: 5, sessionId: "a".repeat(32) }, "secret");
  assert.deepEqual(verifySessionToken(token, "secret", 10, 6), { profileId: "sam", issuedAt: 5, sessionId: "a".repeat(32) });
  const forged = createSessionToken({ profileId: "sam", issuedAt: 5, sessionId: "../x" }, "secret");
  assert.equal(verifySessionToken(forged, "secret", 10, 6), null);
});

test("helpers keep device labels and addresses coarse", () => {
  assert.equal(describeAgent(""), "Inconnu");
  assert.equal(describeAgent("Mozilla/5.0 (Linux; Android 15) Chrome/140.0 Mobile"), "Chrome · Android");
  assert.equal(maskAddress("::ffff:10.0.0.7"), "10.0.0.x");
  assert.equal(maskAddress("2001:db8:1:2::5"), "2001:db8:1:…");
});

test("login by id, email or unique display name; pending and disabled accounts are refused", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-login-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new SessionStore(path.join(dir, "profiles.json"));
  const profiles = new ProfileService({ store, dataDir: dir, primaryTodoFile: path.join(dir, "a.md") });
  await profiles.initialize();
  await profiles.completeSetup({ name: "Alex", password: "motdepasse-alex-1", email: "alex@exemple.test" });
  const sam = await profiles.create({ name: "Élise Sam", email: "Sam@Exemple.test", password: "motdepasse-sam-1" });
  await profiles.create({ name: "Kim", password: "motdepasse-kim-1" });
  await profiles.create({ name: "Orbit Team", password: "motdepasse-orbit-1" });
  await profiles.create({ name: "Orbit Team", password: "motdepasse-orbit-2" });
  const lou = await profiles.create({ name: "Lou", email: "lou@exemple.test", password: "motdepasse-lou-1", pending: true });

  assert.equal(profiles.login("alex@exemple.test", "motdepasse-alex-1").status, "ok");
  assert.equal(profiles.login("SAM@exemple.test", "motdepasse-sam-1").profile.id, sam.id);
  assert.equal(profiles.login("elise sam", "motdepasse-sam-1").profile.id, sam.id, "accents and case are ignored");
  assert.equal(profiles.login(sam.id, "motdepasse-sam-1").status, "ok");
  assert.equal(profiles.login("Orbit Team", "motdepasse-orbit-1").status, "invalid", "a shared display name is not an identifier");
  assert.equal(profiles.login("orbit-team", "motdepasse-orbit-1").status, "ok", "the account id still is");
  assert.equal(profiles.login("alex@exemple.test", "faux").status, "invalid");
  assert.equal(profiles.login("lou@exemple.test", "faux").status, "invalid", "a wrong password never reveals the account state");
  assert.equal(profiles.login("lou@exemple.test", "motdepasse-lou-1").status, "pending");
  assert.equal((await profiles.loginAsync("lou@exemple.test", "motdepasse-lou-1")).status, "pending", "async route gives the same answer");
  assert.equal((await profiles.loginAsync("alex@exemple.test", "faux")).status, "invalid");
  assert.equal((await profiles.loginAsync("inconnu@exemple.test", "x")).status, "invalid");
  assert.equal(profiles.isActive(lou.id), false);
  await profiles.approve(lou.id);
  assert.equal(profiles.login("lou@exemple.test", "motdepasse-lou-1").status, "ok");
  await profiles.setDisabled(sam.id, true);
  assert.equal(profiles.login(sam.id, "motdepasse-sam-1").status, "disabled");

  await assert.rejects(profiles.create({ name: "Autre", email: "alex@exemple.test" }), /déjà utilisée/);
  await assert.rejects(profiles.setEmail(lou.id, "pas-une-adresse"), /invalide/);

  await profiles.setLimits("kim", { engines: ["codex", "inconnu"], maxAgents: "3" });
  assert.deepEqual(profiles.get("kim").limits, { engines: ["codex"], maxAgents: 3 });
  assert.equal(profiles.engineAllowed("kim", "claude"), false);
  assert.equal(profiles.engineAllowed("kim", "shell"), true, "only the AI engines are restricted");
  assert.equal(profiles.engineAllowed(lou.id, "claude"), true, "no limits by default");

  await profiles.revokeTokens("kim", 100);
  assert.equal(profiles.tokenValid("kim", 99), false);
  assert.equal(profiles.tokenValid("kim", 100), true);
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

test("reconnexions en boucle : sessions plafonnées par compte, la moins récente part, les autres comptes intacts", async () => {
  let clock = 1_000_000;
  const sessions = new LoginSessions({ store: memoryStore(), now: () => clock });
  const kim = await sessions.create("kim");
  const first = await sessions.create("sam");
  clock += 1;
  const kept = await sessions.create("sam");
  // Un appareil en usage est touché chaque minute ; un script crée une session à chaque tour.
  for (let index = 0; index < MAX_SESSIONS_PER_PROFILE + 20; index += 1) {
    clock += 61_000;
    assert.ok(sessions.check(kept.id, "sam"));
    await sessions.create("sam");
  }
  assert.equal(sessions.list("sam").length, MAX_SESSIONS_PER_PROFILE);
  assert.equal(sessions.check(first.id, "sam"), null, "la plus ancienne est retirée");
  assert.ok(sessions.check(kept.id, "sam"), "une session active reste ouverte");
  assert.ok(sessions.check(kim.id, "kim"));
  assert.ok(sessions.touched.size <= MAX_SESSIONS_PER_PROFILE + 1);
});

test("connexions simultanées : le plafond tient", async () => {
  const sessions = new LoginSessions({ store: memoryStore(), now: () => 1_000_000 });
  const created = await Promise.all(Array.from({ length: MAX_SESSIONS_PER_PROFILE + 30 }, () => sessions.create("sam")));
  const count = sessions.list("sam").length;
  // Les retraits concurrents peuvent en enlever une de trop, jamais en laisser plus.
  assert.ok(count <= MAX_SESSIONS_PER_PROFILE && count >= MAX_SESSIONS_PER_PROFILE - 2, String(count));
  assert.ok(sessions.check(created.at(-1).id, "sam"), "la dernière connexion reste valable");
});
