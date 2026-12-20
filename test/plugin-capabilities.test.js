// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { validateManifest } from "../packages/shared/plugin-manifest.js";
import { FRAME_DOCUMENT_CSP, PluginService } from "../apps/server/plugins/service.js";
import { TEXT_REPLY_MAX, textReply } from "../apps/server/plugins/routes.js";
import { coreBridge, downloadContent, downloadName, navigationTarget, openTarget, pluginRequestBody, pluginRequestPath, reminderSet, shareRequest, shareTextRequest } from "../apps/web/src/plugins/bridge.js";
import { createOfflineClient } from "../apps/web/src/offline/offline-client.js";
import { memoryStorage } from "../apps/web/src/offline/sync-engine.js";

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

test("manifest: offline GET routes and the new permissions are validated", () => {
  const base = JSON.parse(JSON.stringify({ manifestVersion: 1, id: "agenda", name: "Agenda", version: "1.0.0", description: "x", author: { name: "A" }, license: "MIT", noyau: ">=0.229.0", server: "server.js", permissions: ["storage:shared", "storage:large", "sharing"], contributes: { offline: { routes: ["/events", "/events", "/a/b.c"] } } }));
  const ok = validateManifest(base);
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.manifest.contributes.offline.routes, ["/events", "/a/b.c"]);
  for (const route of ["events", "/../x", "/a?b", "//x", "/a b"]) {
    const bad = validateManifest({ ...base, contributes: { offline: { routes: [route] } } });
    assert.equal(bad.ok, false, route);
  }
  assert.equal(validateManifest({ ...base, server: undefined }).ok, false);
});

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

test("storage quota: 1 MB by default, 50 MB with storage:large", async () => {
  const { svc } = await service();
  try {
    const context = { pluginId: "hello", profileId: "alex" };
    const big = "x".repeat(2 * 1024 * 1024);
    await assert.rejects(svc.hostCall("storage.set", { key: "big", value: big }, context), /1 Mo/);
    await grant(svc, ["storage:large"]);
    await svc.hostCall("storage.set", { key: "big", value: big }, context);
    assert.equal((await svc.hostCall("storage.get", { key: "big" }, context)).length, big.length);
  } finally { svc.stopAll(); }
});

