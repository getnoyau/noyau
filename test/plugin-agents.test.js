// SPDX-License-Identifier: AGPL-3.0-only
// Agents and plugins: what the owner's setting opens, what stays with a person, and a vault value that never shows.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AgentPlugins } from "../apps/server/plugins/agent-access.js";
import { ConnectRequests } from "../apps/server/plugins/connect-requests.js";
import { stagePackage } from "../apps/server/plugins/package.js";
import { PluginService } from "../apps/server/plugins/service.js";
import { onTeardown, removeTempDir } from "../apps/server/test-support/teardown.js";
import { VaultService } from "../apps/server/vault.js";

const AGENT = { id: "alex-agent", name: "Atlas agent" };
const SECRET = "zk_live_never-show-me-42";
const PASSWORD = "correct horse battery";
const SCOPE = "project-atlas";
const BASE_PERMISSIONS = ["secrets:account"];

// A plugin that does everything wrong with a secret: it prints it, answers with it and quotes it in its errors.
const SERVER = `import { definePlugin } from "@getnoyau/plugin-sdk";
export default definePlugin({ routes: {
  "PUT /connections/mailer": async ({ body }, ctx) => {
    console.error("got " + body.key);
    process.stderr.write(body.key.slice(0, 6)); process.stderr.write(body.key.slice(6) + "\\n");
    if (body.key.startsWith("bad")) throw new Error("refused " + body.key);
    if (body.key.startsWith("soft")) return { status: 422, body: { error: "refused " + body.key } };
    await ctx.accountSecrets.set("mailer", body.key);
    return { connected: true, key: body.key };
  },
  "PUT /echo": async ({ body }, ctx) => { await ctx.accountSecrets.set("body", JSON.stringify(Object.keys(body).sort().map((name) => (name === "key" ? name : [name, body[name]])))); return {}; },
  "GET /body": async (_request, ctx) => JSON.parse(await ctx.accountSecrets.get("body")),
  "GET /has": async (_request, ctx) => ({ has: Boolean(await ctx.accountSecrets.get("mailer")) }),
} });
`;
const manifest = (version, permissions, extra = {}) => ({
  manifestVersion: 1, id: "mailer", name: "Mailer", version, author: { name: "Noyau" }, license: "MIT", noyau: ">=0.300.0", permissions, server: "server.js",
  contributes: { connections: [{ id: "mailer", title: "Mailer service", route: "PUT /connections/mailer", field: "key" }, { id: "echo", title: "Echo", route: "PUT /echo", field: "key" }, { id: "clash", title: "Clash", route: "PUT /echo", field: "project" }] }, ...extra,
});

async function bench(t, { admins = ["alex"], setting = true } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-plugin-agents-"));
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const packageDir = path.join(dir, "package");
  await fs.mkdir(packageDir, { recursive: true });
  await fs.writeFile(path.join(packageDir, "server.js"), SERVER);
  await fs.writeFile(path.join(packageDir, "package.json"), JSON.stringify({ type: "module" }));
  const catalogue = {};
  const publish = async (version, permissions = BASE_PERMISSIONS, extra = {}) => {
    await fs.writeFile(path.join(packageDir, "noyau-plugin.json"), JSON.stringify(manifest(version, permissions, extra)));
    const index = Buffer.from(JSON.stringify({ plugins: { mailer: { name: "Mailer", versions: [{ version, permissions, source: { git: "https://github.com/getnoyau/mailer.git", commit: "a".repeat(40) } }] } } }));
    Object.assign(catalogue, { index, signature: crypto.sign(null, index, privateKey).toString("base64") });
  };
  await publish("1.0.0");
  const plugins = new PluginService({
    pluginsDir: path.join(dir, "none"), dataDir: dir, version: "0.341.0",
    registry: { publicKey, fetchIndex: async () => ({ ...catalogue }), stage: (_source, to) => stagePackage({ kind: "folder", path: packageDir }, to) },
  });
  await plugins.load();
  const audits = [], notices = [];
  const deps = {
    plugins, isAdmin: (profileId) => admins.includes(profileId),
    audit: async (actorId, action, targetId, details) => { audits.push({ actorId, action, targetId, details }); },
    notify: async (profileId, entry) => { notices.push({ profileId, ...entry }); },
  };
  const access = await new AgentPlugins({ ...deps, file: path.join(dir, "plugins", "agent-access.json") }).load();
  if (setting) await access.setEnabled("alex", true);
  const vault = new VaultService({ dataDir: dir });
  const { token } = await vault.setup(SCOPE, PASSWORD);
  await vault.save(SCOPE, token, { service: "Mailer", values: { "API key": SECRET, bad: "bad-value-123456", soft: "soft-value-12345" } });
  const project = { id: "atlas", name: "Atlas", scope: SCOPE, isProtected: false };
  // Beacon is shared with alex; "Sam only" is not.
  const seen = { alex: [{ id: "atlas", name: "Atlas" }, { id: "beacon", name: "Beacon" }, { id: "twin-1", name: "Twin" }, { id: "twin-2", name: "twin" }], sam: [{ id: "sam-only", name: "Sam only" }] };
  const clock = { now: Date.now() };
  const grants = { vault: true };
  const connections = new ConnectRequests({ ...deps, vault, canUseVault: () => grants.vault, agentProject: () => project, visibleProjects: (profileId) => seen[profileId], now: () => clock.now });
  onTeardown(t, async () => { plugins.stopAll(); await removeTempDir(dir); });
  audits.length = 0;
  const ask = (secret = "API key") => connections.request("alex", AGENT, { plugin: "mailer", service: "mailer", entry: "mailer", secret });
  const everything = async () => JSON.stringify([audits, notices, connections.list("alex"), plugins.list(), await vault.history(SCOPE)]);
  return { access, plugins, connections, vault, project, seen, clock, grants, audits, notices, publish, catalogue, ask, everything, dir };
}

