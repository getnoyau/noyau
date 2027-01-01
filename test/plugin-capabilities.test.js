// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { FRAME_DOCUMENT_CSP, PluginService } from "../apps/server/plugins/service.js";
import { coreBridge, navigationTarget, openTarget, pluginRequestBody, pluginRequestPath, projectTabNavigation } from "../apps/web/src/plugins/bridge.js";

const repoPlugins = path.resolve(import.meta.dirname, "..", "plugins");
const example = path.resolve(import.meta.dirname, "..", "examples", "plugins", "hello");
const temps = [];
const tempDir = async (prefix) => { const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix)); temps.push(dir); return dir; };
test.after(() => Promise.all(temps.map((dir) => fs.rm(dir, { recursive: true, force: true }))));

// A copy of the example plugin with a frame page that pulls a local script, a local stylesheet and a remote script.
async function framePlugin() {
  const dir = await tempDir("noyau-plugin-cap-src-");
  await fs.cp(example, dir, { recursive: true });
  const manifest = JSON.parse(await fs.readFile(path.join(dir, "noyau-plugin.json"), "utf8"));
  manifest.contributes.offline.routes = ["/events"];
  await fs.writeFile(path.join(dir, "noyau-plugin.json"), JSON.stringify(manifest));
  await fs.writeFile(path.join(dir, "ui", "index.html"), `<!doctype html><html><head><link rel="stylesheet" href="look.css"><script src="https://cdn.example/x.js"></script></head>
<body><script src="card.js"></script><script src="../server.js"></script></body></html>`);
  await fs.writeFile(path.join(dir, "ui", "look.css"), "body{color:red}</style><script>alert(1)</script>");
  await fs.writeFile(path.join(dir, "ui", "card.js"), "window.x = '</script><b>';");
  return dir;
}

async function service() {
  const dataDir = await tempDir("noyau-plugin-cap-");
  const svc = new PluginService({ pluginsDir: repoPlugins, dataDir, version: "0.229.1", legacyModules: () => ({}), adminIds: () => ["alex"] });
  await svc.load();
  const preview = await svc.stage({ kind: "folder", path: await framePlugin() });
  await svc.confirm(preview.token, { accepted: [] });
  return { svc, dataDir };
}

const grant = (svc, permissions) => svc.store.set("hello", { ...svc.state("hello"), granted: permissions });

test("frame document: local files inlined, remote and outside refs dropped, strict CSP first", async () => {
  const { svc } = await service();
  try {
    const doc = await svc.frameDocument("hello", "card", { admin: false });
    assert.ok(doc.html.startsWith(`<!doctype html><meta http-equiv="Content-Security-Policy" content="${FRAME_DOCUMENT_CSP}">`));
    assert.match(FRAME_DOCUMENT_CSP, /connect-src 'none'/);
    assert.match(FRAME_DOCUMENT_CSP, /default-src 'none'/);
    assert.ok(!doc.html.includes("cdn.example"));
    assert.ok(!doc.html.includes("server.js") && !doc.html.includes("definePlugin"));
    assert.ok(doc.html.includes("window.x = '<\\/script><b>';"));
    assert.ok(doc.html.includes("<style>body{color:red}<\\/style><script>alert(1)</script></style>"));
    assert.match(doc.hash, /^[0-9a-f]{16}$/);
    assert.equal(doc.version, "1.0.0");
    await assert.rejects(svc.frameDocument("hello", "home", { admin: false }), { statusCode: 404 });
    await svc.update("hello", { enabled: false });
    await assert.rejects(svc.frameDocument("hello", "card", { admin: false }), { statusCode: 404 });
  } finally { svc.stopAll(); }
});

test("instance-wide storage needs storage:shared and is the same for every account", async () => {
  const { svc } = await service();
  try {
    const alex = { pluginId: "hello", profileId: "alex" }, sam = { pluginId: "hello", profileId: "sam" };
    await assert.rejects(svc.hostCall("shared.set", { key: "k", value: 1 }, alex), { code: "permission-denied" });
    await grant(svc, ["storage:shared"]);
    await svc.hostCall("shared.set", { key: "k", value: { a: 1 } }, alex);
    assert.deepEqual(await svc.hostCall("shared.get", { key: "k" }, sam), { a: 1 });
    assert.deepEqual(await svc.hostCall("shared.list", {}, sam), ["k"]);
    assert.equal(await svc.hostCall("storage.get", { key: "k" }, alex), null);
    await svc.hostCall("shared.delete", { key: "k" }, sam);
    assert.equal(await svc.hostCall("shared.get", { key: "k" }, alex), null);
  } finally { svc.stopAll(); }
});

