// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { ProfileService } from "./profile-service.js";

class MemoryStore {
  constructor(data = {}) { this.data = data; }
  all() { return this.data; }
  get(id) { return this.data[id] || null; }
  async set(id, value) { this.data[id] = value; }
  async setMany(entries) { for (const [id, value] of entries) this.data[id] = value; }
  async remove(id) { delete this.data[id]; }
}

test("fresh install seeds one admin waiting for setup, and no personal profile", async () => {
  const store = new MemoryStore();
  const service = new ProfileService({ store, dataDir: "/tmp/noyau", primaryTodoFile: "/vault/main.md", primaryName: "someone" });
  await service.initialize();
  assert.deepEqual(service.list().map((p) => p.id), ["admin"]);
  assert.equal(service.setupNeeded(), true);
  await assert.rejects(() => service.completeSetup({ name: "Ada", password: "court" }));
  assert.equal(service.setupNeeded(), true);
  const admin = await service.completeSetup({ name: "Ada", password: "un-mot-de-passe-solide-42" });
  assert.equal(admin.name, "Ada");
  assert.equal(admin.hasPassword, true);
  assert.equal(service.setupNeeded(), false);
  assert.equal(service.authenticate("un-mot-de-passe-solide-42", "admin", "master")?.id, "admin");
  await assert.rejects(() => service.completeSetup({ name: "Mallory", password: "un-autre-mot-de-passe-99" }), /already completed/);
});

test("an existing install never enters setup", async () => {
  const store = new MemoryStore({ alex: { name: "Alex", primary: true, theme: "noyau", todoFile: "/vault/main.md" } });
  const service = new ProfileService({ store, dataDir: "/tmp/noyau", primaryTodoFile: "/vault/main.md" });
  await service.initialize();
  assert.equal(service.setupNeeded(), false);
});

test("an account can be removed, never the admin", async () => {
  const store = new MemoryStore({ alex: { name: "Alex", primary: true, theme: "noyau", todoFile: "/vault/main.md" } });
  const service = new ProfileService({ store, dataDir: "/tmp/noyau", primaryTodoFile: "/vault/main.md" });
  await service.initialize();
  const guest = await service.create({ name: "Invité" });
  await service.remove(guest.id);
  assert.equal(service.get(guest.id), null);
  await assert.rejects(() => service.remove("alex"), /administrator/);
});

test("profile service creates and updates safe profile settings", async () => {
  const store = new MemoryStore({ alex: { name: "Alex", primary: true, theme: "noyau", todoFile: "/vault/main.md" } });
  const service = new ProfileService({ store, dataDir: "/tmp/noyau", primaryTodoFile: "/vault/main.md" });
  await service.initialize();
  const profile = await service.create({ name: "Zoé Maison", theme: "moving-castle" });
  assert.equal(profile.id, "zoe-maison");
  assert.equal(profile.todoFile, "/tmp/noyau/profiles/zoe-maison/TO DO.md");
  const updated = await service.update(profile.id, { todoFile: "/vault/zoe/TO DO.md", todoMountUri: "smb://nas.home.example/zoe" });
  assert.equal(updated.todoFile, "/vault/zoe/TO DO.md");
  const notified = await service.update(profile.id, { quotaResetNotify: { codex: false, claude: true, antigravity: true } });
  assert.deepEqual(notified.quotaResetNotify, { codex: false, claude: true, antigravity: true });
  await assert.rejects(() => service.update(profile.id, { todoFile: "relative.md" }), /Absolute/);
  // Notifications without content: off by default, only a strict true turns it on.
  assert.equal(notified.privateNotifications, false);
  assert.equal((await service.update(profile.id, { privateNotifications: true })).privateNotifications, true);
  assert.equal((await service.update(profile.id, { name: "Zoé" })).privateNotifications, true);
  assert.equal((await service.update(profile.id, { privateNotifications: "yes" })).privateNotifications, false);
});

