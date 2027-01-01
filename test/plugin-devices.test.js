// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DEVICE_MAX, DEVICE_TTL_MS, PluginDevices } from "../apps/server/plugins/devices.js";
import { PluginService } from "../apps/server/plugins/service.js";

const repoPlugins = path.resolve(import.meta.dirname, "..", "plugins");
const temps = [];
const tempDir = async (prefix) => { const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix)); temps.push(dir); return dir; };
test.after(() => Promise.all(temps.map((dir) => fs.rm(dir, { recursive: true, force: true }))));

const base = { manifestVersion: 1, id: "pantry", name: "Garde-manger", version: "1.0.0", description: "x", author: { name: "A" }, license: "MIT", noyau: ">=0.229.0", server: "server.js" };

test("device tokens: hashed, per account, capped, revocable, expiring; former hashes import", async () => {
  let now = 1_000_000;
  const dir = await tempDir("noyau-plugin-devices-");
  const devices = new PluginDevices({ file: path.join(dir, "devices.json"), clock: () => now });
  await devices.load();
  const first = await devices.add("pantry", "alex", "  Téléphone  ");
  assert.match(first.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(first.expiresAt, now + DEVICE_TTL_MS);
  assert.deepEqual(devices.authenticate("pantry", first.token), { id: first.id, profileId: "alex", label: "Téléphone" });
  assert.equal(devices.authenticate("other", first.token), null);
  assert.equal(devices.authenticate("pantry", "nope"), null);
  const stored = await fs.readFile(path.join(dir, "devices.json"), "utf8");
  assert.ok(!stored.includes(first.token));
  assert.ok(!("hash" in devices.list("pantry", "alex")[0]));
  assert.deepEqual(devices.list("pantry", "sam"), []);
  assert.equal(await devices.revoke("pantry", "sam", first.id), false);
  for (let index = 0; index < DEVICE_MAX; index += 1) await devices.add("pantry", "alex");
  assert.equal(devices.list("pantry", "alex").length, DEVICE_MAX);
  assert.equal(devices.authenticate("pantry", first.token), null);
  const last = await devices.add("pantry", "sam");
  assert.equal(await devices.revoke("pantry", "sam", last.id), true);
  assert.equal(devices.authenticate("pantry", last.token), null);
  const kept = await devices.add("pantry", "sam");
  now += DEVICE_TTL_MS + 1;
  assert.equal(devices.authenticate("pantry", kept.token), null);
  const hash = "a".repeat(64);
  assert.equal(await devices.importHashes("pantry", [{ id: "old", profileId: "lea", name: "Mobile", hash, expiresAt: now + 1000 }, { profileId: "lea", hash: "b".repeat(64), expiresAt: now - 1 }, { profileId: "lea", hash: "bad", expiresAt: now + 1000 }]), 1);
  assert.deepEqual(devices.list("pantry", "lea").map(({ id, label }) => ({ id, label })), [{ id: "old", label: "Mobile" }]);
  await devices.importHashes("pantry", [{ id: "old", profileId: "lea", hash, expiresAt: now + 1000 }]);
  assert.equal(devices.list("pantry", "lea").length, 1);
});

// Catalogue-like plugin opening two routes to devices and running one background task.
async function pantryService({ granted = ["schedules", "devices", "storage:shared", "media:thumbnail", "network:img.pantry.test"], pinnedFetch , accounts = ["alex", "sam"] } = {}) {
  const src = await tempDir("noyau-plugin-pantry-src-");
  await fs.writeFile(path.join(src, "noyau-plugin.json"), JSON.stringify({ ...base, permissions: ["schedules", "devices", "storage:shared", "media:thumbnail", "network:img.pantry.test"], contributes: { schedules: [{ id: "tick", every: "15m" }], devices: { routes: ["GET /", "POST /sync"] } } }));
  await fs.writeFile(path.join(src, "server.js"), `import { definePlugin } from "@getnoyau/plugin-sdk";
export default definePlugin({
  routes: {
    "GET /": async (_request, ctx) => ({ device: ctx.device, profile: ctx.profile.id, ticks: (await ctx.sharedStorage.get("ticks")) || 0 }),
    "POST /sync": async (request, ctx) => ({ status: request.body?.conflict ? 409 : 200, body: { synced: true, by: ctx.device?.id || null } }),
    "GET /checkout": async () => ({ secret: true }),
    "GET /thumb": async (_request, ctx) => ctx.media.thumbnail("https://img.pantry.test/a.png", { size: 64 }),
    "POST /kick": async (request, ctx) => ctx.schedules.run(request.body?.id || "tick"),
  },
  schedules: {
    tick: async (ctx) => {
      let ownStorage = "allowed";
      try { await ctx.storage.get("x"); } catch (error) { ownStorage = error.message; }
      await ctx.sharedStorage.set("ticks", ((await ctx.sharedStorage.get("ticks")) || 0) + 1);
      await ctx.sharedStorage.set("ownStorage", ownStorage);
    },
  },
});
`);
  let now = Date.now();
  const dataDir = await tempDir("noyau-plugin-pantry-");
  const svc = new PluginService({ pluginsDir: repoPlugins, dataDir, version: "0.229.1", legacyModules: () => ({}), adminIds: () => ["alex"], accounts: () => accounts.map((id) => ({ id, admin: id === "alex" })), clock: () => now, lookup: async () => [{ address: "93.184.216.34" }], ...(pinnedFetch ? { pinnedFetch } : {}) });
  await svc.load();
  const preview = await svc.stage({ kind: "folder", path: src });
  await svc.confirm(preview.token, { accepted: preview.permissions?.map?.((item) => item.id || item) || [] });
  await svc.store.set("pantry", { ...svc.state("pantry"), granted, availability: "members" });
  return { svc, tick: (ms) => { now += ms; } };
}

test("devices: paired token opens only declared routes, as its account, without the token in ctx", async () => {
  const { svc } = await pantryService();
  try {
    const paired = await svc.addDevice("pantry", { profileId: "sam", admin: false }, "Téléphone");
    const reply = await svc.deviceRoute("pantry", paired.token, { method: "GET", path: "/", query: {} });
    assert.deepEqual(reply.body, { device: { id: paired.id, profileId: "sam", label: "Téléphone" }, profile: "sam", ticks: 0 });
    assert.ok(!JSON.stringify(reply).includes(paired.token));
    assert.deepEqual(await svc.deviceRoute("pantry", paired.token, { method: "POST", path: "/sync", body: { conflict: true } }), { status: 409, body: { synced: true, by: paired.id } });
    await assert.rejects(svc.deviceRoute("pantry", paired.token, { method: "GET", path: "/checkout" }), { statusCode: 404, message: "This route is not available to devices." });
    await assert.rejects(svc.deviceRoute("pantry", "forged", { method: "GET", path: "/" }), { statusCode: 401, code: "device-unknown" });
    assert.equal(svc.listDevices("pantry", { profileId: "sam", admin: false }).length, 1);
    assert.deepEqual(svc.listDevices("pantry", { profileId: "alex", admin: true }), []);
    await assert.rejects(svc.revokeDevice("pantry", { profileId: "alex", admin: true }, paired.id), { statusCode: 404 });
    await svc.revokeDevice("pantry", { profileId: "sam", admin: false }, paired.id);
    await assert.rejects(svc.deviceRoute("pantry", paired.token, { method: "GET", path: "/" }), { statusCode: 401 });
    const again = await svc.addDevice("pantry", { profileId: "sam", admin: false });
    await svc.store.set("pantry", { ...svc.state("pantry"), granted: ["schedules"] });
    await assert.rejects(svc.deviceRoute("pantry", again.token, { method: "GET", path: "/" }), { statusCode: 404 });
    await assert.rejects(svc.addDevice("pantry", { profileId: "sam", admin: false }), { statusCode: 404 });
    await svc.store.set("pantry", { ...svc.state("pantry"), granted: ["devices", "storage:shared"] });
    await svc.uninstall("pantry");
    assert.equal(svc.devices.authenticate("pantry", again.token), null);
  } finally { svc.stopAll(); }
});

test("devices: a disabled account's phone is refused, and a deleted account keeps no pairing", async () => {
  const accounts = ["alex", "sam"];
  const { svc } = await pantryService({ accounts });
  const open = (token) => svc.deviceRoute("pantry", token, { method: "GET", path: "/", query: {} });
  try {
    const sam = await svc.addDevice("pantry", { profileId: "sam", admin: false });
    const alex = await svc.addDevice("pantry", { profileId: "alex", admin: true });
    accounts.splice(1, 1);
    await assert.rejects(open(sam.token), { statusCode: 401, code: "device-unknown" });
    assert.equal((await open(alex.token)).body.profile, "alex");
    accounts.push("sam");
    assert.equal((await open(sam.token)).body.profile, "sam", "enabled again");
    await svc.devices.removeProfile("sam");
    await assert.rejects(open(sam.token), { statusCode: 401 });
    assert.equal((await open(alex.token)).body.profile, "alex");
  } finally { svc.stopAll(); }
});
