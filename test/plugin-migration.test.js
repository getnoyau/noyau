// SPDX-License-Identifier: AGPL-3.0-only
// Former built-in modules moved to the signed catalogue: reinstall on upgrade, one-time data import, old paths kept.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { legacyPluginRoutes } from "../apps/server/plugins/routes.js";
import { stagePackage } from "../apps/server/plugins/package.js";
import { PluginService } from "../apps/server/plugins/service.js";
import { closeServer, onTeardown, removeTempDir } from "../apps/server/test-support/teardown.js";
// Built at run time so the public export scan does not mistake these fake keys for real ones.
const PEM_BEGIN = ["-----BEGIN", "PRIVATE KEY-----"].join(" ");
const PEM_END = ["-----END", "PRIVATE KEY-----"].join(" ");

const example = path.resolve(import.meta.dirname, "..", "examples", "plugins", "hello");
const admin = { admin: true }, member = { admin: false };

async function tempDir(t, prefix) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  onTeardown(t, () => removeTempDir(dir));
  return dir;
}

// A catalogue holding noyau-calendar 2.0.0, signed with a throwaway key; « Git » is a local copy of the hello example.
async function catalogue(t) {
  const pkg = await tempDir(t, "noyau-migration-pkg-");
  await fs.cp(example, pkg, { recursive: true });
  const manifest = JSON.parse(await fs.readFile(path.join(pkg, "noyau-plugin.json"), "utf8"));
  await fs.writeFile(path.join(pkg, "noyau-plugin.json"), JSON.stringify({ ...manifest, id: "noyau-calendar", name: "Calendrier", version: "2.0.0", permissions: ["storage:shared", "todos:read"], homepage: "https://github.com/getnoyau/noyau-calendar" }));
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  const index = Buffer.from(JSON.stringify({ plugins: { "noyau-calendar": { versions: [{ version: "2.0.0", source: { git: "https://github.com/getnoyau/noyau-calendar", commit: "a".repeat(40) } }] } } }));
  const fetches = [];
  const registry = {
    publicKey,
    fetchIndex: async () => { fetches.push(Date.now()); return { index, signature: crypto.sign(null, index, privateKey).toString("base64") }; },
    stage: (_source, stagingDir, options) => stagePackage({ kind: "folder", path: pkg }, stagingDir, options),
  };
  return { registry, fetches };
}

async function setup(t, { legacy = {}, state = null, registry = {}, files = {} } = {}) {
  const dataDir = await tempDir(t, "noyau-migration-data-");
  const pluginsDir = await tempDir(t, "noyau-migration-bundled-");
  if (state) {
    await fs.mkdir(path.join(dataDir, "plugins"), { recursive: true });
    await fs.writeFile(path.join(dataDir, "plugins", "state.json"), JSON.stringify(state));
  }
  for (const [name, content] of Object.entries(files)) await fs.writeFile(path.join(dataDir, name), JSON.stringify(content));
  const service = new PluginService({ pluginsDir, dataDir, version: "0.286.0", legacyModules: () => legacy, primaryProfileId: () => "alex", registry });
  await service.load();
  return { service, dataDir };
}

test("upgrade: a module that was on is queued for reinstall, one that was off leaves nothing", async (t) => {
  const fromSwitch = await setup(t, { legacy: { calendar: true } });
  assert.deepEqual(fromSwitch.service.pendingReinstalls(), [{ id: "noyau-calendar", module: "calendar", error: null, failedAt: null }]);
  assert.equal(fromSwitch.service.routeAllowed("/api/calendar/events", admin), false, "nothing answers until the plugin is back");
  assert.equal(fromSwitch.service.legacyFlags(admin).calendar, undefined);

  const bundledOn = await setup(t, { state: { "noyau-calendar": { installed: true, enabled: true, availability: "admins", source: { kind: "bundled" } } } });
  assert.equal(bundledOn.service.state("noyau-calendar").reinstall.availability, "admins");

  const bundledOff = await setup(t, { legacy: { calendar: true }, state: { "noyau-calendar": { installed: true, enabled: false, source: { kind: "bundled" } } } });
  assert.deepEqual(bundledOff.service.pendingReinstalls(), []);
  assert.ok(!bundledOff.service.state("noyau-calendar"));

  const fresh = await setup(t, { legacy: { calendar: false } });
  assert.deepEqual(fresh.service.pendingReinstalls(), []);
});

