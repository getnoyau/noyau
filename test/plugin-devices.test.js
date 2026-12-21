// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import sharp from "sharp";
import { definePlugin, testPlugin } from "../packages/plugin-sdk/index.js";
import { scheduleMs, validateManifest } from "../packages/shared/plugin-manifest.js";
import { DEVICE_MAX, DEVICE_TTL_MS, PluginDevices } from "../apps/server/plugins/devices.js";
import { THUMBNAIL_MAX_BYTES, thumbnailWebp } from "../apps/server/plugins/capabilities.js";
import { PluginService, deviceRouteMatches } from "../apps/server/plugins/service.js";
import { pluginDeviceRoutes } from "../apps/server/plugins/routes.js";

const repoPlugins = path.resolve(import.meta.dirname, "..", "plugins");
const temps = [];
const tempDir = async (prefix) => { const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix)); temps.push(dir); return dir; };
test.after(() => Promise.all(temps.map((dir) => fs.rm(dir, { recursive: true, force: true }))));

const base = { manifestVersion: 1, id: "pantry", name: "Garde-manger", version: "1.0.0", description: "x", author: { name: "A" }, license: "MIT", noyau: ">=0.229.0", server: "server.js" };

test("manifest: schedules and devices need their permission, a server and sane values", () => {
  const ok = validateManifest({ ...base, permissions: ["schedules", "devices", "media:thumbnail"], contributes: { schedules: [{ id: "prices", every: "6h", title: "Prix" }], devices: { routes: ["GET /", "POST /sync", "POST /sync", "GET /items/:id"] } } });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.manifest.contributes.schedules, [{ id: "prices", every: "6h", title: "Prix" }]);
  assert.deepEqual(ok.manifest.contributes.devices.routes, ["GET /", "POST /sync", "GET /items/:id"]);
  assert.equal(scheduleMs("6h"), 6 * 3_600_000);
  assert.equal(scheduleMs("0h"), null);
  assert.equal(validateManifest({ ...base, contributes: { schedules: [{ id: "prices", every: "6h" }] } }).ok, false);
  assert.equal(validateManifest({ ...base, contributes: { devices: { routes: ["GET /"] } } }).ok, false);
  assert.equal(validateManifest({ ...base, server: undefined, permissions: ["schedules"], contributes: { schedules: [{ id: "prices", every: "6h" }] } }).ok, false);
  for (const every of ["5m", "8d", "6", "h", "1w"]) assert.equal(validateManifest({ ...base, permissions: ["schedules"], contributes: { schedules: [{ id: "a", every }] } }).ok, false, every);
  for (const route of ["/sync", "GET sync", "GET /../x", "OPTIONS /", "GET /a?b", "GET //x"]) assert.equal(validateManifest({ ...base, permissions: ["devices"], contributes: { devices: { routes: [route] } } }).ok, false, route);
  assert.equal(validateManifest({ ...base, permissions: ["devices"], contributes: { devices: { routes: [] } } }).ok, false);
});

test("device routes: verb and pattern match like the plugin's own routes", () => {
  assert.ok(deviceRouteMatches("GET /", "GET", "/"));
  assert.ok(deviceRouteMatches("POST /sync", "POST", "/sync/"));
  assert.ok(deviceRouteMatches("GET /items/:id", "GET", "/items/42"));
  assert.ok(!deviceRouteMatches("GET /items/:id", "GET", "/items/42/x"));
  assert.ok(!deviceRouteMatches("POST /sync", "GET", "/sync"));
  assert.ok(!deviceRouteMatches("GET /", "GET", "/checkout"));
});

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

