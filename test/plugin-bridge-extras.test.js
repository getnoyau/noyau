// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import test from "node:test";
import express from "express";
import { pluginFrameRoute } from "../apps/server/plugins/routes.js";
import { FRAME_DOCUMENT_CSP, PluginService } from "../apps/server/plugins/service.js";
import { frameImageSources, permissionInfo, validateManifest, withFrameImages } from "../packages/shared/plugin-manifest.js";
import { connectBridge, reminderPermission, SHARE_MEMBERS_MAX, shareMembers } from "../apps/web/src/plugins/bridge.js";
import { CACHE_PREFIX, createPluginCache, memoryBackend } from "../apps/web/src/plugins/cache.js";

const repoPlugins = path.resolve(import.meta.dirname, "..", "plugins");
const example = path.resolve(import.meta.dirname, "..", "examples", "plugins", "hello");
const temps = [];
const tempDir = async (prefix) => { const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix)); temps.push(dir); return dir; };
test.after(() => Promise.all(temps.map((dir) => fs.rm(dir, { recursive: true, force: true }))));

const memoryStorage = () => { const map = new Map(); return { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)), map }; };

test("remote images: exact network hosts only, none with network:* or for a wildcard host", () => {
  assert.deepEqual(frameImageSources(["network:images.example.org", "network:*.cdn.example", "notifications", "network:images.example.org"]), ["https://images.example.org"]);
  assert.deepEqual(frameImageSources(["network:images.example.org", "network:*"]), []);
  assert.deepEqual(frameImageSources(["network:bad host;script-src *", "network:localhost"]), []);
  assert.equal(withFrameImages(FRAME_DOCUMENT_CSP, ["network:*"]), FRAME_DOCUMENT_CSP);
  const policy = withFrameImages(FRAME_DOCUMENT_CSP, ["network:images.example.org", "network:static.example.net"]);
  assert.match(policy, /img-src data: blob: https:\/\/images\.example\.org https:\/\/static\.example\.net;/);
  assert.match(policy, /connect-src 'none'/);
  assert.equal(policy.match(/img-src/g).length, 1);
});

async function frameService(granted) {
  const dataDir = await tempDir("noyau-plugin-extras-");
  const src = await tempDir("noyau-plugin-extras-src-");
  await fs.cp(example, src, { recursive: true });
  const svc = new PluginService({ pluginsDir: repoPlugins, dataDir, version: "0.229.1", legacyModules: () => ({}), adminIds: () => ["alex"] });
  await svc.load();
  const preview = await svc.stage({ kind: "folder", path: src });
  await svc.confirm(preview.token, { accepted: [] });
  await svc.store.set("hello", { ...svc.state("hello"), granted });
  return svc;
}

test("frame page and signed frame link carry the granted image hosts in img-src", async () => {
  const svc = await frameService(["network:images.example.org"]);
  try {
    const doc = await svc.frameDocument("hello", "card", { admin: false });
    assert.ok(doc.html.includes(`content="${withFrameImages(FRAME_DOCUMENT_CSP, ["network:images.example.org"])}"`));
    assert.ok(doc.html.includes("https://images.example.org"));
    const { token } = svc.frameToken("hello", "card", { profileId: "lea", admin: false });
    const target = svc.frameTarget(token, "index.html");
    assert.equal(target.pluginId, "hello");
    assert.deepEqual(target.permissions, ["network:images.example.org"]);
    assert.equal(svc.frameFile(token, "index.html"), target.file);
    await svc.store.set("hello", { ...svc.state("hello"), granted: ["network:*"] });
    assert.ok(!(await svc.frameDocument("hello", "card", { admin: false })).html.includes("https://"));
  } finally { svc.stopAll(); }
});