test("reinstall comes from the signed catalogue, keeps the switch and imports the former data once", async (t) => {
  const { registry } = await catalogue(t);
  const subscriptions = [{ id: "s1", name: "Perso", url: "https://example.com/a.ics" }, { id: "s2", name: "Kim", url: "https://example.com/b.ics", profileId: "kim", enabled: false }, { id: "bad" }];
  const { service, dataDir } = await setup(t, {
    registry,
    state: { "noyau-calendar": { installed: true, enabled: true, availability: "admins", source: { kind: "bundled" } } },
    files: { "calendar-subscriptions.json": subscriptions },
  });
  assert.deepEqual(await service.reinstallPending(), [{ id: "noyau-calendar", reinstalled: true }]);
  const state = service.state("noyau-calendar");
  assert.deepEqual([state.installed, state.enabled, state.availability, state.source.kind, state.version], [true, true, "admins", "registry", "2.0.0"]);
  assert.equal(state.reinstall, undefined);
  assert.deepEqual(service.pendingReinstalls(), []);
  assert.equal(service.availableTo("noyau-calendar", member), false);
  assert.ok(service.routeAllowed("/api/calendar/events", admin));

  const stored = await service.storage("noyau-calendar", ".instance");
  assert.deepEqual(stored.subscriptions.map((sub) => [sub.id, sub.profileId, sub.enabled]), [["s1", "alex", true], ["s2", "kim", false]]);
  await assert.rejects(fs.access(path.join(dataDir, "calendar-subscriptions.json")));
  await fs.access(path.join(dataDir, "calendar-subscriptions.json.imported"));
  assert.equal(await service.importLegacyData("noyau-calendar"), false, "imported only once");

  // Next start: the catalogue copy loads again despite the reserved prefix, and its old paths still answer.
  const restarted = new PluginService({ pluginsDir: service.pluginsDir, dataDir, version: "0.286.0", legacyModules: () => ({}), primaryProfileId: () => "alex", registry });
  await restarted.load();
  assert.deepEqual(restarted.problems, []);
  assert.ok(restarted.active("noyau-calendar"));
  assert.ok(restarted.routeAllowed("/api/calendar/events", admin));
  assert.deepEqual(restarted.pendingReinstalls(), []);
});

test("data the plugin already holds wins over the former file", async (t) => {
  const { registry } = await catalogue(t);
  const { service } = await setup(t, { registry, legacy: { calendar: true }, files: { "calendar-subscriptions.json": [{ id: "old", url: "https://example.com/a.ics" }] } });
  await service.writeStorage("noyau-calendar", ".instance", (data) => { data.subscriptions = [{ id: "kept", url: "https://example.com/k.ics", profileId: "alex" }]; });
  await service.reinstallPending();
  assert.deepEqual((await service.storage("noyau-calendar", ".instance")).subscriptions.map((sub) => sub.id), ["kept"]);
});

test("a failed reinstall is kept for the admin banner, and a retry succeeds", async (t) => {
  const { registry } = await catalogue(t);
  const { service } = await setup(t, { legacy: { calendar: true }, registry: { ...registry, fetchIndex: async () => { throw new Error("Catalogue injoignable."); } } });
  assert.deepEqual(await service.reinstallPending(), [{ id: "noyau-calendar", reinstalled: false, error: "Catalogue injoignable." }]);
  const [pending] = service.pendingReinstalls();
  assert.equal(pending.error, "Catalogue injoignable.");
  assert.ok(pending.failedAt);
  assert.equal(service.state("noyau-calendar").installed, false);

  service.registry.fetchIndex = registry.fetchIndex;
  assert.deepEqual(await service.reinstallPending(), [{ id: "noyau-calendar", reinstalled: true }]);
  assert.equal(service.state("noyau-calendar").availability, "members");
  assert.deepEqual(service.pendingReinstalls(), []);
});

test("former paths and tool names lead to the catalogue plugin", async (t) => {
  const { service } = await setup(t);
  assert.deepEqual(service.legacyRoute("/api/calendar/events"), { id: "noyau-calendar", path: "/events" });
  assert.deepEqual(service.legacyRoute("/api/calendar"), { id: "noyau-calendar", path: "/" });
  assert.deepEqual(service.legacyRoute("/api/calendar/subscriptions/s1"), { id: "noyau-calendar", path: "/subscriptions/s1" });
  assert.equal(service.legacyRoute("/api/calendarium"), null);
  assert.equal(service.legacyRoute("/api/notes"), null);
  assert.equal(service.toolAlias("calendar"), "p_noyau_calendar__calendar");
  assert.equal(service.toolAlias("notes_search"), null);
});

