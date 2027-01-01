// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PluginService } from "../apps/server/plugins/service.js";

// A former built-in module still shipped with the core (none is left in plugins/): the bundled code paths.
const repoPlugins = path.resolve(import.meta.dirname, "fixtures", "bundled-plugins");

async function setup({ legacy = {}, version = "0.228.1", pluginsDir = repoPlugins } = {}) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-plugins-"));
  const synced = [];
  const service = new PluginService({ pluginsDir, dataDir, version, legacyModules: () => legacy, onLegacyChange: async (module, enabled) => synced.push([module, enabled]) });
  await service.load();
  return { service, dataDir, synced };
}

const admin = { admin: true };

test("routes and tools are cut when the plugin is", async () => {
  const { service, synced } = await setup({ legacy: { calendar: true, groceries: true, budget: true } });
  assert.ok(service.routeAllowed("/api/finance/summary", admin));
  await service.update("noyau-budget", { enabled: false });
  assert.deepEqual(synced.at(-1), ["budget", false]);
  assert.equal(service.routeAllowed("/api/finance/summary", admin), false);
  assert.equal(service.routeAllowed("/api/financex", admin), true);
  assert.equal(service.routeAllowed("/api/notes", admin), true);
  assert.equal(service.legacyFlags(admin).budget, false);
});

test("uninstall then reinstall, accepting the permissions", async () => {
  const { service } = await setup({ legacy: { budget: true } });
  await service.uninstall("noyau-budget");
  assert.equal(service.describe("noyau-budget").installed, false);
  assert.equal(service.routeAllowed("/api/finance/summary", admin), false);
  await assert.rejects(service.update("noyau-budget", { enabled: true }), /not installed/);
  await assert.rejects(service.install("noyau-budget", { accepted: [] }), /Permissions to accept/);
  const plugin = await service.install("noyau-budget", { accepted: ["network:api.enablebanking.com", "notifications"] });
  assert.equal(plugin.enabled, true);
  await assert.rejects(service.install("noyau-budget", { accepted: [] }), /already installed/);
  await assert.rejects(service.update("inconnu", {}), /not found/);
});

test("incompatible Noyau version: the plugin stays inactive", async () => {
  const { service } = await setup({ legacy: { budget: true }, version: "0.100.0" });
  assert.equal(service.active("noyau-budget"), false);
  assert.equal(service.describe("noyau-budget").compatible, false);
  await assert.rejects(service.update("noyau-budget", { enabled: true }), /demande Noyau/);
});

// --- Third-party plugins (batch 2) ---

const example = path.resolve(import.meta.dirname, "..", "examples", "plugins", "hello");

async function thirdParty(options = {}) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-plugins-tp-"));
  const notices = [], calls = [];
  const service = new PluginService({
    pluginsDir: repoPlugins, dataDir, version: "0.229.1", legacyModules: () => ({}),
    adminIds: () => ["alex"], notify: async (profileId, entry) => notices.push([profileId, entry.title]),
    noyauApi: ({ profileId }) => async (method, apiPath) => { calls.push([profileId, method, apiPath]); return { notes: [{ id: "n1", title: `Note de ${profileId}`, body: "secret" }] }; },
    ...options,
  });
  await service.load();
  return { service, dataDir, notices, calls };
}

async function installExample(service, { permissions = [], dir = example } = {}) {
  const preview = await service.stage({ kind: "folder", path: dir });
  return service.confirm(preview.token, { accepted: permissions });
}

test("install from a folder: unverified preview, permissions to accept, SDK provided", async () => {
  const { service, dataDir } = await thirdParty();
  const preview = await service.stage({ kind: "folder", path: example });
  assert.equal(preview.id, "hello");
  assert.equal(preview.verified, false);
  assert.equal(preview.replaces, null);
  const features = [{ kind: "view", label: "Bonjour" }, { kind: "view", label: "Carte de vœux" }, { kind: "widget", label: "Salutations" }, { kind: "tool", label: "greet" }];
  assert.deepEqual(preview.features, features, "the preview names what the plugin adds");
  const plugin = await service.confirm(preview.token, { accepted: [] });
  assert.deepEqual(plugin.features, features);
  assert.equal(plugin.kind, "community");
  assert.equal(plugin.verified, false);
  assert.equal(plugin.enabled, true);
  assert.equal(plugin.availability, "members");
  for (const scope of ["@getnoyau", "@noyau"]) await fs.access(path.join(dataDir, "plugins", "installed", "hello", "1.0.0", "node_modules", scope, "plugin-sdk", "index.js"));
  await assert.rejects(service.confirm(preview.token, {}), { statusCode: 410 });
  const reload = new PluginService({ pluginsDir: repoPlugins, dataDir, version: "0.229.1" });
  await reload.load();
  assert.equal(reload.active("hello"), true);
  service.stopAll();
});