test("text route replies: allowed types only, size-capped, safe file name", () => {
  assert.equal(textReply({ body: { a: 1 } }), null);
  assert.equal(textReply({ body: "<b>", headers: { "content-type": "text/html" } }), null);
  assert.deepEqual(textReply({ body: "BEGIN:VCALENDAR", headers: { "Content-Type": "text/calendar; charset=utf-8" }, filename: "../my \"cal\".ics" }), { type: "text/calendar", body: "BEGIN:VCALENDAR", filename: "..mycal.ics" });
  assert.throws(() => textReply({ body: "x".repeat(TEXT_REPLY_MAX + 1), headers: { "content-type": "text/plain" } }), { statusCode: 502 });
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

test("frame bridge: projects come with their logo as a data URL, or null", async () => {
  const api = async () => ({ projects: [{ id: "a", name: "A", logoUrl: "/api/projects/a/logo?v=1" }, { id: "b", name: "B", logoUrl: "/api/projects/b/logo" }, { id: "c", name: "C" }] });
  const logoOf = async (src) => { if (src.includes("/b/")) throw new Error("No logo"); return `data:image/png;base64,${src.length}`; };
  const plugin = { id: "social", permissions: ["projects:read"] };
  const { projects } = await coreBridge(plugin, { op: "projects.list" }, api, undefined, { logoOf });
  assert.deepEqual(projects.map(({ id, logo }) => [id, logo]), [["a", "data:image/png;base64,24"], ["b", null], ["c", null]]);
  assert.equal("logoUrl" in projects[0], false);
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
});

test("frame bridge: any plugin may open the share dialog, only with the sharing permission", () => {
  assert.throws(() => shareRequest({ id: "agenda", name: "Agenda", permissions: [] }, {}), /sharing/);
  assert.deepEqual(shareRequest({ id: "agenda", name: "Agenda", permissions: ["sharing"] }, { title: "Cal", sharing: [] }), { title: "Cal", kindLabel: "Agenda", sharing: { mode: "private" } });
  const asked = shareRequest({ id: "notes-plus", name: "N", permissions: ["sharing"] }, { title: "t".repeat(500), kindLabel: "Carnet", sharing: { mode: "users", users: [{ id: "sam" }] } });
  assert.equal(asked.title.length, 120);
  assert.deepEqual(asked.sharing, { mode: "users", users: [{ id: "sam" }] });
});

test("offline client: declared frame pages and GET routes answer from the device copy", async () => {
  let online = true;
  const transport = async () => { throw new Error("unused"); };
  const client = createOfflineClient({ transport, scope: () => "alex", storage: memoryStorage(), forcedOffline: () => !online });
  const server = { "/api/plugins/agenda/frame/calendar/document": { html: "<p>hi</p>", hash: "h", version: "1.0.0" }, "/api/plugins/agenda/routes/events?from=1": { events: [1] }, "/api/plugins/agenda/routes/other": { x: 1 } };
  const net = async (url) => server[url];
  await client.call("/api/plugins/contributions", {}, async () => ({ plugins: [{ id: "agenda", offline: { views: ["calendar"], actions: [], collections: [], routes: ["/events"] } }] }));
  assert.deepEqual(await client.call("/api/plugins/agenda/frame/calendar/document", {}, net), server["/api/plugins/agenda/frame/calendar/document"]);
  await client.call("/api/plugins/agenda/routes/events?from=1", {}, net);
  await client.call("/api/plugins/agenda/routes/other", {}, net);
  online = false;
  assert.equal((await client.call("/api/plugins/agenda/frame/calendar/document", {}, net)).html, "<p>hi</p>");
  assert.deepEqual(await client.call("/api/plugins/agenda/routes/events?from=1", {}, net), { events: [1] });
  assert.deepEqual(await client.call("/api/plugins/agenda/routes/events?from=2", {}, async () => { throw new Error("offline"); }).catch(() => "none"), "none");
  assert.equal(await client.call("/api/plugins/agenda/routes/other", {}, async () => "network"), "network", "undeclared route is not intercepted");
  assert.equal(await client.call("/api/plugins/agenda/frame/other/document", {}, async () => "network"), "network");
});

test("noyau:download keeps a safe file name", () => {
  assert.equal(downloadName("noyau-todos.ics", "p"), "noyau-todos.ics");
  assert.equal(downloadName("../../etc/passwd", "p"), "etcpasswd");
  assert.equal(downloadName("..", "noyau-calendar"), "noyau-calendar.txt");
  assert.equal(downloadName("a".repeat(200), "p").length, 80);
  assert.equal(downloadName("<script>.html", "p"), "script.html");
});

test("noyau:open: https on the plugin's hosts after normalisation; network:* only with the user's confirmation", () => {
  const shop = { id: "shop", permissions: ["network:shop.example", "network:*.cdn.example"] };
  assert.deepEqual(openTarget(shop, { url: "https://SHOP.example/p?id=1" }), { url: "https://shop.example/p?id=1", host: "shop.example", confirm: false });
  assert.equal(openTarget(shop, { url: "https://img.cdn.example/a" }).confirm, false);
  for (const url of ["http://shop.example/", "javascript:alert(1)", "https://user:pw@shop.example/", "https://evil.example/", "https://shop.example.evil.example/", "https://cdn.example/", "data:text/html,x", "", "//shop.example/"]) assert.throws(() => openTarget(shop, { url }), Error, url);
  assert.throws(() => openTarget({ id: "x", permissions: [] }, { url: "https://shop.example/" }), /permissions/);
  const any = { id: "any", permissions: ["network:*"] };
  assert.deepEqual(openTarget(any, { url: "https://bücher.example/x" }), { url: "https://xn--bcher-kva.example/x", host: "xn--bcher-kva.example", confirm: true });
});

test("noyau:shareText: plain text, 10 000 characters at most", () => {
  assert.deepEqual(shareTextRequest({ id: "list", name: "Liste" }, { text: "- pain\n- lait" }), { title: "Liste", text: "- pain\n- lait" });
  assert.throws(() => shareTextRequest({ id: "list" }, { text: "x".repeat(10_001) }), /Text too long/);
  assert.throws(() => shareTextRequest({ id: "list" }, { text: "  " }), /Empty text/);
  assert.throws(() => shareTextRequest({ id: "list" }, { text: { toString: () => "x" } }), /Empty text/);
});

test("noyau:download with content: the text types of plugin routes, 1 MB, a safe name", async () => {
  const file = downloadContent("menus", { content: "BEGIN:VCALENDAR", filename: "../menus.ics", mimeType: "text/calendar" });
  assert.equal(file.filename, "menus.ics");
  assert.equal(file.blob.type, "text/calendar;charset=utf-8");
  assert.equal(await file.blob.text(), "BEGIN:VCALENDAR");
  assert.equal(downloadContent("menus", { content: "a" }).filename, "menus.txt");
  assert.throws(() => downloadContent("menus", { content: "<b>", mimeType: "text/html" }), /File type refused/);
  assert.throws(() => downloadContent("menus", { content: "x", mimeType: "image/svg+xml" }), /File type refused/);
  assert.throws(() => downloadContent("menus", { content: "é".repeat(600 * 1024) }), /1 MB/);
  assert.throws(() => downloadContent("menus", { content: 42 }), /Invalid content/);
});

test("noyau:download with an image: a data URL of an image type, 8 MB, the extension of its type", async () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const file = downloadContent("social", { content: `data:image/png;base64,${png.toString("base64")}`, filename: "Atlas logo.html" });
  assert.deepEqual([file.filename, file.blob.type], ["Atlas logo.png", "image/png"]);
  assert.deepEqual(Buffer.from(await file.blob.arrayBuffer()), png);
  assert.equal(downloadContent("social", { content: `data:image/svg+xml;base64,${btoa("<svg/>")}` }).filename, "social.svg");
  assert.throws(() => downloadContent("social", { content: `data:text/html;base64,${btoa("<b>")}` }), /File type refused/);
  assert.throws(() => downloadContent("social", { content: "data:image/png,not-base64" }), /File type refused/);
  assert.throws(() => downloadContent("social", { content: "data:image/png;base64," }), /Invalid content/);
  assert.throws(() => downloadContent("social", { content: `data:image/png;base64,${"A".repeat(Math.ceil((8 * 1024 * 1024 + 3) / 3) * 4)}` }), /8 MB/);
});

test("noyau:reminders: notifications permission, 64 at most, bounded text, future dates within a year", () => {
  const now = Date.parse("2026-12-03T08:00:00Z");
  const plugin = { id: "menus", permissions: ["notifications"], views: [{ id: "main" }] };
  const at = "2026-12-04T17:30:00Z";
  assert.deepEqual(reminderSet(plugin, { reminders: [{ id: "dinner-2026-12-04", title: "On cuisine quoi ?", body: "Tarte", at, view: "main" }] }, now),
    [{ key: "dinner-2026-12-04", title: "On cuisine quoi ?", body: "Tarte", at: "2026-12-04T17:30:00.000Z", view: "main" }]);
  assert.deepEqual(reminderSet(plugin, { reminders: [] }, now), []);
  assert.throws(() => reminderSet({ ...plugin, permissions: [] }, { reminders: [] }, now), /notifications/);
  const one = (patch) => ({ reminders: [{ id: "a", title: "T", at, ...patch }] });
  for (const patch of [{ title: "" }, { title: "x".repeat(81) }, { body: "x".repeat(241) }, { at: "2026-12-02T08:00:00Z" }, { at: "2027-12-04T08:00:00Z" }, { at: "demain" }, { id: "../x" }, { id: "" }, { view: "other" }])
    assert.throws(() => reminderSet(plugin, one(patch), now), Error, JSON.stringify(patch));
  assert.throws(() => reminderSet(plugin, { reminders: [{ id: "a", title: "T", at }, { id: "a", title: "U", at }] }, now), /Invalid reminder id/);
  assert.throws(() => reminderSet(plugin, { reminders: Array.from({ length: 65 }, (_, index) => ({ id: `r${index}`, title: "T", at })) }, now), /64/);
  assert.throws(() => reminderSet(plugin, { reminders: "a" }, now), /A list of reminders is expected/);
});
