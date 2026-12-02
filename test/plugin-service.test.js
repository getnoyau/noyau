// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PluginService } from "../server/plugin-service.js";

const repoPlugins = path.resolve(import.meta.dirname, "..", "plugins");

async function setup({ legacy = {}, version = "0.228.1", pluginsDir = repoPlugins } = {}) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-plugins-"));
  const synced = [];
  const service = new PluginService({ pluginsDir, dataDir, version, legacyModules: () => legacy, onLegacyChange: async (module, enabled) => synced.push([module, enabled]) });
  await service.load();
  return { service, dataDir, synced };
}

const admin = { admin: true }, member = { admin: false };

test("les trois plugins intégrés se chargent sans erreur", async () => {
  const { service } = await setup();
  assert.deepEqual(service.problems, []);
  assert.deepEqual([...service.bundled.keys()].sort(), ["noyau-budget", "noyau-calendar", "noyau-groceries"]);
  assert.ok(service.list().plugins.every((plugin) => plugin.kind === "bundled" && plugin.featured === false));
});

test("nouvelle installation : désactivés ; installation existante : état repris", async () => {
  const fresh = await setup({ legacy: { calendar: false, groceries: false, budget: false } });
  assert.ok(fresh.service.list().plugins.every((plugin) => plugin.installed && !plugin.enabled));
  const founder = await setup({ legacy: { calendar: true, groceries: true, budget: false } });
  assert.equal(founder.service.active("noyau-calendar"), true);
  assert.equal(founder.service.active("noyau-groceries"), true);
  assert.equal(founder.service.active("noyau-budget"), false);
});

test("la migration ne repasse pas sur un état déjà enregistré", async () => {
  const { service, dataDir } = await setup({ legacy: { calendar: true } });
  await service.update("noyau-calendar", { enabled: false });
  const again = new PluginService({ pluginsDir: repoPlugins, dataDir, version: "0.228.1", legacyModules: () => ({ calendar: true }) });
  await again.load();
  assert.equal(again.active("noyau-calendar"), false);
});

test("routes et outils coupés quand le plugin l'est", async () => {
  const { service, synced } = await setup({ legacy: { calendar: true, groceries: true, budget: true } });
  assert.ok(service.routeAllowed("/api/calendar/events", admin));
  assert.ok(service.toolAllowed("calendar", admin));
  await service.update("noyau-calendar", { enabled: false });
  assert.deepEqual(synced.at(-1), ["calendar", false]);
  assert.equal(service.routeAllowed("/api/calendar/events", admin), false);
  assert.equal(service.toolAllowed("calendar", admin), false);
  assert.equal(service.routeAllowed("/api/calendarium", admin), true);
  assert.equal(service.routeAllowed("/api/notes", admin), true);
  await service.update("noyau-groceries", { enabled: false });
  assert.equal(service.routeAllowed("/api/mobile/groceries/abc", admin), false);
  assert.equal(service.legacyFlags(admin).budget, true);
});

test("disponibilité : réservé aux admins ou proposé aux membres", async () => {
  const { service } = await setup({ legacy: { budget: true } });
  assert.ok(service.availableTo("noyau-budget", member));
  await service.update("noyau-budget", { availability: "admins" });
  assert.equal(service.availableTo("noyau-budget", member), false);
  assert.equal(service.routeAllowed("/api/finance/summary", member), false);
  assert.ok(service.routeAllowed("/api/finance/summary", admin));
  assert.equal(service.contributions(member).plugins.length, 0);
  assert.equal(service.contributions(admin).plugins[0].views[0].id, "finances");
  await assert.rejects(service.update("noyau-budget", { availability: "everyone" }), /Disponibilité/);
});

test("désinstaller puis réinstaller en acceptant les permissions", async () => {
  const { service } = await setup({ legacy: { budget: true } });
  await service.uninstall("noyau-budget");
  assert.equal(service.describe("noyau-budget").installed, false);
  assert.equal(service.routeAllowed("/api/finance/summary", admin), false);
  await assert.rejects(service.update("noyau-budget", { enabled: true }), /non installé/);
  await assert.rejects(service.install("noyau-budget", { accepted: [] }), /Permissions à accepter/);
  const plugin = await service.install("noyau-budget", { accepted: ["network:api.enablebanking.com", "notifications"] });
  assert.equal(plugin.enabled, true);
  await assert.rejects(service.install("noyau-budget", { accepted: [] }), /déjà installé/);
  await assert.rejects(service.update("inconnu", {}), /introuvable/);
});

