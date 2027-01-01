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

test("an account can be removed, never the admin", async () => {
  const store = new MemoryStore({ alex: { name: "Alex", primary: true, theme: "noyau", todoFile: "/vault/main.md" } });
  const service = new ProfileService({ store, dataDir: "/tmp/noyau", primaryTodoFile: "/vault/main.md" });
  await service.initialize();
  const guest = await service.create({ name: "Invité" });
  await service.remove(guest.id);
  assert.equal(service.get(guest.id), null);
  await assert.rejects(() => service.remove("alex"), /administrator/);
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