test("profile password management and authentication", async () => {
  const store = new MemoryStore({ alex: { name: "Alex", primary: true, theme: "noyau", todoFile: "/vault/main.md" }, sam: { name: "Sam", theme: "moving-castle", todoFile: "/tmp/noyau/profiles/sam/TO DO.md" } });
  const service = new ProfileService({ store, dataDir: "/tmp/noyau", primaryTodoFile: "/vault/main.md" });
  await service.initialize();

  // Initially no password
  assert.equal(service.list().find((p) => p.id === "alex").hasPassword, false);

  // Authentification via master token
  const masterAuth = service.authenticate("master-token-123", "alex", "master-token-123");
  assert.equal(masterAuth?.id, "alex");

  // Set a password for sam
  const updatedSam = await service.setPassword("sam", "mon-chateau-secret");
  assert.equal(updatedSam.hasPassword, true);
  assert.equal(updatedSam.passwordHash, undefined); // hash not disclosed

  // Authenticate Sam with his password
  const samAuth = service.authenticate("mon-chateau-secret", "sam", "master-token-123");
  assert.equal(samAuth?.id, "sam");

  // Authentication without profileId (auto-detection)
  const autoAuth = service.authenticate("mon-chateau-secret", null, "master-token-123");
  assert.equal(autoAuth?.id, "sam");

  // Mauvais mot de passe
  assert.equal(service.authenticate("mauvais-pass", "sam", "master-token-123"), null);

  // Password removal
  const cleared = await service.setPassword("sam", "");
  assert.equal(cleared.hasPassword, false);
});

test("profile service enforces password strength on setPassword and create", async () => {
  const store = new MemoryStore({ alex: { name: "Alex", primary: true, theme: "noyau", todoFile: "/vault/main.md" } });
  const service = new ProfileService({ store, dataDir: "/tmp/noyau", primaryTodoFile: "/vault/main.md" });
  await service.initialize();

  await assert.rejects(() => service.setPassword("alex", "1234"), /Password is too short/);
  await assert.rejects(() => service.setPassword("alex", "password"), /too simple or too easy to guess/);
  await assert.rejects(() => service.setPassword("alex", "11111111"), /a single repeated character/);
  await assert.rejects(() => service.setPassword("alex", "abcdefgh"), /must combine letters/);

  // Valide
  const updated = await service.setPassword("alex", "Noyau-Safe2026!");
  assert.equal(updated.hasPassword, true);
});


test("roles: primary stays admin, extra admins allowed, last active admin protected", async () => {
  const store = new MemoryStore({ alex: { name: "Alex", primary: true, theme: "noyau", todoFile: "/vault/main.md" }, sam: { name: "Sam", theme: "light", todoFile: "/tmp/noyau/profiles/sam/TO DO.md" } });
  const service = new ProfileService({ store, dataDir: "/tmp/noyau", primaryTodoFile: "/vault/main.md" });
  await service.initialize();
  assert.equal(service.getPublic("alex").role, "admin");
  assert.equal(service.getPublic("sam").role, "user");
  assert.equal(service.isAdmin("sam"), false);
  await assert.rejects(() => service.setRole("alex", "user"), /always stays an administrator/);
  await service.setRole("sam", "admin");
  assert.equal(service.isAdmin("sam"), true);
  await service.setRole("sam", "user");
  await assert.rejects(() => service.setDisabled("alex", true), /primary/);
  const kim = await service.create({ name: "Kim", role: "admin" });
  assert.equal(kim.role, "admin");
});

test("a disabled profile can no longer sign in and loses its admin rights", async () => {
  const store = new MemoryStore({ alex: { name: "Alex", primary: true, theme: "noyau", todoFile: "/vault/main.md" } });
  const service = new ProfileService({ store, dataDir: "/tmp/noyau", primaryTodoFile: "/vault/main.md" });
  await service.initialize();
  const lou = await service.create({ name: "Lou", role: "admin", password: "un-mot-de-passe-solide-42" });
  assert.equal(service.authenticate("un-mot-de-passe-solide-42", lou.id, "")?.id, lou.id);
  await service.setDisabled(lou.id, true);
  assert.equal(service.authenticate("un-mot-de-passe-solide-42", lou.id, ""), null);
  assert.equal(service.authenticate("un-mot-de-passe-solide-42", null, ""), null);
  assert.equal(service.isAdmin(lou.id), false);
  assert.equal(service.isActive(lou.id), false);
  await service.setDisabled(lou.id, false);
  assert.equal(service.isActive(lou.id), true);
});