test("frame bridge: core calls need the matching permission and go through api()", async () => {
  const calls = [];
  const api = async (url, options = {}) => { calls.push([url, options.method || "GET", options.body ? JSON.parse(options.body) : null]); return url === "/api/projects" ? { projects: [{ id: "p", name: "P", secret: 1 }] } : { todos: [{ id: "t" }], todo: { id: "t" }, offlineQueued: true }; };
  const reader = { id: "agenda", permissions: ["todos:read"] };
  assert.deepEqual(await coreBridge(reader, { op: "todos.list" }, api), { todos: [{ id: "t" }], folders: [], offline: false });
  await assert.rejects(coreBridge(reader, { op: "todos.create", args: { text: "x" } }, api), /todos:write/);
  await assert.rejects(coreBridge(reader, { op: "projects.list" }, api), /projects:read/);
  await assert.rejects(coreBridge(reader, { op: "notes.list" }, api), /Unknown Noyau call/);
  const writer = { id: "agenda", permissions: ["todos:write", "projects:read"] };
  assert.deepEqual(await coreBridge(writer, { op: "todos.update", args: { id: "a/b", dueDate: "2026-12-03", projectId: "other", evil: 1 } }, api), { todo: { id: "t" }, queued: true });
  assert.deepEqual(calls.at(-1), ["/api/todos/a%2Fb", "PATCH", { dueDate: "2026-12-03" }]);
  assert.deepEqual(await coreBridge(writer, { op: "projects.list" }, api), { projects: [{ id: "p", name: "P", color: null, icon: null, logo: null }] });
});

test("frame bridge: requests stay on the plugin's own routes, navigation on known screens", () => {
  assert.deepEqual(pluginRequestPath("agenda", { path: "/events?from=1" }), { path: "/api/plugins/agenda/routes/events?from=1", method: "GET" });
  assert.equal(pluginRequestPath("agenda", { path: "/x", method: "post" }).method, "POST");
  for (const bad of ["events", "//evil", "/../../todos", "/a/%2e%2e/b", "/a%2fb", "/a\\b"]) assert.throws(() => pluginRequestPath("agenda", { path: bad }), /Invalid path/, bad);
  assert.throws(() => pluginRequestPath("agenda", { path: "/x", method: "TRACE" }), /Invalid method/);
  for (const data of [{}, { body: null }]) assert.deepEqual(pluginRequestBody("POST", data), {});
  assert.deepEqual(pluginRequestBody("GET", { body: { a: 1 } }), {});
  assert.deepEqual([{ a: 1 }, 0, ""].map((body) => pluginRequestBody("PUT", { body }).body), ['{"a":1}', "0", '""']);
  assert.equal(navigationTarget("agenda", { view: "todos" }), "todos");
  assert.equal(navigationTarget("agenda", { view: "plugin:agenda/settings" }), "plugin:agenda/settings");
  assert.throws(() => navigationTarget("agenda", { view: "plugin:other/home" }), /Unknown screen/);
  assert.throws(() => navigationTarget("agenda", { view: "admin" }), /Unknown screen/);
  assert.equal(projectTabNavigation({ view: "projects", project: "p-1", tab: "browser" }), "/?view=projects&project=p-1&tab=browser");
  for (const bad of [{ tab: "vault" }, { project: "p&tab=vault" }, { project: "" }, { view: "settings" }]) assert.equal(projectTabNavigation({ view: "projects", project: "p-1", tab: "browser", ...bad }), null);
});

test("noyau:open: https on the plugin's hosts after normalisation; network:* only with the user's confirmation", () => {
  const shop = { id: "shop", permissions: ["network:shop.example", "network:*.cdn.example"] };
  assert.deepEqual(openTarget(shop, { url: "https://SHOP.example/p?id=1" }), { url: "https://shop.example/p?id=1", host: "shop.example", confirm: false });
  assert.equal(openTarget(shop, { url: "https://img.cdn.example/a" }).confirm, false);
  for (const url of ["http://shop.example/", "javascript:alert(1)", "https://user:pw@shop.example/", "https://evil.example/", "https://shop.example.evil.example/", "https://cdn.example/", "data:text/html,x", "", "//shop.example/"]) assert.throws(() => openTarget(shop, { url }), Error, url);
  assert.throws(() => openTarget({ id: "x", permissions: [] }, { url: "https://shop.example/" }), /permissions/);
  const social = { id: "social", permissions: ["projects:comments", "network:api.x.com"] };
  for (const url of ["https://x.com/acme/status/12", "https://www.threads.com/@acme/post/T1", "https://old.reddit.com/r/a/comments/1"]) assert.equal(openTarget(social, { url }).confirm, false, url);
  for (const url of ["https://x.com.evil.example/a", "https://notx.com/a", "http://x.com/a"]) assert.throws(() => openTarget(social, { url }), Error, url);
  assert.throws(() => openTarget(shop, { url: "https://x.com/acme/status/12" }), /permissions/);
  const any = { id: "any", permissions: ["network:*"] };
  assert.deepEqual(openTarget(any, { url: "https://bücher.example/x" }), { url: "https://xn--bcher-kva.example/x", host: "xn--bcher-kva.example", confirm: true });
});
