// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

test("the service worker does not cache account-specific responses", async () => {
  const handlers = {};
  const writes = [];
  const cache = { put: async (...args) => writes.push(args) };
  const response = { ok: true, redirected: false, type: "basic", headers: { get: () => "application/json" }, clone() { return this; } };
  const context = { URL, Date, Response, self: { location: { origin: "https://noyau.test" }, addEventListener: (type, fn) => { handlers[type] = fn; } }, caches: { match: async () => null, keys: async () => [], open: async () => cache }, fetch: async () => response };
  vm.runInNewContext(await readFile(new URL("../apps/web/public/sw.js", import.meta.url), "utf8"), context);
  for (const path of ["/profile.png", "/private", "/assets/user.png", "/assets/image-ABCDEFGH.png?user=1", "/api/private"]) {
    let intercepted = false;
    handlers.fetch({ request: { method: "GET", url: `https://noyau.test${path}`, mode: "cors" }, respondWith() { intercepted = true; } });
    assert.equal(intercepted, false, path);
  }
  let pending;
  handlers.fetch({ request: { method: "GET", url: "https://noyau.test/private", mode: "navigate" }, respondWith(value) { pending = value; } });
  await pending;
  assert.equal(writes.length, 0);
});

test("offline activation discards legacy caches and never stores arbitrary navigation", async () => {
  const handlers = {};
  const deleted = [];
  const added = [];
  const cache = { addAll: async (items) => added.push(...items), put: async () => assert.fail("unexpected cache write") };
  const context = {
    URL, Date, Response,
    self: { location: { origin: "https://noyau.test" }, addEventListener: (type, fn) => { handlers[type] = fn; }, skipWaiting() {}, clients: { claim: async () => {} } },
    clients: { matchAll: async () => [] },
    caches: { keys: async () => ["noyau-old", "unrelated"], open: async (name) => { assert.equal(name, "noyau-v2-unknown"); return cache; }, delete: async (key) => deleted.push(key) },
    fetch: async () => { throw new Error("offline"); },
  };
  vm.runInNewContext(await readFile(new URL("../apps/web/public/sw.js", import.meta.url), "utf8"), context);
  let pending;
  handlers.install({ waitUntil(value) { pending = value; } });
  await pending;
  assert.deepEqual(deleted, ["noyau-old"]);
  assert.ok(added.includes("/offline.html"));
});

test("only the public entry point is saved as the offline shell", async () => {
  const handlers = {};
  const writes = [];
  const fetches = [];
  const added = [];
  const html = '<script src="/assets/app-ABCDEFGH.js"></script><img src="/assets/private.png">';
  const response = { ok: true, redirected: false, headers: { get: () => "text/html" }, clone() { return { text: async () => html }; } };
  const cache = { addAll: async (items) => added.push(...items), put: async (...args) => writes.push(args) };
  const context = {
    URL, Date, Response,
    self: { location: { origin: "https://noyau.test" }, addEventListener: (type, fn) => { handlers[type] = fn; }, skipWaiting() {} },
    caches: { keys: async () => [], open: async () => cache, delete: async () => {} },
    fetch: async (url, options) => { fetches.push([url, options]); if (url === "/version.json") throw new Error("offline"); return response; },
  };
  vm.runInNewContext(await readFile(new URL("../apps/web/public/sw.js", import.meta.url), "utf8"), context);
  let pending;
  handlers.install({ waitUntil(value) { pending = value; } });
  await pending;
  assert.equal(fetches[1][0], "/index.html");
  assert.equal(fetches[1][1].credentials, "omit");
  assert.deepEqual(writes.map(([key]) => key), ["/__noyau-shell"]);
  assert.ok(added.includes("/assets/app-ABCDEFGH.js"));
  assert.ok(!added.includes("/assets/private.png"));
});

test("a new build refreshes the offline shell from the public entry point and drops the old cache", async () => {
  const handlers = {};
  const stores = new Map([["noyau-v2-old", new Map([["/__noyau-shell", "old shell"]])]]);
  const fetched = [];
  let version = "new";
  const html = '<script type="module" src="/assets/index-NEWHASH1.js"></script>';
  const htmlResponse = () => ({ ok: true, redirected: false, headers: { get: () => "text/html" }, clone() { return { text: async () => html }; } });
  const store = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const entries = stores.get(name);
    return { match: async (key) => entries.get(key) || null, put: async (key, value) => { entries.set(key, value); }, addAll: async (items) => items.forEach((item) => entries.set(item, "asset")) };
  };
  const context = {
    URL, Date, Response,
    self: { location: { origin: "https://noyau.test" }, addEventListener: (type, fn) => { handlers[type] = fn; } },
    caches: { keys: async () => [...stores.keys()], open: async (name) => store(name), delete: async (key) => stores.delete(key), match: async () => null },
    fetch: async (url, options = {}) => {
      const target = typeof url === "string" ? url : url.url;
      fetched.push([target, options.credentials]);
      if (target === "/version.json") return { ok: true, json: async () => ({ release: version }) };
      return htmlResponse();
    },
  };
  vm.runInNewContext(await readFile(new URL("../apps/web/public/sw.js", import.meta.url), "utf8"), context);
  const navigate = async (path) => {
    let pending;
    const extended = [];
    handlers.fetch({ request: { method: "GET", url: `https://noyau.test${path}`, mode: "navigate" }, respondWith(value) { pending = value; }, waitUntil(value) { extended.push(value); } });
    await pending;
    await Promise.all(extended);
  };
  await navigate("/projects/private-project");
  assert.deepEqual([...stores.keys()], ["noyau-v2-new"]);
  assert.ok(stores.get("noyau-v2-new").has("/assets/index-NEWHASH1.js"));
  assert.ok(!stores.get("noyau-v2-new").has("https://noyau.test/projects/private-project"));
  assert.deepEqual(fetched.filter(([url]) => url === "/index.html"), [["/index.html", "omit"]]);
  // Same version: no second download of the shell.
  await navigate("/");
  assert.equal(fetched.filter(([url]) => url === "/index.html").length, 1);
});