// Mounted under /api as in server/index.js, where request.path no longer starts with /api.
test("the former path is relayed to the plugin over HTTP, not left to the 404 fallback", async (t) => {
  const { registry } = await catalogue(t);
  const { service } = await setup(t, { registry, legacy: { calendar: true } });
  await service.reinstallPending();
  await service.update("noyau-calendar", { availability: "members" });
  const app = express();
  app.use((request, _response, next) => { request.profile = { id: "alex" }; next(); });
  app.use("/api", legacyPluginRoutes({ service, isAdmin: () => true }));
  app.use((_request, response) => response.status(404).json({ code: "unknown-route" }));
  const server = app.listen(0, "127.0.0.1");
  onTeardown(t, async () => { await closeServer(server); await service.stopAll(); });
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const reply = await fetch(`${base}/api/calendar/count`);
  assert.equal(reply.status, 200);
  assert.deepEqual(await reply.json(), { count: 0 });
  assert.equal((await (await fetch(`${base}/api/notes`)).json()).code, "unknown-route");
});

// --- Courses (noyau-groceries) ---

async function groceriesCatalogue(t) {
  const pkg = await tempDir(t, "noyau-migration-groceries-");
  await fs.cp(example, pkg, { recursive: true });
  const manifest = JSON.parse(await fs.readFile(path.join(pkg, "noyau-plugin.json"), "utf8"));
  await fs.writeFile(path.join(pkg, "noyau-plugin.json"), JSON.stringify({ ...manifest, id: "noyau-groceries", name: "Courses", version: "1.0.0", permissions: ["storage:shared", "devices"], contributes: { ...manifest.contributes, devices: { routes: ["GET /", "POST /sync"] } }, homepage: "https://github.com/getnoyau/noyau-groceries" }));
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  const index = Buffer.from(JSON.stringify({ plugins: { "noyau-groceries": { versions: [{ version: "1.0.0", source: { git: "https://github.com/getnoyau/noyau-groceries", commit: "b".repeat(40) } }] } } }));
  return {
    publicKey,
    fetchIndex: async () => ({ index, signature: crypto.sign(null, index, privateKey).toString("base64") }),
    stage: (_source, stagingDir, options) => stagePackage({ kind: "folder", path: pkg }, stagingDir, options),
  };
}

test("Courses: households, sharing, paired phones, imports, price book and region move to the plugin without loss", async (t) => {
  const registry = await groceriesCatalogue(t);
  const token = "phone-token-of-alex";
  const hash = crypto.createHash("sha256").update(token).digest("hex");
  const later = Date.now() + 30 * 86_400_000;
  const groceries = {
    alex: {
      state: { revision: 7, items: [{ id: "i1", label: "Tomates" }], customRecipes: [{ id: "r1", title: "Soupe" }, { id: "r2", title: "Gratin" }], preferences: { r2: "dislike" } },
      seen: ["op-1", "op-2"],
      devices: [{ id: "d1", name: "iPhone", hash, expiresAt: later, createdAt: 1 }, { id: "old", name: "Ancien", hash: "f".repeat(64), expiresAt: 1, createdAt: 1 }],
    },
    kim: { state: { revision: 0, items: [] }, seen: [], devices: [{ id: "d2", name: "Pixel", hash: "e".repeat(64), expiresAt: later, createdAt: 2 }] },
    sam: { state: { revision: 3, items: [{ id: "s1", label: "Pain" }] }, seen: [] },
    __grocery_sharing__: { members: { kim: "alex" } },
  };
  const { service, dataDir } = await setup(t, {
    registry,
    legacy: { groceries: true },
    files: {
      "groceries.json": groceries,
      "recipe-import-jobs.json": { alex: { jobs: [{ id: "j1", url: "https://example.com/r", status: "loading" }, { id: "j2", url: "https://example.com/s", status: "ready", result: { title: "S" } }] } },
      "groceries-prices.json": { book: { updatedAt: "2026-11-30T10:00:00.000Z", products: [{ label: "Riz" }], deals: [], stores: [] } },
      "groceries-region.json": { postcodePrefixes: ["75", "92"] },
    },
  });
  assert.equal(service.routeAllowed("/api/mobile/groceries", admin), false, "nothing answers until the plugin is back");
  assert.deepEqual(await service.reinstallPending(), [{ id: "noyau-groceries", reinstalled: true }]);
  assert.ok(service.routeAllowed("/api/mobile/groceries", admin));
  assert.deepEqual(service.legacyRoute("/api/groceries/sync"), { id: "noyau-groceries", path: "/sync" });

  const stored = await service.storage("noyau-groceries", ".instance");
  const alex = stored["household:alex"];
  assert.deepEqual(alex.state.items, groceries.alex.state.items);
  assert.deepEqual(alex.state.preferences, { r1: "favorite", r2: "dislike" }, "unrated imported recipes become favourites, as the module did");
  assert.equal(alex.state.revision, 8);
  assert.deepEqual(alex.seen, ["op-1", "op-2"]);
  assert.equal(stored["household:kim"], undefined, "a member's list lives with the owner");
  assert.deepEqual(stored["household:sam"].state, groceries.sam.state);
  assert.deepEqual(stored.members, { kim: "alex" });
  assert.deepEqual(stored["jobs:alex"].jobs.map((job) => [job.id, job.status]), [["j1", "queued"], ["j2", "ready"]]);
  assert.deepEqual(stored.priceBook.products, [{ label: "Riz" }]);
  assert.deepEqual(stored.region, { postcodePrefixes: ["75", "92"] });

  // The phone paired before the upgrade keeps working with the same token, as the same account.
  assert.deepEqual(service.devices.authenticate("noyau-groceries", token), { id: "d1", profileId: "alex", label: "iPhone" });
  assert.deepEqual(service.devices.list("noyau-groceries", "kim").map((device) => device.id), ["d2"]);
  assert.equal(service.devices.list("noyau-groceries", "alex").length, 1, "an expired token is not carried over");

  for (const name of ["groceries.json", "recipe-import-jobs.json", "groceries-prices.json", "groceries-region.json"]) {
    await assert.rejects(fs.access(path.join(dataDir, name)));
    await fs.access(path.join(dataDir, `${name}.imported`));
  }
  assert.equal(await service.importLegacyData("noyau-groceries"), false, "imported only once");
});