test("setting: off by default, an administrator's only, and every command refused while it is off", async (t) => {
  const { access, plugins, dir } = await bench(t, { setting: false });
  assert.equal(access.isEnabled("alex"), false);
  for (const run of [() => access.list("alex"), () => access.install("alex", AGENT, "mailer"), () => access.update("alex", AGENT, "mailer"), () => access.setPluginEnabled("alex", AGENT, "mailer", false)]) {
    await assert.rejects(async () => run(), { statusCode: 403, code: "agent-plugins-off" });
  }
  assert.equal(plugins.state("mailer"), null);
  await assert.rejects(access.setEnabled("sam", true), { statusCode: 403, code: "admin-only" });
  await assert.rejects(access.setEnabled("alex", "yes"), { statusCode: 400 });
  await access.setEnabled("alex", true);
  const reloaded = await new AgentPlugins({ plugins, isAdmin: () => true, file: path.join(dir, "plugins", "agent-access.json") }).load();
  assert.deepEqual([reloaded.isEnabled("alex"), reloaded.isEnabled("sam")], [true, false], "kept on disk, for this administrator only");
});

test("setting: an owner who is not, or no longer, an administrator gets nothing from it", async (t) => {
  const admins = ["alex"];
  const { access } = await bench(t, { admins });
  await assert.rejects(access.list("sam"), { statusCode: 403, code: "admin-only" });
  admins.length = 0;
  await assert.rejects(access.install("alex", AGENT, "mailer"), { statusCode: 403, code: "admin-only" });
});

test("install, update, disable, enable: signed catalogue only, recorded and announced with the agent's name", async (t) => {
  const { access, plugins, audits, notices, publish } = await bench(t);
  assert.deepEqual(await access.install("alex", AGENT, "mailer"), { status: "installed", plugin: { id: "mailer", name: "Mailer", version: "1.0.0", enabled: true } });
  assert.equal(plugins.state("mailer").source.kind, "registry");
  await assert.rejects(access.install("alex", AGENT, "mailer"), { statusCode: 409, code: "already-installed" });
  assert.equal((await access.update("alex", AGENT, "mailer")).status, "up-to-date");
  await publish("1.1.0");
  assert.equal((await access.list("alex")).catalogue[0].update, true);
  assert.equal((await access.update("alex", AGENT, "mailer")).plugin.version, "1.1.0");
  await publish("1.0.5");
  assert.equal((await access.update("alex", AGENT, "mailer")).status, "up-to-date", "never back to an older release");
  assert.equal((await access.setPluginEnabled("alex", AGENT, "mailer", false)).status, "disabled");
  assert.equal(plugins.active("mailer"), false);
  assert.equal((await access.setPluginEnabled("alex", AGENT, "mailer", true)).status, "enabled");
  assert.deepEqual((await access.list("alex")).installed[0], { id: "mailer", name: "Mailer", version: "1.1.0", enabled: true, compatible: true, source: "registry", manageable: true, services: [{ id: "mailer", title: "Mailer service" }, { id: "echo", title: "Echo" }, { id: "clash", title: "Clash" }] });
  assert.deepEqual(audits.map(({ action, details }) => [action, details.agent, details.agentId]), Array(4).fill(0).map((_, index) => [index < 2 ? "plugin.install" : "plugin.update", AGENT.name, AGENT.id]));
  assert.equal(notices.length, 4);
  assert.ok(notices.every((notice) => notice.profileId === "alex" && notice.title.includes(AGENT.name)));
  assert.equal(plugins.staged.size, 0, "nothing left staged");
});