test("install refused: permissions not accepted, reserved id, symlink", async () => {
  const { service } = await thirdParty();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-plugin-src-"));
  await fs.cp(example, dir, { recursive: true });
  const manifest = JSON.parse(await fs.readFile(path.join(dir, "noyau-plugin.json"), "utf8"));
  await fs.writeFile(path.join(dir, "noyau-plugin.json"), JSON.stringify({ ...manifest, permissions: ["notes:read"] }));
  const preview = await service.stage({ kind: "folder", path: dir });
  await assert.rejects(service.confirm(preview.token, { accepted: [] }), { statusCode: 422 });
  await fs.writeFile(path.join(dir, "noyau-plugin.json"), JSON.stringify({ ...manifest, id: "noyau-calendar" }));
  await assert.rejects(service.stage({ kind: "folder", path: dir }), { statusCode: 422 });
  await fs.writeFile(path.join(dir, "noyau-plugin.json"), JSON.stringify(manifest));
  await fs.symlink("/etc/hostname", path.join(dir, "lien"));
  await assert.rejects(service.stage({ kind: "folder", path: dir }), /Symlink not allowed/);
  await assert.rejects(service.stage({ kind: "folder", path: "relatif" }), /chemin absolu/);
});

test("U2: each account has its own data; views cleaned; MCP tools by role", async () => {
  const { service } = await thirdParty();
  await installExample(service);
  try {
    const first = await service.invoke("hello", "tool", "greet", { arguments: { name: "Sam" } }, { profileId: "alex", admin: true });
    assert.deepEqual(first, { message: "Bonjour Sam !", total: 1 });
    await service.invoke("hello", "tool", "greet", { arguments: { name: "Kim" } }, { profileId: "alex", admin: true });
    const other = await service.invoke("hello", "tool", "greet", { arguments: { name: "Lou" } }, { profileId: "lea", admin: false });
    assert.equal(other.total, 1);
    const widget = await service.invoke("hello", "widget", "counter", {}, { profileId: "alex", admin: true });
    assert.equal(widget.blocks.find((block) => block.type === "stat").value, "2");
    const route = await service.invoke("hello", "route", null, { method: "GET", path: "/count" }, { profileId: "lea", admin: false });
    assert.deepEqual(route, { status: 200, body: { count: 1 } });
    assert.deepEqual(service.mcpTools({ admin: false }).map((tool) => tool.name), ["p_hello__greet"]);
    await service.update("hello", { availability: "admins" });
    assert.deepEqual(service.mcpTools({ admin: false }), []);
    await assert.rejects(service.invoke("hello", "tool", "greet", { arguments: {} }, { profileId: "lea", admin: false }), { statusCode: 404 });
    await assert.rejects(service.invoke("hello", "tool", "absent", {}, { profileId: "alex", admin: true }), { statusCode: 404 });
  } finally { service.stopAll(); }
});

test("settings: value served to the plugin, secret sealed on disk and never returned", async () => {
  const { service, dataDir } = await thirdParty();
  await installExample(service);
  try {
    await service.saveSettings("hello", { greeting: "Salut" });
    assert.equal((await service.invoke("hello", "tool", "greet", { arguments: { name: "Sam" } }, { profileId: "alex", admin: true })).message, "Salut Sam !");
    const entry = service.thirdParty.get("hello");
    entry.manifest.contributes.settings.push({ key: "token", label: "Jeton", type: "secret" });
    await service.saveSettings("hello", { token: "jeton-atlas-123" });
    const disk = await fs.readFile(path.join(dataDir, "plugins", "state.json"), "utf8");
    assert.ok(!disk.includes("jeton-atlas-123"));
    assert.deepEqual(service.settingsView("hello").find((setting) => setting.key === "token"), { key: "token", label: "Jeton", type: "secret", set: true });
    assert.equal(await service.hostCall("secrets.get", { name: "token" }, { pluginId: "hello", profileId: "alex" }), "jeton-atlas-123");
    assert.equal(await service.hostCall("secrets.get", { name: "greeting" }, { pluginId: "hello", profileId: "alex" }), null);
  } finally { service.stopAll(); }
});

