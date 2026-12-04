// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { UI_SIGNATURE_FILE, canonicalUiFiles, liveUiAction, uiSignedPayload, uiSnapshotName, validUiPath, validateUiManifest } from "../packages/shared/native-ui.js";
import { writeUiManifest } from "../scripts/ui-manifest.mjs";
import { nativeProfile } from "../scripts/mobile-store.mjs";
import { signUiManifest, uiBundleRoutes } from "../apps/server/ui-bundle-routes.js";
import { buildProfile, resolveNativeProfile } from "../apps/web/src/native-profile.js";
import { createLiveUi, nativeAppVersion, saveLiveUiReturn, takeLiveUiReturn, toBase64 } from "../apps/web/src/live-ui.js";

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

test("the action follows the running entry, the native level and past failures", () => {
  const manifest = manifestOf({ "index.html": "x", "assets/index-a.js": "y" });
  const name = uiSnapshotName(manifest.id);
  assert.equal(liveUiAction({ manifest: null }), "none");
  assert.equal(liveUiAction({ manifest, runningEntry: "/assets/index-a.js", nativeApi: 1 }), "current");
  assert.equal(liveUiAction({ manifest: { ...manifest, minNativeApi: 2 }, runningEntry: "/assets/index-old.js", nativeApi: 1 }), "needs-app");
  assert.equal(liveUiAction({ manifest, runningEntry: "/assets/index-old.js", nativeApi: undefined }), "needs-app");
  assert.equal(liveUiAction({ manifest, runningEntry: "/assets/index-old.js", nativeApi: 1, failed: [name] }), "failed");
  assert.equal(liveUiAction({ manifest, runningEntry: "/assets/index-old.js", nativeApi: 1 }), "prepare");
  assert.equal(liveUiAction({ manifest, runningEntry: "/assets/index-old.js", nativeApi: 1, prepared: name }), "apply");
});

test("the build manifest lists this build only, without old chunks nor compressed copies", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ui-manifest-"));
  const pub = await fs.mkdtemp(path.join(os.tmpdir(), "ui-public-"));
  await fs.mkdir(path.join(dir, "assets"));
  await fs.writeFile(path.join(dir, "index.html"), '<script type="module" crossorigin src="/assets/index-new.js"></script>');
  await fs.writeFile(path.join(dir, "assets/index-new.js"), "new");
  await fs.writeFile(path.join(dir, "assets/index-new.js.gz"), "gz");
  await fs.writeFile(path.join(dir, "assets/index-old.js"), "old");
  await fs.writeFile(path.join(pub, "icon.svg"), "<svg/>");
  await fs.writeFile(path.join(dir, "icon.svg"), "<svg/>");
  const manifest = await writeUiManifest({ outDir: dir, bundleFiles: ["index.html", "assets/index-new.js", "assets/index-new.js.gz"], publicDir: pub, version: "9.9.9" });
  assert.deepEqual(manifest.files.map((file) => file.path), ["assets/index-new.js", "icon.svg", "index.html"]);
  assert.equal(manifest.entry, "/assets/index-new.js");
  assert.equal(manifest.id, hash(canonicalUiFiles(manifest.files)));
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, "ui-manifest.json"), "utf8")), manifest);
  await Promise.all([fs.rm(dir, { recursive: true }), fs.rm(pub, { recursive: true })]);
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

test("the binary profile: store builds hide what the stores forbid, whatever UI runs", () => {
  assert.deepEqual(nativeProfile({ store: true, iosAppId: "6841210081" }), { store: true, noyauHome: true, iosAppId: "6841210081" });
  assert.deepEqual(nativeProfile({ store: false, noyauHome: false, iosAppId: "6841210081" }), { store: false, noyauHome: false });
  assert.equal(buildProfile({}), null, "the server's own build carries no profile");
  assert.deepEqual(buildProfile({ VITE_NOYAU_BUNDLED: "1" }), { store: false, noyauHome: false });
  assert.deepEqual(buildProfile({ VITE_NOYAU_STORE: "1", VITE_NOYAU_IOS_APP_ID: "123456" }), { store: true, noyauHome: true, iosAppId: "123456" });
  const storage = memoryStorage();
  assert.deepEqual(resolveNativeProfile({ build: null, native: false, local: false, storage }), { store: false, noyauHome: false });
  assert.deepEqual(resolveNativeProfile({ build: null, native: true, local: true, storage }), { store: true, noyauHome: true }, "unknown in the app: strictest rules");
  resolveNativeProfile({ build: { store: false, noyauHome: false }, native: true, local: true, storage });
  assert.deepEqual(resolveNativeProfile({ build: null, native: true, local: true, storage }), { store: false, noyauHome: false }, "recorded by the bundled UI");
  assert.deepEqual(resolveNativeProfile({ build: null, native: true, local: false, storage: memoryStorage() }), { store: false, noyauHome: false }, "instance app on the server's origin");
});