// --- Budget (noyau-budget) ---

async function budgetCatalogue(t) {
  const pkg = await tempDir(t, "noyau-migration-budget-");
  await fs.cp(example, pkg, { recursive: true });
  const manifest = JSON.parse(await fs.readFile(path.join(pkg, "noyau-plugin.json"), "utf8"));
  await fs.writeFile(path.join(pkg, "noyau-plugin.json"), JSON.stringify({ ...manifest, id: "noyau-budget", name: "Budget", version: "2.0.0", permissions: ["storage:shared", "storage:large", "secrets:account"], homepage: "https://github.com/getnoyau/noyau-budget" }));
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  const index = Buffer.from(JSON.stringify({ plugins: { "noyau-budget": { versions: [{ version: "2.0.0", source: { git: "https://github.com/getnoyau/noyau-budget", commit: "c".repeat(40) } }] } } }));
  return {
    publicKey,
    fetchIndex: async () => ({ index, signature: crypto.sign(null, index, privateKey).toString("base64") }),
    stage: (_source, stagingDir, options) => stagePackage({ kind: "folder", path: pkg }, stagingDir, options),
  };
}

// Every file under the data folder except the originals kept beside (« .imported »), searched for a text.
async function filesHolding(dir, text) {
  const found = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || entry.name.endsWith(".imported")) continue;
    const file = path.join(entry.parentPath, entry.name);
    if ((await fs.readFile(file)).includes(text)) found.push(path.relative(dir, file));
  }
  return found;
}

const pem = (label) => `${PEM_BEGIN}\n${Buffer.from(`${label}-${"k".repeat(64)}`).toString("base64")}\n${PEM_END}\n`;