test("thumbnails: square WebP on white, size clamped, output bounded, junk refused", async () => {
  const png = await sharp({ create: { width: 640, height: 320, channels: 4, background: { r: 200, g: 10, b: 10, alpha: 0.5 } } }).png().toBuffer();
  const small = await thumbnailWebp(png);
  assert.match(small.dataUrl, /^data:image\/webp;base64,/);
  assert.equal(small.width, 112);
  const meta = await sharp(Buffer.from(small.dataUrl.split(",")[1], "base64")).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height, meta.hasAlpha], ["webp", 112, 112, false]);
  assert.equal((await thumbnailWebp(png, { size: 4000 })).width, 512);
  assert.equal((await thumbnailWebp(png, { size: 2 })).width, 16);
  assert.ok((await thumbnailWebp(png, { size: 512, quality: 100 })).bytes <= THUMBNAIL_MAX_BYTES);
  const whole = await thumbnailWebp(await sharp({ create: { width: 900, height: 1600, channels: 3, background: "red" } }).png().toBuffer(), { size: 320, fit: "inside" });
  assert.deepEqual([whole.width, whole.height], [180, 320], "keeps the shape of the image");
  await assert.rejects(thumbnailWebp(Buffer.from("<svg onload=alert(1)>")), { statusCode: 422 });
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

test("device surface: bearer token, CORS for the apps only, rate limit, former path keeps its replies", async (t) => {
  const { svc } = await pantryService();
  const app = express();
  app.use(express.json());
  app.use("/api/mobile/pantry", pluginDeviceRoutes({ service: svc, pluginId: "pantry" }));
  app.use("/api/plugins/:id/device", pluginDeviceRoutes({ service: svc, limit: 5 }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => { server.close(); svc.stopAll(); });
  const root = `http://127.0.0.1:${server.address().port}`;
  const { token } = await svc.addDevice("pantry", { profileId: "sam", admin: false });
  const auth = { authorization: `Bearer ${token}` };
  let response = await fetch(`${root}/api/plugins/pantry/device/`, { headers: { ...auth, origin: "capacitor://localhost" } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "capacitor://localhost");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal((await response.json()).profile, "sam");
  response = await fetch(`${root}/api/plugins/pantry/device/sync`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ conflict: true }) });
  assert.equal(response.status, 409);
  response = await fetch(`${root}/api/plugins/pantry/device/`, { headers: { ...auth, origin: "https://evil.test" } });
  assert.deepEqual([response.status, await response.json()], [403, { error: "Mobile origin refused." }]);
  assert.equal((await fetch(`${root}/api/plugins/pantry/device/`, { method: "OPTIONS", headers: { origin: "https://localhost" } })).status, 204);
  response = await fetch(`${root}/api/plugins/pantry/device/`, { headers: { authorization: "Bearer nope" } });
  assert.deepEqual([response.status, await response.json()], [401, { error: "Device not paired, expired, or revoked.", code: "device-unknown" }]);
  response = await fetch(`${root}/api/plugins/pantry/device/`, { headers: auth });
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("retry-after"), "60");
  response = await fetch(`${root}/api/mobile/pantry`, { headers: { authorization: "Bearer nope" } });
  assert.deepEqual([response.status, await response.json()], [401, { error: "Device not paired, expired, or revoked." }]);
  response = await fetch(`${root}/api/mobile/pantry/sync`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: "{}" });
  assert.deepEqual([response.status, await response.json()], [200, { synced: true, by: svc.listDevices("pantry", { profileId: "sam", admin: false })[0].id }]);
});

test("schedules: due tasks run once at a time, without an account, and record their outcome", async () => {
  const { svc, tick } = await pantryService();
  try {
    let runs = svc.runDueSchedules();
    assert.equal(runs.length, 1);
    assert.equal(svc.runDueSchedules().length, 0);
    assert.deepEqual(await runs[0], { lastRunAt: svc.scheduleRuns.get("pantry/tick").lastRunAt, ok: true });
    assert.equal(svc.runDueSchedules().length, 0);
    tick(15 * 60_000);
    runs = svc.runDueSchedules();
    await Promise.all(runs);
    assert.equal(await svc.hostCall("shared.get", { key: "ticks" }, { pluginId: "pantry", profileId: null }), 2);
    assert.equal(await svc.hostCall("shared.get", { key: "ownStorage" }, { pluginId: "pantry", profileId: null }), "No account in a background task: use ctx.sharedStorage.");
    tick(15 * 60_000);
    await svc.store.set("pantry", { ...svc.state("pantry"), granted: ["devices"] });
    assert.equal(svc.runDueSchedules().length, 0);
  } finally { svc.stopAll(); }
});