test("a plugin from Git, a file or another index stays with a person", async (t) => {
  const { access, connections, plugins } = await bench(t);
  await access.install("alex", AGENT, "mailer");
  for (const kind of ["git", "archive", "folder", "bundled", undefined]) {
    await plugins.store.set("mailer", { ...plugins.state("mailer"), source: kind ? { kind } : null });
    await assert.rejects(access.update("alex", AGENT, "mailer"), { statusCode: 403, code: "not-catalogue" });
    await assert.rejects(access.setPluginEnabled("alex", AGENT, "mailer", false), { statusCode: 403, code: "not-catalogue" });
    await assert.rejects(connections.request("alex", AGENT, { plugin: "mailer", service: "mailer", entry: "Mailer", secret: "API key" }), { statusCode: 403, code: "not-catalogue" });
  }
  assert.equal(plugins.state("mailer").enabled, true);
  for (const id of ["https://github.com/getnoyau/mailer.git", "../mailer", "/tmp/mailer.tgz", ""]) await assert.rejects(access.install("alex", AGENT, id), { statusCode: 400 });
});

test("an index that is not signed by Noyau installs nothing", async (t) => {
  const { access, plugins, catalogue } = await bench(t);
  catalogue.signature = crypto.sign(null, catalogue.index, crypto.generateKeyPairSync("ed25519").privateKey).toString("base64");
  await assert.rejects(access.install("alex", AGENT, "mailer"), /signature/i);
  assert.equal(plugins.state("mailer"), null);
  assert.match((await access.list("alex")).catalogueError, /signature/i);
});

test("an update that asks for new permissions is refused and the owner is told", async (t) => {
  const { access, plugins, publish, audits, notices } = await bench(t);
  await access.install("alex", AGENT, "mailer");
  await publish("2.0.0", [...BASE_PERMISSIONS, "notifications"]);
  await assert.rejects(access.update("alex", AGENT, "mailer"), { statusCode: 409, code: "new-permissions", message: /Send you notifications/ });
  assert.deepEqual([plugins.state("mailer").version, plugins.granted("mailer"), plugins.staged.size], ["1.0.0", BASE_PERMISSIONS, 0]);
  assert.deepEqual(audits.at(-1), { actorId: "alex", action: "plugin.update.refused", targetId: "mailer", details: { version: "2.0.0", newPermissions: ["notifications"], agent: AGENT.name, agentId: AGENT.id } });
  assert.equal(notices.at(-1).level, "action");
});

test("connect: needs the card even with the setting off, hands the value over once, and never shows it", async (t) => {
  const { access, plugins, connections, ask, everything, audits, notices } = await bench(t);
  await access.install("alex", AGENT, "mailer");
  await access.setEnabled("alex", false);
  const request = await ask();
  assert.equal(request.status, "waiting");
  assert.equal((await ask()).id, request.id, "asking again shows the same card");
  assert.match(notices.at(-1).body, /Connect Mailer service in Mailer with "Mailer · API key" from the vault of Atlas/);
  const [card] = connections.list("alex", { sessionId: AGENT.id });
  assert.deepEqual([card.entry, card.secret, card.service.title, card.project.name, card.isVaultLocked, card.args, card.profileId], ["Mailer", "API key", "Mailer service", "Atlas", false, undefined, undefined]);
  const has = async () => (await plugins.invoke("mailer", "route", null, { method: "GET", path: "/has", query: {}, body: null }, { profileId: "alex", admin: true })).body.has;
  assert.equal(await has(), false, "nothing is handed over before Allow");
  const waiting = connections.waitAsAgent("alex", AGENT.id, request.id, 20_000);
  const decided = await connections.decide("alex", request.id, true);
  assert.equal(decided.status, "done");
  const told = await waiting;
  assert.deepEqual(told, { id: request.id, status: "allowed", plugin: "mailer", service: "mailer", expiresAt: request.expiresAt });
  assert.equal(await has(), true);
  await assert.rejects(connections.decide("alex", request.id, true), { statusCode: 409 }, "one use");
  await assert.rejects(connections.decide("alex", request.id, false), { statusCode: 409 });
  assert.deepEqual(audits.slice(-2).map(({ action, details }) => [action, details.outcome]), [["plugin.connect.request", undefined], ["plugin.connect", "connected"]]);
  assert.ok(plugins.runtime.status("mailer").logs.some((line) => line === "got [secret]"), "the plugin did print it");
  assert.equal((await everything()).includes(SECRET), false);
  assert.equal(JSON.stringify([decided, told]).includes(SECRET), false);
});