test("Budget: every account's budget, bank links and advice move to the plugin; the Enable Banking key only sealed", async (t) => {
  const registry = await budgetCatalogue(t);
  const alexKey = pem("alex"), kimKey = pem("kim");
  const alexFinance = { settings: { income: 2400 }, "tx-1": { id: "tx-1", amount: -42, label: "Courses" } };
  const kimFinance = { settings: { income: 1800 } };
  const alexBanking = { config: { appId: "app-alex", privateKey: alexKey, redirectUrl: "https://noyau.example/api/finance/banking/callback", updatedAt: "2026-11-01T08:00:00.000Z" }, "conn-1": { bankName: "Banque A", accounts: [] }, "auto-sync": { date: "2026-12-01" } };
  const { service, dataDir } = await setup(t, {
    registry,
    legacy: { budget: true },
    files: {
      "finance.json": alexFinance,
      "enable-banking.json": alexBanking,
      "provider-state.json": { "finance-insights": { month: "2026-12", headline: "Alex" }, "finance-insights:kim": { month: "2026-12", headline: "Kim" }, other: { kept: true } },
      "finance-categories.json": { groceries: ["primeur"] },
      "finance-banks.json": [{ id: "mybank", name: "My Bank", pattern: "my\\s*bank" }],
    },
  });
  const kimDir = path.join(dataDir, "profiles", "kim");
  await fs.mkdir(kimDir, { recursive: true });
  await fs.writeFile(path.join(kimDir, "finance.json"), JSON.stringify(kimFinance));
  await fs.writeFile(path.join(kimDir, "enable-banking.json"), JSON.stringify({ config: { appId: "app-kim", privateKey: kimKey, redirectUrl: "https://noyau.example/api/plugins/noyau-budget/routes/banking/callback" } }));

  assert.deepEqual(await service.reinstallPending(), [{ id: "noyau-budget", reinstalled: true }]);
  assert.deepEqual(service.legacyRoute("/api/finance/banking/status"), { id: "noyau-budget", path: "/banking/status" });

  const alex = await service.storage("noyau-budget", "alex");
  assert.deepEqual(alex.finance, alexFinance);
  assert.deepEqual(alex.banking["conn-1"], alexBanking["conn-1"]);
  assert.deepEqual(alex.banking["auto-sync"], alexBanking["auto-sync"]);
  assert.deepEqual(alex.banking.config, { appId: "app-alex", redirectUrl: alexBanking.config.redirectUrl, updatedAt: alexBanking.config.updatedAt });
  assert.equal(alex.insights.headline, "Alex");
  const kim = await service.storage("noyau-budget", "kim");
  assert.deepEqual(kim.finance, kimFinance);
  assert.equal(kim.banking.config.appId, "app-kim");
  assert.equal(kim.insights.headline, "Kim");
  const shared = await service.storage("noyau-budget", ".instance");
  assert.deepEqual(shared.categories, { groceries: ["primeur"] });
  assert.equal(shared.banks[0].id, "mybank");

  assert.equal(await service.accountSecret("noyau-budget", "alex", "get", { name: "enable-banking.key" }), alexKey);
  assert.equal(await service.accountSecret("noyau-budget", "kim", "get", { name: "enable-banking.key" }), kimKey);
  for (const key of [alexKey, kimKey]) assert.deepEqual(await filesHolding(dataDir, key.split("\n")[1]), [], "the key is nowhere in clear");

  for (const file of ["finance.json", "enable-banking.json", "finance-categories.json", "finance-banks.json", "profiles/kim/finance.json", "profiles/kim/enable-banking.json"]) {
    await assert.rejects(fs.access(path.join(dataDir, file)));
    await fs.access(path.join(dataDir, `${file}.imported`));
  }
  await fs.access(path.join(dataDir, "provider-state.json"));
  assert.equal(await service.importLegacyData("noyau-budget"), false, "imported only once");
});

test("Budget: the former NOYAU_ENABLE_BANKING_* configuration becomes the primary account's, key sealed", async (t) => {
  const registry = await budgetCatalogue(t);
  const envKey = pem("env");
  const names = ["NOYAU_ENABLE_BANKING_APP_ID", "NOYAU_ENABLE_BANKING_PRIVATE_KEY", "NOYAU_ENABLE_BANKING_REDIRECT_URL"];
  const before = names.map((name) => process.env[name]);
  onTeardown(t, () => names.forEach((name, index) => { if (before[index] === undefined) delete process.env[name]; else process.env[name] = before[index]; }));
  Object.assign(process.env, { NOYAU_ENABLE_BANKING_APP_ID: "app-env", NOYAU_ENABLE_BANKING_PRIVATE_KEY: envKey, NOYAU_ENABLE_BANKING_REDIRECT_URL: "https://noyau.example/api/finance/banking/callback" });
  const { service, dataDir } = await setup(t, { registry, legacy: { budget: true }, files: { "finance.json": { settings: {} } } });
  await service.reinstallPending();

  const alex = await service.storage("noyau-budget", "alex");
  assert.equal(alex.banking.config.appId, "app-env");
  assert.equal(alex.banking.config.redirectUrl, "https://noyau.example/api/finance/banking/callback");
  assert.equal(alex.banking.config.privateKey, undefined);
  assert.equal(await service.accountSecret("noyau-budget", "alex", "get", { name: "enable-banking.key" }), envKey);
  assert.deepEqual(await filesHolding(dataDir, envKey.split("\n")[1]), []);
});
