// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { canonicalUiFiles, validUiPath, validateUiManifest } from "../packages/shared/native-ui.js";
import { writeUiManifest } from "../scripts/ui-manifest.mjs";
import { signUiManifest, uiBundleRoutes } from "../apps/server/ui-bundle-routes.js";
import { createLiveUi } from "../apps/web/src/live-ui.js";

const hash = (data) => crypto.createHash("sha256").update(data).digest("hex");
const memoryStorage = () => { const map = new Map(); return { getItem: (key) => (map.has(key) ? map.get(key) : null), setItem: (key, value) => map.set(key, String(value)), removeItem: (key) => map.delete(key), map }; };

function manifestOf(files, extra = {}) {
  const list = Object.entries(files).map(([name, text]) => ({ path: name, sha256: hash(text), size: Buffer.byteLength(text) }));
  return { schema: 1, id: hash(canonicalUiFiles(list)), version: "1.2.3", entry: "/assets/index-a.js", minNativeApi: 1, files: list, ...extra };
}

test("manifest paths never leave the UI folder", () => {
  for (const good of ["index.html", "assets/index-a.js", "icons/apple-touch-icon@2x.png"]) assert.equal(validUiPath(good), true, good);
  for (const bad of ["", "/index.html", "../x", "assets/../../x", "a//b", ".hidden", "a\\b", "a b", "x".repeat(241)]) assert.equal(validUiPath(bad), false, bad);
});

test("a manifest is refused when anything a server should not send is in it", () => {
  const manifest = manifestOf({ "index.html": "<html>", "assets/index-a.js": "js" });
  assert.equal(validateUiManifest(manifest), manifest);
  assert.throws(() => validateUiManifest({ ...manifest, files: manifest.files.filter((file) => file.path !== "index.html") }), /index.html/);
  assert.throws(() => validateUiManifest({ ...manifest, files: [...manifest.files, { path: "../evil.js", sha256: "0".repeat(64), size: 1 }] }), /path/);
  assert.throws(() => validateUiManifest({ ...manifest, files: [...manifest.files, manifest.files[0]] }), /path/);
  assert.throws(() => validateUiManifest({ ...manifest, entry: "/assets/other.js" }), /missing entry/);
  assert.throws(() => validateUiManifest({ ...manifest, minNativeApi: 0 }), /native level/);
  assert.throws(() => validateUiManifest({ ...manifest, files: [{ ...manifest.files[0], sha256: "ABC" }] }), /hash/);
});