test("version de Noyau incompatible : le plugin reste inactif", async () => {
  const { service } = await setup({ legacy: { calendar: true }, version: "0.100.0" });
  assert.equal(service.active("noyau-calendar"), false);
  assert.equal(service.describe("noyau-calendar").compatible, false);
  await assert.rejects(service.update("noyau-calendar", { enabled: true }), /demande Noyau/);
});

test("un manifest invalide est signalé sans bloquer les autres", async () => {
  const pluginsDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-bundled-"));
  await fs.cp(path.join(repoPlugins, "noyau-calendar"), path.join(pluginsDir, "noyau-calendar"), { recursive: true });
  await fs.mkdir(path.join(pluginsDir, "broken"));
  await fs.writeFile(path.join(pluginsDir, "broken", "noyau-plugin.json"), "{\"id\":1}");
  const { service } = await setup({ pluginsDir });
  assert.equal(service.problems.length, 1);
  assert.equal(service.problems[0].dir, "broken");
  assert.ok(service.bundled.has("noyau-calendar"));
});

test("l'ancien réglage Modules pilote le plugin", async () => {
  const { service } = await setup({ legacy: { groceries: false } });
  assert.equal(await service.setLegacy("groceries", true), true);
  assert.equal(service.active("noyau-groceries"), true);
  assert.equal(await service.setLegacy("notes", true), false);
});

// --- Plugins tiers (lot 2) ---

const example = path.resolve(import.meta.dirname, "..", "plugin-examples", "hello");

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

test("installation depuis un dossier : aperçu non vérifié, permissions à accepter, SDK fourni", async () => {
  const { service, dataDir } = await thirdParty();
  const preview = await service.stage({ kind: "folder", path: example });
  assert.equal(preview.id, "hello");
  assert.equal(preview.verified, false);
  assert.equal(preview.replaces, null);
  const plugin = await service.confirm(preview.token, { accepted: [] });
  assert.equal(plugin.kind, "community");
  assert.equal(plugin.verified, false);
  assert.equal(plugin.enabled, true);
  assert.equal(plugin.availability, "members");
  await fs.access(path.join(dataDir, "plugins", "installed", "hello", "1.0.0", "node_modules", "@noyau", "plugin-sdk", "index.js"));
  await assert.rejects(service.confirm(preview.token, {}), { statusCode: 410 });
  const reload = new PluginService({ pluginsDir: repoPlugins, dataDir, version: "0.229.1" });
  await reload.load();
  assert.equal(reload.active("hello"), true);
  service.stopAll();
});

test("installation refusée : permissions non acceptées, identifiant réservé, lien symbolique", async () => {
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
  await assert.rejects(service.stage({ kind: "folder", path: dir }), /Lien symbolique refusé/);
  await assert.rejects(service.stage({ kind: "folder", path: "relatif" }), /chemin absolu/);
});