test("the screen open before a switch comes back once, and only soon after", () => {
  const storage = memoryStorage();
  saveLiveUiReturn("?view=notes&session=s1&token=x", storage, 1000);
  assert.equal(takeLiveUiReturn(storage, 2000), "view=notes&session=s1");
  assert.equal(takeLiveUiReturn(storage, 2000), "");
  saveLiveUiReturn("?view=notes", storage, 0);
  assert.equal(takeLiveUiReturn(storage, 10 * 60_000), "");
  assert.equal(nativeAppVersion({ bundledBuild: true, buildVersion: "1.0.0", storage }), "1.0.0");
  storage.setItem("noyau:native-app-version", "0.9.0");
  assert.equal(nativeAppVersion({ bundledBuild: false, buildVersion: "2.0.0", storage }), "0.9.0");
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
  return { disk, calls, served, liveUi: (storage = memoryStorage()) => createLiveUi({ plugin, webView, fs: fsFake, directory: "LIBRARY", fetchImpl, localFetch, storage }) };
}

test("the app downloads the server UI, checks every file and switches only when asked", async () => {
  const files = { "index.html": "<html>new", "assets/index-a.js": "js-new", "icon.svg": "<svg/>" };
  const app = fakeApp({ files, local: { "icon.svg": "<svg/>" } });
  const storage = memoryStorage(); const liveUi = app.liveUi(storage);
  assert.deepEqual(await liveUi.check({ serverEntry: "/assets/index-a.js", runningEntry: "/assets/index-a.js" }), { state: "current" });
  const result = await liveUi.check({ serverEntry: "/assets/index-a.js", runningEntry: "/assets/index-bundled.js" });
  assert.equal(result.state, "ready");
  const name = uiSnapshotName(manifestOf(files).id);
  assert.equal(app.disk.get(`NoCloud/ionic_built_snapshots/${name}/assets/index-a.js`), "js-new");
  assert.equal(app.calls.some((call) => String(call).includes("icon.svg")), false, "unchanged file copied from the running UI");
  assert.equal(app.calls.some((call) => call[0] === "switch"), false);
  await result.apply("?view=notes");
  assert.deepEqual(app.calls.slice(-2), [["arm", { path: `/lib/NoCloud/ionic_built_snapshots/${name}`, timeoutMs: 20000 }], ["switch", { path: `/lib/NoCloud/ionic_built_snapshots/${name}` }]]);
  assert.equal(takeLiveUiReturn(storage), "view=notes");
});

test("a file that does not match its sha256 aborts the download and leaves nothing to load", async () => {
  const files = { "index.html": "<html>new", "assets/index-a.js": "js-new" };
  const app = fakeApp({ files });
  app.served["assets/index-a.js"] = "js-injected";
  await assert.rejects(app.liveUi().check({ serverEntry: "/assets/index-a.js", runningEntry: "/assets/index-old.js" }), /Empreinte refusée/);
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

test("a downloaded UI that starts confirms itself, is persisted and cleans older ones", async () => {
  const files = { "index.html": "x", "assets/index-a.js": "y" };
  const app = fakeApp({ files, info: { bundled: false, path: "/lib/NoCloud/ionic_built_snapshots/ui-current" } });
  app.disk.set("NoCloud/ionic_built_snapshots/ui-current/index.html", "x");
  app.disk.set("NoCloud/ionic_built_snapshots/ui-old/index.html", "x");
  const storage = memoryStorage(); saveLiveUiReturn("?view=groceries", storage);
  const state = await app.liveUi(storage).boot();
  assert.deepEqual(state, { active: true, bundled: false, running: "ui-current", search: "view=groceries" });
  assert.deepEqual(app.calls.filter((call) => Array.isArray(call)).map((call) => call[0]), ["persist", "ready"]);
  assert.equal(app.disk.has("NoCloud/ionic_built_snapshots/ui-old/index.html"), false);
  assert.equal(app.disk.has("NoCloud/ionic_built_snapshots/ui-current/index.html"), true);
  assert.equal(storage.getItem("noyau:native-app-version"), "0.276.3");
  assert.deepEqual(JSON.parse(storage.getItem("noyau:native-profile")), { store: true, noyauHome: true });
});

test("base64 of large files stays exact", () => {
  const bytes = crypto.randomBytes(200_000);
  assert.equal(toBase64(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)), bytes.toString("base64"));
});

test("a binary that checks signatures: the bundled UI pins the server key, the download carries its signature", async () => {
  const files = { "index.html": "<html>new", "assets/index-a.js": "js-new" };
  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const unsigned = await fakeApp({ files, info: { api: 2 } }).liveUi().check({ serverEntry: "/assets/index-a.js", runningEntry: "/b" });
  assert.deepEqual(unsigned, { state: "none" }, "an older server's unsigned UI is never downloaded");

  const app = fakeApp({ files, info: { api: 2 }, sign: privateKey });
  const result = await app.liveUi().check({ serverEntry: "/assets/index-a.js", runningEntry: "/b" });
  assert.equal(result.state, "ready");
  const manifest = signUiManifest(manifestOf(files), privateKey);
  assert.deepEqual(app.calls.find((call) => call[0] === "pin"), ["pin", { publicKey: manifest.publicKey }]);
  const signatureFile = app.disk.get(`NoCloud/ionic_built_snapshots/${uiSnapshotName(manifest.id)}/${UI_SIGNATURE_FILE}`);
  const [signature, ...rest] = signatureFile.split("\n");
  assert.equal(rest.join("\n"), uiSignedPayload(manifest.files));
  assert.equal(crypto.verify("sha256", Buffer.from(rest.join("\n")), crypto.createPublicKey(privateKey), Buffer.from(signature, "hex")), true);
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