test("network and Noyau API: only what was granted, on behalf of the calling account", async () => {
  const fetched = [];
  const { service, calls } = await thirdParty({
    pinnedFetch: async (url) => { fetched.push(String(url)); return new Response("{}", { status: 200, headers: { "content-type": "application/json" } }); },
    lookup: async (host) => [{ address: host === "interne.orbit.test" ? "10.0.0.4" : "93.184.216.34" }],
  });
  await installExample(service);
  const context = { pluginId: "hello", profileId: "lea" };
  await assert.rejects(service.hostCall("fetch", { url: "https://api.orbit.test/x" }, context), { code: "network-denied" });
  await assert.rejects(service.hostCall("noyau", { name: "notes.list" }, context), { code: "permission-denied" });
  await assert.rejects(service.hostCall("noyau", { name: "notify", args: { title: "x" } }, context), { code: "permission-denied" });
  const state = service.state("hello");
  await service.store.set("hello", { ...state, granted: ["network:*.orbit.test", "notes:read"] });
  assert.equal((await service.hostCall("fetch", { url: "https://api.orbit.test/x" }, context)).status, 200);
  await assert.rejects(service.hostCall("fetch", { url: "http://api.orbit.test/x" }, context), { code: "network-denied" });
  await assert.rejects(service.hostCall("fetch", { url: "https://interne.orbit.test/" }, context), /private address/);
  assert.deepEqual(fetched, ["https://api.orbit.test/x"]);
  const notes = await service.hostCall("noyau", { name: "notes.list" }, context);
  assert.deepEqual(notes, { notes: [{ id: "n1", title: "Note de lea", updatedAt: undefined, notebookId: undefined, tags: undefined }] });
  assert.equal(calls[0][0], "lea");
});

test("iframe view: signed token, files limited to the view folder", async () => {
  const { service } = await thirdParty();
  await installExample(service);
  const { token, url } = service.frameToken("hello", "card", { profileId: "lea", admin: false });
  assert.match(url, /^\/plugin-frame\/[^/]+\/index\.html$/);
  assert.ok(service.frameFile(token, "card.js").endsWith(path.join("ui", "card.js")));
  assert.throws(() => service.frameFile(token, "../server.js"), { statusCode: 403 });
  assert.throws(() => service.frameFile(`${token.slice(0, -2)}xx`, "index.html"), { statusCode: 403 });
  assert.throws(() => service.frameToken("hello", "home", { profileId: "lea", admin: false }), { statusCode: 404 });
  await service.update("hello", { enabled: false });
  assert.throws(() => service.frameFile(token, "index.html"), { statusCode: 404 });
});

test("uninstall a third-party plugin: code removed, data trashed if requested", async () => {
  const { service, dataDir } = await thirdParty();
  await installExample(service);
  await service.invoke("hello", "tool", "greet", { arguments: { name: "Sam" } }, { profileId: "alex", admin: true });
  service.stopAll();
  assert.deepEqual(await service.uninstall("hello", { purge: true }), { id: "hello", removed: true, purged: true });
  assert.equal(service.describe("hello"), null);
  await assert.rejects(fs.access(path.join(dataDir, "plugins", "installed", "hello")));
  const trash = await fs.readdir(path.join(dataDir, "plugins", "trash"));
  assert.equal(trash.length, 1);
  assert.match(trash[0], /^hello-\d+$/);
});

test("offline: declared collection, reading and sending operations with revisions and conflict", async () => {
  const { service } = await thirdParty();
  await installExample(service);
  const contribution = service.contributions("member").plugins.find((plugin) => plugin.id === "hello");
  assert.deepEqual(contribution.offline, { views: ["home"], actions: ["greet"], collections: [{ name: "wishes", title: "Vœux" }] });
  const who = { profileId: "lea", admin: false };
  const first = await service.invoke("hello", "offline", "wishes", { mode: "push", ops: [{ id: "o1", type: "put", recordId: "w1", data: { text: "Bonne année" }, baseRev: null }] }, who);
  assert.equal(first.results[0].status, "ok");
  assert.equal(first.results[0].record.rev, 1);
  const stale = await service.invoke("hello", "offline", "wishes", { mode: "push", ops: [{ id: "o2", type: "put", recordId: "w1", data: { text: "Joyeux Noël" }, baseRev: null }] }, who);
  assert.equal(stale.results[0].status, "conflict");
  assert.equal(stale.results[0].record.text, "Bonne année");
  const invalid = await service.invoke("hello", "offline", "wishes", { mode: "push", ops: [{ id: "o3", type: "put", recordId: "w2", data: { text: " " } }] }, who);
  assert.equal(invalid.results[0].status, "invalid");
  const pulled = await service.invoke("hello", "offline", "wishes", { mode: "pull" }, who);
  assert.deepEqual(pulled.records.map((record) => record.text), ["Bonne année"]);
  assert.deepEqual((await service.invoke("hello", "offline", "wishes", { mode: "pull" }, { profileId: "sam", admin: false })).records, [], "chaque compte a sa collection");
  await assert.rejects(service.invoke("hello", "offline", "secret", { mode: "pull" }, who), { statusCode: 404 });
  service.stopAll();
});