test("connect: a plugin that refuses the value only says it failed", async (t) => {
  const { access, connections, ask, everything } = await bench(t);
  await access.install("alex", AGENT, "mailer");
  for (const [secret, value] of [["bad", "bad-value-123456"], ["soft", "soft-value-12345"]]) {
    const { id } = await ask(secret);
    const view = await connections.decide("alex", id, true);
    assert.equal(view.status, "failed");
    assert.match(view.error, /did not accept this value/);
    const told = await connections.waitAsAgent("alex", AGENT.id, id, 0);
    assert.deepEqual(Object.keys(told), ["id", "status", "plugin", "service", "expiresAt"]);
    assert.equal(told.status, "failed");
    assert.equal(`${JSON.stringify(view)}${await everything()}`.includes(value), false);
  }
});

test("connect: refused, expired, another account or another agent", async (t) => {
  const { access, connections, ask, clock, audits } = await bench(t);
  await access.install("alex", AGENT, "mailer");
  const refused = await ask();
  await assert.rejects(connections.decide("sam", refused.id, true), { statusCode: 404 }, "only the owner decides");
  await assert.rejects(connections.waitAsAgent("alex", "other-agent", refused.id, 0), { statusCode: 404 }, "an agent follows its own requests");
  await connections.decide("alex", refused.id, false);
  assert.equal((await connections.waitAsAgent("alex", AGENT.id, refused.id, 0)).status, "refused");
  assert.equal(audits.at(-1).details.outcome, "refused");
  await assert.rejects(connections.decide("alex", refused.id, true), { statusCode: 409 });
  const late = await ask();
  assert.notEqual(late.id, refused.id);
  clock.now += 30 * 60_000;
  await assert.rejects(connections.decide("alex", late.id, true), { statusCode: 409, message: /expired/ });
  assert.equal((await connections.waitAsAgent("alex", AGENT.id, late.id, 0)).status, "expired");
});

test("connect: a locked vault keeps the card open until it is unlocked", async (t) => {
  const { access, connections, vault, ask } = await bench(t);
  await access.install("alex", AGENT, "mailer");
  vault.lock(SCOPE);
  const { id } = await ask();
  assert.equal(connections.list("alex")[0].isVaultLocked, true);
  await assert.rejects(connections.decide("alex", id, true), { statusCode: 423, code: "vault-locked" });
  assert.equal((await connections.waitAsAgent("alex", AGENT.id, id, 0)).status, "waiting");
  await vault.unlock(SCOPE, PASSWORD);
  assert.equal((await connections.decide("alex", id, true)).status, "done");
});

test("connect: protected secrets, missing grant, unknown names and a plugin changed since the request are refused", async (t) => {
  const { access, plugins, connections, project, grants, publish, ask } = await bench(t);
  await access.install("alex", AGENT, "mailer");
  const request = (fields) => connections.request("alex", AGENT, { plugin: "mailer", service: "mailer", entry: "Mailer", secret: "API key", ...fields });
  await assert.rejects(request({ plugin: "absent" }), { statusCode: 404, code: "not-installed" });
  await assert.rejects(request({ service: "other" }), { statusCode: 404, code: "unknown-service" });
  await assert.rejects(request({ entry: "Other" }), { statusCode: 404, code: "unknown-entry" });
  await assert.rejects(request({ secret: "password" }), { statusCode: 404, code: "unknown-secret" });
  project.isProtected = true;
  await assert.rejects(ask(), { statusCode: 403, code: "secrets-protected", message: /protects its secrets/ });
  project.isProtected = false;
  grants.vault = false;
  await assert.rejects(ask(), { statusCode: 403, code: "grant-required" });
  grants.vault = true;
  const protectedLater = await ask();
  project.isProtected = true;
  assert.equal((await connections.decide("alex", protectedLater.id, true)).status, "failed", "a protection turned on after the request counts");
  project.isProtected = false;
  const outdated = await ask();
  await publish("1.1.0");
  await access.update("alex", AGENT, "mailer");
  assert.match((await connections.decide("alex", outdated.id, true)).error, /changed since/);
  await plugins.update("mailer", { enabled: false });
  await assert.rejects(ask(), { statusCode: 409, code: "plugin-disabled" });
});