test("schedules.run: a plugin starts its own declared task now, never twice at once", async () => {
  const { svc } = await pantryService();
  try {
    const kick = (id) => svc.invoke("pantry", "route", null, { method: "POST", path: "/kick", body: { id } }, { profileId: "sam", admin: false });
    assert.deepEqual((await kick()).body, { started: true });
    assert.deepEqual(svc.runScheduleNow("pantry", "tick"), { started: false });
    await Promise.all(svc.scheduleRunning.values());
    assert.equal(await svc.hostCall("shared.get", { key: "ticks" }, { pluginId: "pantry", profileId: null }), 1);
    await assert.rejects(kick("other"), { message: "Unknown background task." });
    await svc.store.set("pantry", { ...svc.state("pantry"), granted: ["devices"] });
    await assert.rejects(svc.hostCall("schedules.run", { id: "tick" }, { pluginId: "pantry", profileId: "sam" }), { code: "permission-denied" });
  } finally { svc.stopAll(); }
});

test("media:thumbnail: needs the permission and a declared host, source size capped", async () => {
  const png = await sharp({ create: { width: 200, height: 100, channels: 3, background: "#123456" } }).png().toBuffer();
  const sent = [];
  const { svc } = await pantryService({ pinnedFetch: async (url) => { sent.push(String(url)); return new Response(png, { status: 200, headers: { "content-type": "image/png" } }); } });
  try {
    const paired = await svc.addDevice("pantry", { profileId: "sam", admin: false });
    assert.ok(paired.token);
    const thumb = await svc.invoke("pantry", "route", null, { method: "GET", path: "/thumb" }, { profileId: "sam", admin: false });
    assert.equal(thumb.body.width, 64);
    assert.deepEqual(sent, ["https://img.pantry.test/a.png"]);
    await assert.rejects(svc.hostCall("media.thumbnail", { url: "https://elsewhere.test/a.png" }, { pluginId: "pantry", profileId: "sam" }), { code: "network-denied" });
    await svc.store.set("pantry", { ...svc.state("pantry"), granted: ["network:img.pantry.test"] });
    await assert.rejects(svc.hostCall("media.thumbnail", { url: "https://img.pantry.test/a.png" }, { pluginId: "pantry", profileId: "sam" }), { code: "permission-denied" });
  } finally { svc.stopAll(); }
});

test("SDK testPlugin: schedules run without an account, routes as a device, thumbnails checked", async () => {
  const plugin = definePlugin({
    routes: { "GET /": async (_request, ctx) => ({ device: ctx.device }) },
    schedules: { refresh: async (ctx) => { await ctx.sharedStorage.set("at", 1); await ctx.storage.get("x"); }, count: async (ctx) => ctx.sharedStorage.set("count", ((await ctx.sharedStorage.get("count")) || 0) + 1) },
    actions: { kick: async (_input, ctx) => ctx.schedules.run("count") },
    tools: { thumb: async ({ url }, ctx) => ctx.media.thumbnail(url, { size: 32 }) },
  });
  assert.throws(() => definePlugin({ schedules: { refresh: 1 } }), /schedules\.refresh/);
  const bench = testPlugin(plugin, { permissions: ["storage:shared", "schedules", "media:thumbnail", "network:img.test"], thumbnail: async (url, options) => ({ dataUrl: `data:image/webp;base64,${url}`, width: options.size }) });
  await assert.rejects(bench.schedule("refresh"), /tâche de fond/);
  assert.deepEqual(bench.sharedStorage(), { at: 1 });
  assert.deepEqual((await bench.route("GET", "/", { device: true, as: "sam" })).body, { device: { id: "device-test", label: "Appareil", profileId: "sam" } });
  assert.deepEqual((await bench.route("GET", "/")).body, { device: null });
  assert.equal((await bench.tool("thumb", { url: "https://img.test/a.png" })).width, 32);
  await assert.rejects(bench.tool("thumb", { url: "https://other.test/a.png" }), { code: "network-denied" });
  assert.deepEqual(await bench.action("kick"), { started: true });
  assert.equal(bench.sharedStorage().count, 1);
  await assert.rejects(testPlugin(plugin).action("kick"), { code: "permission-denied" });
  await assert.rejects(testPlugin(plugin).tool("thumb", { url: "https://img.test/a.png" }), { code: "permission-denied" });
});