test("a plugin installed under a hidden folder (.data) opens its page through the signed link, its own hidden files stay refused", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-plugin-link-"));
  const base = path.join(root, ".data", "plugins", "installed", "hello", "1.0.0", "ui");
  await fs.mkdir(path.join(base, "img"), { recursive: true });
  for (const [name, text] of [["index.html", "<p>Hello</p>"], ["img/a b.svg", "<svg/>"], [".secret", "no"]]) await fs.writeFile(path.join(base, name), text);
  const app = express();
  app.get("/plugin-frame/:token/*file", pluginFrameRoute({ service: { frameTarget: (_token, name) => ({ file: path.join(base, name), base, permissions: [] }) } }));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const open = (name) => fetch(`http://127.0.0.1:${server.address().port}/plugin-frame/t/${name}`);
  try {
    const page = await open("index.html");
    assert.deepEqual([page.status, await page.text()], [200, "<p>Hello</p>"]);
    assert.match(page.headers.get("content-security-policy"), /^sandbox allow-scripts/);
    assert.equal((await open("img/a%20b.svg")).status, 200);
    assert.equal((await open(".secret")).status, 404);
    assert.equal((await open("missing.js")).status, 404);
  } finally {
    server.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("reminders: a refusal is reported and never asked again; the first ask only when allowed", async () => {
  const calls = [];
  const device = (state, answer = "granted") => ({ check: async () => { calls.push("check"); return { display: state }; }, request: async () => { calls.push("request"); return { display: answer }; } });
  assert.equal(await reminderPermission(device("denied")), "denied");
  assert.deepEqual(calls, ["check"]);
  calls.length = 0;
  assert.equal(await reminderPermission(device("granted")), "granted");
  assert.deepEqual(calls, ["check"]);
  calls.length = 0;
  assert.equal(await reminderPermission({ ...device("prompt"), ask: false }), "prompt");
  assert.deepEqual(calls, ["check"]);
  assert.equal(await reminderPermission(device("prompt-with-rationale", "denied")), "denied");
  assert.equal(await reminderPermission(device("prompt", "prompt")), "prompt");
});

test("share members: names and avatar links of the accounts chosen, never an id or an e-mail", () => {
  const profiles = [
    { id: "owner", name: "Owner" },
    { id: "a1", name: "Camille", email: "c@example.org", avatarUrl: "/api/profiles/a1/avatar?v=2" },
    { id: "a2", name: "Sacha", avatarUrl: "https://elsewhere.example/a.png" },
    { id: "a3", name: "Off", disabled: true },
  ];
  const users = shareMembers({ mode: "users", users: [{ id: "a1", access: "write" }, { id: "a3" }, { id: "owner" }] }, profiles, "owner");
  assert.deepEqual(users, [{ name: "Camille", avatarUrl: "/api/profiles/a1/avatar?v=2" }]);
  assert.deepEqual(shareMembers({ mode: "everyone", excluded: ["a1"] }, profiles, "owner"), [{ name: "Sacha", avatarUrl: null }]);
  assert.deepEqual(shareMembers({ mode: "private" }, profiles, "owner"), []);
  assert.deepEqual(shareMembers(null, profiles, "owner"), []);
  for (const member of shareMembers({ mode: "everyone" }, profiles, "owner")) assert.deepEqual(Object.keys(member).sort(), ["avatarUrl", "name"]);
  const many = Array.from({ length: 80 }, (_, index) => ({ id: `p${index}`, name: `P${index}` }));
  assert.equal(shareMembers({ mode: "everyone" }, many, null).length, SHARE_MEMBERS_MAX);
});

test("storage:device is a known low-risk permission", () => {
  assert.equal(permissionInfo("storage:device").risk, "low");
  const manifest = { manifestVersion: 1, id: "cachy", name: "Cachy", version: "1.0.0", description: "x", author: { name: "A" }, license: "MIT", noyau: ">=0.229.0", permissions: ["storage:device"] };
  assert.deepEqual(validateManifest(manifest).errors, []);
});

test("device cache: per plugin and per account, JSON values, 5 MB per plugin", async () => {
  const backend = memoryBackend();
  const cache = createPluginCache({ backend, storage: memoryStorage(), max: 1000 });
  assert.deepEqual(await cache.call("courses", "lea", { op: "get", key: "list" }), { value: null, found: false });
  await cache.call("courses", "lea", { op: "set", key: "list", value: { items: ["pain"] } });
  assert.deepEqual(await cache.call("courses", "lea", { op: "get", key: "list" }), { value: { items: ["pain"] }, found: true });
  // Another account and another plugin see nothing of it.
  assert.equal((await cache.call("courses", "sam", { op: "get", key: "list" })).found, false);
  assert.equal((await cache.call("agenda", "lea", { op: "get", key: "list" })).found, false);
  assert.deepEqual([...backend.dbs.keys()].sort(), [`${CACHE_PREFIX}agenda`, `${CACHE_PREFIX}courses`]);
  await cache.call("courses", "sam", { op: "set", key: "b", value: 1 });
  assert.deepEqual((await cache.call("courses", "lea", { op: "keys" })).keys, ["list"]);
  // Replacing an entry counts its new size only; the limit covers the whole plugin.
  await cache.call("courses", "lea", { op: "set", key: "list", value: "x".repeat(600) });
  await assert.rejects(cache.call("courses", "sam", { op: "set", key: "big", value: "y".repeat(500) }), { status: 413 });
  await cache.call("courses", "lea", { op: "set", key: "list", value: "x".repeat(700) });
  assert.ok((await cache.call("courses", "lea", { op: "usage" })).bytes <= 1000);
  await assert.rejects(cache.call("courses", "lea", { op: "set", key: "../x", value: 1 }), /Invalid cache key/);
  await assert.rejects(cache.call("courses", "lea", { op: "set", key: "n", value: 10n }), /JSON expected/);
  await assert.rejects(cache.call("courses", "lea", { op: "drop" }), /Unknown cache operation/);
  await assert.rejects(cache.call("courses", null, { op: "get", key: "list" }), /without an account/);
  assert.deepEqual(await cache.call("courses", "lea", { op: "clear" }), { deleted: 1 });
  assert.equal((await cache.call("courses", "sam", { op: "get", key: "b" })).value, 1);
  assert.deepEqual(await cache.call("courses", "sam", { op: "delete", key: "b" }), { deleted: true });
  assert.equal((await cache.call("courses", "sam", { op: "keys" })).keys.length, 0);
});

test("device cache: concurrent writes cannot pass the limit together", async () => {
  const cache = createPluginCache({ backend: memoryBackend(), storage: memoryStorage(), max: 1000 });
  const results = await Promise.allSettled(["a", "b", "c"].map((key) => cache.call("courses", "lea", { op: "set", key, value: "z".repeat(400) })));
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 2);
});

test("device cache: dropped for plugins gone, and all of them at sign-out", async () => {
  const backend = memoryBackend();
  const storage = memoryStorage();
  const cache = createPluginCache({ backend, storage });
  for (const id of ["courses", "agenda", "budget"]) await cache.call(id, "lea", { op: "set", key: "k", value: id });
  assert.deepEqual((await cache.purge(new Set(["courses", "agenda"]))), ["budget"]);
  assert.deepEqual([...backend.dbs.keys()].sort(), [`${CACHE_PREFIX}agenda`, `${CACHE_PREFIX}courses`]);
  // A cache known only to IndexedDB (registry lost) goes too.
  storage.map.clear();
  assert.deepEqual((await cache.purge(null)).sort(), ["agenda", "courses"]);
  assert.equal(backend.dbs.size, 0);
  assert.equal(JSON.parse(storage.getItem("noyau:plugin-caches")).length, 0);
});

test("connect: a page only learns where the key stands, and Noyau's window opens for its own project", async () => {
  const plugin = { id: "social", connections: [{ id: "zernio", title: "Zernio", create: "zernio" }, { id: "later", title: "Later", create: "later" }] };
  let setups = [{ service: "zernio", status: "working", agentId: "a1", id: "acs-1", origins: [{ kind: "plugin", plugin: "social" }] }];
  const api = async (path) => {
    if (path === "/api/projects") return { projects: [{ id: "p1", name: "Atlas" }] };
    if (path === "/api/projects/p1/access-setups") return { services: [{ id: "zernio" }], setups };
    throw Object.assign(new Error("Project not found."), { status: 404 });
  };
  const opened = [];
  const ask = (message) => connectBridge(plugin, { project: "p1", service: "zernio", ...message }, api, async (target) => { opened.push(target); return setups[0]; });
  assert.deepEqual(await ask({ op: "status" }), { available: true, setup: { status: "working", error: null }, stored: false });
  assert.deepEqual(await ask({ op: "start" }), { available: true, setup: { status: "working", error: null }, stored: false });
  assert.deepEqual(opened.map(({ project, service, title }) => [project.name, service, title]), [["Atlas", "zernio", "Zernio"]]);
  setups = [{ ...setups[0], origins: [{ kind: "playbook", run: "r1" }] }];
  assert.equal((await ask({ op: "status" })).setup, null, "a playbook's key is not the plugin's business");
  for (const message of [{ op: "status", project: "p2" }, { op: "start", project: "p2" }, { op: "status", service: "later" }, { op: "status", service: "x" }]) assert.deepEqual(await ask(message), { available: false, setup: null });
  assert.equal(opened.length, 1);
  await assert.rejects(ask({ op: "delete" }));
  await assert.rejects(ask({ op: "status", project: "../p1" }));
});