// In-memory Cache Storage and a server whose build can change, for the update scenarios below.
async function workerWithServer({ stores = new Map(), online = () => true } = {}) {
  const handlers = {};
  const messages = [];
  const server = { release: "new", entry: "/assets/index-NEWHASH1.js" };
  const store = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const entries = stores.get(name);
    return { match: async (key) => entries.get(typeof key === "string" ? key : new URL(key.url).pathname) || null, put: async (key, value) => { entries.set(typeof key === "string" ? key : new URL(key.url).pathname, value); }, addAll: async (items) => items.forEach((item) => entries.set(item, `asset ${item}`)) };
  };
  const find = async (key) => { for (const entries of stores.values()) if (entries.has(key)) return entries.get(key); return null; };
  const context = {
    URL, Date, Response,
    self: { location: { origin: "https://noyau.test" }, addEventListener: (type, fn) => { handlers[type] = fn; }, skipWaiting() {}, clients: { claim: async () => {} } },
    clients: { matchAll: async () => [{ postMessage: (message) => messages.push(message) }] },
    caches: { keys: async () => [...stores.keys()], has: async (name) => stores.has(name), open: async (name) => store(name), delete: async (key) => stores.delete(key), match: async (key) => find(typeof key === "string" ? key : new URL(key.url).pathname) },
    fetch: async (url) => {
      if (!online()) throw new TypeError("offline");
      const target = typeof url === "string" ? url : url.url;
      if (target === "/version.json") return { ok: true, json: async () => ({ release: server.release }) };
      const html = `<script type="module" src="${server.entry}"></script><!-- ${server.release} -->`;
      return { ok: true, redirected: false, headers: { get: () => "text/html" }, body: html, clone() { return { text: async () => html }; } };
    },
  };
  vm.runInNewContext(await readFile(new URL("../apps/web/public/sw.js", import.meta.url), "utf8"), context);
  const run = async (type, event = {}) => { let pending; handlers[type]({ ...event, waitUntil(value) { pending = value; } }); await pending; };
  const navigate = async (path = "/") => {
    let pending;
    const extended = [];
    handlers.fetch({ request: { method: "GET", url: `https://noyau.test${path}`, mode: "navigate" }, respondWith(value) { pending = value; }, waitUntil(value) { extended.push(value); } });
    const response = await pending;
    await Promise.all(extended);
    return response;
  };
  return { stores, server, messages, run, navigate };
}

test("a worker replacing an older one stores the current shell on activation and drops the old build's cache", async () => {
  const stores = new Map([["noyau-v2-old", new Map([["/__noyau-shell", { body: "old shell" }]])], ["noyau-legacy", new Map()], ["share-inbox", new Map([["/share-inbox/a/manifest", "kept"]])]]);
  const worker = await workerWithServer({ stores });
  await worker.run("activate");
  assert.deepEqual([...stores.keys()].sort(), ["noyau-v2-new", "share-inbox"]);
  assert.match(stores.get("noyau-v2-new").get("/__noyau-shell").body, /index-NEWHASH1/);
  assert.deepEqual(JSON.parse(JSON.stringify(worker.messages)), [{ type: "NOYAU_UPDATE", version: "new" }]);
});

test("after the page purges its caches for an update, the next navigation stores the shell again", async () => {
  let online = true;
  const worker = await workerWithServer({ online: () => online });
  await worker.navigate("/");
  assert.ok(worker.stores.get("noyau-v2-new").has("/__noyau-shell"));
  // apps/web/src/app/client-reload.js deletes every noyau-* cache before its update reload; the worker stays alive with its memory.
  worker.stores.delete("noyau-v2-new");
  await worker.navigate("/");
  assert.ok(worker.stores.get("noyau-v2-new")?.has("/__noyau-shell"), "shell stored again");
  online = false;
  const offline = await worker.navigate("/");
  assert.match(offline.body, /index-NEWHASH1/, "offline launch gets the app shell, not the bare offline page");
});

test("offline launches get the last build seen online, and a new build replaces it at the next online navigation", async () => {
  let online = true;
  const worker = await workerWithServer({ online: () => online });
  await worker.navigate("/");
  worker.server.release = "newer";
  worker.server.entry = "/assets/index-NEWHASH2.js";
  // Online navigation is network-first: the current build, never the stored shell.
  const fresh = await worker.navigate("/?view=groceries");
  assert.match(fresh.body, /index-NEWHASH2/);
  assert.deepEqual([...worker.stores.keys()], ["noyau-v2-newer"], "previous build's cache dropped");
  online = false;
  const offline = await worker.navigate("/");
  assert.match(offline.body, /index-NEWHASH2/);
});