test("the server hands out manifest files only, checked against their sha256", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ui-dist-"));
  await fs.mkdir(path.join(dir, "assets"));
  await fs.writeFile(path.join(dir, "index.html"), '<script type="module" src="/assets/index-a.js"></script>');
  await fs.writeFile(path.join(dir, "assets/index-a.js"), "a");
  await fs.writeFile(path.join(dir, "secret.txt"), "no");
  const app = express(); app.use("/ui", uiBundleRoutes({ distDir: dir }));
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}/ui`;
  try {
    assert.equal((await fetch(`${base}/manifest`)).status, 404);
    const manifest = await writeUiManifest({ outDir: dir, bundleFiles: ["index.html", "assets/index-a.js"], version: "1.0.0" });
    const served = await fetch(`${base}/manifest`);
    assert.equal(served.headers.get("cache-control"), "no-store");
    assert.deepEqual(await served.json(), manifest);
    const file = await fetch(`${base}/file?path=assets/index-a.js`);
    assert.equal(file.headers.get("content-type"), "application/octet-stream");
    assert.equal(await file.text(), "a");
    for (const wanted of ["secret.txt", "../package.json", "ui-manifest.json"]) assert.equal((await fetch(`${base}/file?path=${encodeURIComponent(wanted)}`)).status, 404, wanted);
    await fs.writeFile(path.join(dir, "assets/index-a.js"), "b");
    assert.equal((await fetch(`${base}/file?path=assets/index-a.js`)).status, 409);
  } finally { server.close(); await fs.rm(dir, { recursive: true }); }
});

function fakeApp({ files, info = {}, local = {}, sign = null }) {
  const disk = new Map(); const calls = [];
  const fsFake = {
    stat: async ({ path: name }) => { if (![...disk.keys()].some((key) => key === name || key.startsWith(`${name}/`))) throw new Error("absent"); return {}; },
    mkdir: async () => {},
    rmdir: async ({ path: name }) => { for (const key of [...disk.keys()]) if (key.startsWith(`${name}/`)) disk.delete(key); },
    writeFile: async ({ path: name, data, encoding }) => { disk.set(name, encoding ? data : Buffer.from(data, "base64").toString()); },
    readFile: async ({ path: name }) => { if (!disk.has(name)) throw new Error("absent"); return { data: disk.get(name) }; },
    readdir: async ({ path: name }) => ({ files: [...new Set([...disk.keys()].filter((key) => key.startsWith(`${name}/`)).map((key) => key.slice(name.length + 1).split("/")[0]))].map((entry) => ({ name: entry })) }),
    rename: async ({ from, to }) => { for (const [key, value] of [...disk]) if (key.startsWith(`${from}/`)) { disk.delete(key); disk.set(to + key.slice(from.length), value); } },
  };
  const served = { ...files };
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url === "/api/mobile/ui/manifest") return new Response(JSON.stringify(sign ? signUiManifest(manifestOf(files), sign) : manifestOf(files)), { status: 200 });
    const wanted = decodeURIComponent(url.split("path=")[1]);
    return wanted in served ? new Response(served[wanted]) : new Response("", { status: 404 });
  };
  const plugin = { info: async () => ({ api: 1, instance: false, root: "/lib/NoCloud/ionic_built_snapshots", path: "/bundle/public", bundled: true, failed: [], profile: { store: true }, appVersion: "0.276.3", ...info }), arm: async (options) => calls.push(["arm", options]), ready: async () => calls.push(["ready"]), pin: async (options) => { calls.push(["pin", options]); info.publicKey = options.publicKey; }, reset: async () => calls.push(["reset"]) };
  const webView = { setServerBasePath: async (options) => calls.push(["switch", options]), persistServerBasePath: async () => calls.push(["persist"]) };
  const localFetch = async (name) => (name in local ? new TextEncoder().encode(local[name]).buffer : null);
  return { disk, calls, served, liveUi: (storage = memoryStorage(), options = {}) => createLiveUi({ plugin, webView, fs: fsFake, directory: "LIBRARY", fetchImpl, localFetch, storage, ...options }) };
}

test("a file that does not match its sha256 aborts the download and leaves nothing to load", async () => {
  const files = { "index.html": "<html>new", "assets/index-a.js": "js-new" };
  const app = fakeApp({ files });
  app.served["assets/index-a.js"] = "js-bad"; // the same size: only the sha256 tells
  await assert.rejects(app.liveUi().check({ serverEntry: "/assets/index-a.js", runningEntry: "/assets/index-old.js" }), /Hash rejected/);
  assert.equal([...app.disk.keys()].length, 0);
});

test("a binary without the plugin, an instance app or a too old binary never switches", async () => {
  const files = { "index.html": "x", "assets/index-a.js": "y" };
  const missing = createLiveUi({ plugin: { info: async () => { throw new Error("not implemented"); } }, webView: {}, fs: {}, directory: "", fetchImpl: async () => { throw new Error("no call"); }, localFetch: async () => null, storage: memoryStorage() });
  assert.deepEqual(await missing.check({ serverEntry: "/a", runningEntry: "/b" }), { state: "none" });
  assert.deepEqual(await fakeApp({ files, info: { instance: true } }).liveUi().check({ serverEntry: "/a", runningEntry: "/b" }), { state: "none" });
  const old = await fakeApp({ files, info: { api: 0 } }).liveUi().check({ serverEntry: "/assets/index-a.js", runningEntry: "/b" });
  assert.equal(old.state, "needs-app");
});

test("a downloaded UI never re-pins: a new server key sends the app back to its bundled UI", async () => {
  const files = { "index.html": "<html>new", "assets/index-a.js": "js-new" };
  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const app = fakeApp({ files, info: { api: 2, bundled: false, path: "/lib/NoCloud/ionic_built_snapshots/ui-old", publicKey: "b2xkLWtleS1vbGQta2V5LW9sZC1rZXktb2xkLWtleS1vbGQta2V5" }, sign: privateKey });
  const result = await app.liveUi().check({ serverEntry: "/assets/index-a.js", runningEntry: "/b" });
  assert.equal(result.state, "ready");
  assert.equal(app.calls.some((call) => call[0] === "pin"), false);
  assert.equal(app.calls.some((call) => String(call).includes("/api/mobile/ui/file")), false, "nothing downloaded under the old key");
  await result.apply();
  assert.deepEqual(app.calls.at(-1), ["reset"]);
});

test("an interface older than the app can use is neither fetched nor offered, and one already loaded is left", async () => {
  const files = { "index.html": "x", "assets/index-a.js": "y" };
  const asked = { serverEntry: "/assets/index-a.js", runningEntry: "/assets/index-old.js" };
  const floor = (app) => app.liveUi(memoryStorage(), { oldestServerUi: "2.0.0" });
  const bundled = fakeApp({ files });
  assert.deepEqual(await floor(bundled).check(asked), { state: "current" });
  assert.equal(bundled.disk.size, 0);
  const downloaded = fakeApp({ files, info: { bundled: false } });
  const result = await floor(downloaded).check(asked);
  assert.equal(result.state, "ready");
  await result.apply();
  assert.deepEqual(downloaded.calls.filter(Array.isArray).map(([name]) => name), ["reset"]);
});