test("installation depuis une archive .tgz", async () => {
  const { service } = await thirdParty();
  const out = path.join(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-plugin-tgz-")), "hello.tgz");
  const { spawnSync } = await import("node:child_process");
  assert.equal(spawnSync("tar", ["-czf", out, "-C", path.dirname(example), "hello"]).status, 0);
  const preview = await service.stage({ kind: "archive", data: await fs.readFile(out), name: "hello.tgz" });
  assert.equal(preview.id, "hello");
  const plugin = await service.confirm(preview.token, { accepted: [] });
  assert.deepEqual(plugin.source, { kind: "archive", name: "hello.tgz" });
});

test("U2 : chaque compte a ses propres données ; vues nettoyées ; outils MCP par rôle", async () => {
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

test("réglages : valeur servie au plugin, secret scellé sur le disque et jamais renvoyé", async () => {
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

test("réseau et API Noyau : seulement ce qui a été accordé, au nom du compte appelant", async () => {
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
  await assert.rejects(service.hostCall("fetch", { url: "https://interne.orbit.test/" }, context), /adresse privée/);
  assert.deepEqual(fetched, ["https://api.orbit.test/x"]);
  const notes = await service.hostCall("noyau", { name: "notes.list" }, context);
  assert.deepEqual(notes, { notes: [{ id: "n1", title: "Note de lea", updatedAt: undefined, notebookId: undefined, tags: undefined }] });
  assert.equal(calls[0][0], "lea");
});

test("demande d'un membre : notifiée aux admins, effacée quand le plugin lui est ouvert", async () => {
  const { service, notices } = await thirdParty();
  await installExample(service);
  await service.update("hello", { availability: "admins" });
  const catalog = service.catalog(member, "lea");
  assert.deepEqual(catalog.plugins.filter((plugin) => plugin.id === "hello").map(({ available, requested }) => ({ available, requested })), [{ available: false, requested: false }]);
  await service.request("hello", { profileId: "lea", name: "Léa", admin: false }, "Pour mes cours");
  assert.equal(service.catalog(member, "lea").plugins.find((plugin) => plugin.id === "hello").requested, true);
  assert.deepEqual(notices, [["alex", "Léa demande Bonjour"]]);
  assert.equal(service.describe("hello").requests.length, 1);
  await service.update("hello", { availability: "members" });
  assert.equal(service.describe("hello").requests.length, 0);
  await assert.rejects(service.request("hello", { profileId: "lea", name: "Léa", admin: false }), { statusCode: 409 });
});

test("crochets d'agents : jamais sur l'agent d'un autre compte", async () => {
  const { service } = await thirdParty();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-plugin-hook-"));
  await fs.writeFile(path.join(dir, "noyau-plugin.json"), JSON.stringify({ manifestVersion: 1, id: "watcher", name: "Veilleur", version: "1.0.0", author: "Sam", license: "MIT", noyau: ">=0.229.0", availability: "members", permissions: ["threads:read"], server: "index.mjs", contributes: { agents: { hooks: ["agent.close.after"] } } }));
  await fs.writeFile(path.join(dir, "index.mjs"), "export default { hooks: { 'agent.close.after': (payload, ctx) => ({ seen: payload.id, as: ctx.profile.id }) } };");
  const preview = await service.stage({ kind: "folder", path: dir });
  await service.confirm(preview.token, { accepted: ["threads:read"] });
  try {
    assert.deepEqual(await service.dispatchHook("agent.close.after", { id: "a1" }, { ownerId: "lea", actorId: "kim" }), []);
    assert.deepEqual(await service.dispatchHook("agent.close.after", { id: "a1" }, { ownerId: "lea" }), [{ id: "watcher", result: { seen: "a1", as: "lea" } }]);
    await service.update("watcher", { availability: "admins" });
    assert.deepEqual(await service.dispatchHook("agent.close.after", { id: "a1" }, { ownerId: "lea", ownerAdmin: false }), []);
  } finally { service.stopAll(); }
});

test("vue en iframe : jeton signé, fichiers limités au dossier de la vue", async () => {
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

test("désinstaller un plugin tiers : code supprimé, données à la corbeille si demandé", async () => {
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

test("hors ligne : collection déclarée, lecture et envoi d'opérations avec révisions et conflit", async () => {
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

test("catalogue: a signed entry installs as verified and keeps its pinned source", async () => {
  const crypto = await import("node:crypto");
  const { stagePackage } = await import("../server/plugin-package.js");
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const commit = "b".repeat(40);
  const entry = { name: "Bonjour", description: "Exemple", repository: "https://github.com/atlas/hello", versions: [{ version: "1.0.0", source: { git: "https://github.com/atlas/hello.git", commit }, permissions: [] }] };
  const index = Buffer.from(JSON.stringify({ plugins: { hello: entry } }));
  const signature = crypto.sign(null, index, privateKey).toString("base64");
  const asked = [];
  const { service, dataDir } = await thirdParty({ registry: {
    publicKey, fetchIndex: async () => ({ index, signature }),
    stage: (source, dir, options) => { asked.push([source, options]); return stagePackage({ kind: "folder", path: example }, dir); },
  } });
  try {
    assert.deepEqual((await service.registryCatalog()).plugins.map((plugin) => [plugin.id, plugin.version, plugin.installed]), [["hello", "1.0.0", null]]);
    const preview = await service.stage({ kind: "registry", id: "hello" });
    assert.equal(preview.verified, true);
    assert.deepEqual(asked[0], [{ kind: "git", url: "https://github.com/atlas/hello.git", commit }, { official: false }]);
    const plugin = await service.confirm(preview.token, { accepted: [] });
    assert.equal(plugin.verified, true);
    assert.deepEqual(service.state("hello").source, { kind: "registry", id: "hello", version: "1.0.0", commit });
    assert.equal((await service.registryCatalog()).plugins[0].installed, "1.0.0");
    await assert.rejects(service.stage({ kind: "registry", id: "absent" }), { statusCode: 404 });
    const tampered = await thirdParty({ registry: { publicKey, fetchIndex: async () => ({ index: Buffer.from(`${index} `), signature }) } });
    await assert.rejects(tampered.service.stage({ kind: "registry", id: "hello" }), /Signature/);
    tampered.service.stopAll();
    await fs.rm(tampered.dataDir, { recursive: true, force: true });
  } finally {
    service.stopAll();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