test("appearance is cleaned and stored per profile", async () => {
  const store = new MemoryStore({ alex: { name: "Alex", primary: true, theme: "noyau", todoFile: "/vault/main.md" } });
  const service = new ProfileService({ store, dataDir: "/tmp/noyau", primaryTodoFile: "/vault/main.md" });
  await service.initialize();
  assert.deepEqual(service.getPublic("alex").appearance, { mode: "theme", accent: null, density: "comfortable", font: "default", threadWidth: "comfort", threadText: "default", persona: "developer" });
  const next = await service.update("alex", { appearance: { mode: "system", accent: "#3B82F6", density: "compact", font: "nope", threadWidth: "full", threadText: "x", persona: "builder" } });
  assert.deepEqual(next.appearance, { mode: "system", accent: "#3b82f6", density: "compact", font: "default", threadWidth: "full", threadText: "default", persona: "builder" });
  const partial = await service.update("alex", { appearance: { font: "mono", accent: "red" } });
  assert.deepEqual(partial.appearance, { mode: "system", accent: "#3b82f6", density: "compact", font: "mono", threadWidth: "full", threadText: "default", persona: "builder" });
  const reset = await service.update("alex", { appearance: { accent: null } });
  assert.equal(reset.appearance.accent, null);
});

test("home widgets: off on a fresh install, kept for an existing profile, editable one by one", async () => {
  const fresh = new ProfileService({ store: new MemoryStore(), dataDir: "/tmp/noyau", primaryTodoFile: "/vault/main.md" });
  await fresh.initialize();
  assert.deepEqual(fresh.getPublic("admin").homeWidgets, { weather: false, sensors: false, resources: false });
  const created = await fresh.create({ name: "Bea" });
  assert.deepEqual(created.homeWidgets, { weather: false, sensors: false, resources: false });

  const store = new MemoryStore({ alex: { name: "Alex", primary: true, theme: "noyau", todoFile: "/vault/main.md" } });
  const existing = new ProfileService({ store, dataDir: "/tmp/noyau", primaryTodoFile: "/vault/main.md" });
  await existing.initialize();
  assert.deepEqual(existing.getPublic("alex").homeWidgets, { weather: true, sensors: true, resources: true });
  const updated = await existing.update("alex", { homeWidgets: { weather: false } });
  assert.deepEqual(updated.homeWidgets, { weather: false, sensors: true, resources: true });
  // A second start does not turn back on what was switched off.
  await existing.initialize();
  assert.equal(existing.getPublic("alex").homeWidgets.weather, false);
});

test("grants: migrated accounts keep their agents, new members get none, admins get all", async () => {
  const store = new MemoryStore({
    alex: { name: "Alex", primary: true, theme: "noyau", todoFile: "/vault/main.md" },
    sam: { name: "Sam", theme: "light", todoFile: "/vault/sam.md" },
  });
  const service = new ProfileService({ store, dataDir: "/tmp/noyau", primaryTodoFile: "/vault/main.md" });
  await service.initialize();
  assert.equal(service.can("sam", "agents"), true, "existing member stays a trusted account");
  assert.equal(service.can("sam", "fullAccess"), true);
  const kim = await service.create({ name: "Kim", password: "motdepasse-kim-1", grants: { agents: true } });
  assert.equal(service.can(kim.id, "agents"), true);
  assert.equal(service.can(kim.id, "fullAccess"), false);
  const lou = await service.create({ name: "Lou", password: "motdepasse-lou-1" });
  for (const grant of ["agents", "fullAccess", "terminal", "agentTools", "vault", "chrome"]) assert.equal(service.can(lou.id, grant), false, grant);
  assert.equal(service.can("alex", "vault"), true);
  assert.equal(service.can("alex", "nope"), false);
  // A second boot must not reopen what an admin closed.
  await service.setGrants("sam", { agents: false });
  await service.initialize();
  assert.equal(service.can("sam", "agents"), false);
  assert.equal(service.can("sam", "fullAccess"), true, "unspecified grants are kept");
  await service.setDisabled("sam", true);
  assert.equal(service.can("sam", "fullAccess"), false, "a disabled account has no right");
});