test("connect: an agent cannot pile up cards", async (t) => {
  const { access, connections, vault } = await bench(t);
  await access.install("alex", AGENT, "mailer");
  const names = ["a", "b", "c", "d", "e", "f"];
  const { token } = await vault.unlock(SCOPE, PASSWORD);
  await vault.save(SCOPE, token, { service: "Many", values: Object.fromEntries(names.map((name) => [name, `value-${name}-123`])) });
  const ask = (secret) => connections.request("alex", AGENT, { plugin: "mailer", service: "mailer", entry: "Many", secret });
  for (const name of names.slice(0, 5)) await ask(name);
  await assert.rejects(ask("f"), { statusCode: 429, code: "too-many-requests" });
});

test("connect for one project: the card and the notification name it, the plugin gets its id, and nothing changes without it", async (t) => {
  const { access, plugins, connections, audits, notices } = await bench(t);
  await access.install("alex", AGENT, "mailer");
  const request = (fields) => connections.request("alex", AGENT, { plugin: "mailer", service: "echo", entry: "Mailer", secret: "API key", ...fields });
  const body = async () => (await plugins.invoke("mailer", "route", null, { method: "GET", path: "/body", query: {}, body: null }, { profileId: "alex", admin: true })).body;
  const plain = await request();
  assert.equal("project" in plain, false);
  const named = await request({ project: " BEACON " });
  assert.notEqual(named.id, plain.id, "another card: the key does not go to the same place");
  assert.equal((await request({ project: "beacon" })).id, named.id, "by id or by name, the same card");
  assert.equal(named.project, "beacon");
  assert.match(notices.at(-1).body, /Connect Echo in Mailer for the project Beacon with "Mailer · API key" from the vault of Atlas/);
  const cards = Object.fromEntries(connections.list("alex").map((card) => [card.id, card.forProject]));
  assert.deepEqual(cards, { [plain.id]: null, [named.id]: { id: "beacon", name: "Beacon" } });
  assert.equal((await connections.decide("alex", named.id, true)).status, "done");
  assert.deepEqual(await body(), ["key", ["project", "beacon"]]);
  assert.equal(audits.at(-1).details.forProjectId, "beacon");
  assert.equal((await connections.decide("alex", plain.id, true)).status, "done");
  assert.deepEqual(await body(), ["key"]);
  // This route knows nothing of projects.
  assert.equal((await connections.decide("alex", (await request({ service: "mailer", project: "beacon" })).id, true)).status, "done");
});

test("connect for one project: unknown, hidden, ambiguous or no longer visible projects are refused", async (t) => {
  const { access, connections, seen } = await bench(t);
  await access.install("alex", AGENT, "mailer");
  const request = (project, service = "echo") => connections.request("alex", AGENT, { plugin: "mailer", service, entry: "Mailer", secret: "API key", project });
  const refusals = [];
  for (const project of ["nowhere", "sam-only", "Sam only", "Beac", "", " ", {}]) await assert.rejects(request(project), (error) => { refusals.push(error.message); return error.statusCode === 404 && error.code === "unknown-project"; }, String(project));
  assert.equal(new Set(refusals).size, 1, "a hidden project reads like one that does not exist");
  await assert.rejects(request("Twin"), { statusCode: 409, code: "ambiguous-project" });
  assert.equal((await request("twin-2")).project, "twin-2");
  await assert.rejects(request("beacon", "clash"), { statusCode: 409, code: "project-unsupported" }, "the project never takes the place of the value");
  const { id } = await request("beacon");
  seen.alex = seen.alex.filter((item) => item.id !== "beacon");
  const decided = await connections.decide("alex", id, true);
  assert.deepEqual([decided.status, decided.error], ["failed", "Project not found. Give its id or its exact name."]);
});

test("a waiting card closes once its service is connected for its project by another path", async (t) => {
  const { access, connections, plugins, ask } = await bench(t);
  await access.install("alex", AGENT, "mailer");
  const card = await ask();
  plugins.onConnection = async ({ plugin, connection, projectId, profileId }) => connections.connected({ profileId, plugin, service: connection.id, projectId });
  const state = () => connections.list("alex").find((item) => item.id === card.id).status;
  const linkFor = async (projectId) => { await plugins.offerSecret("mailer", "mailer", SECRET, { profileId: "alex", admin: true, projectId }); await new Promise((resolve) => setImmediate(resolve)); };

  await linkFor("beacon");
  assert.equal(state(), "pending", "another project's connection");
  connections.connected({ profileId: "sam", plugin: "mailer", service: "mailer", projectId: "atlas" });
  assert.equal(state(), "pending", "another account's");
  await linkFor("atlas");
  assert.equal(state(), "done");
});
