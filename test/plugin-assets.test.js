// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { assetPath, checkAssets, sniffImage } from "../packages/shared/plugin-manifest.js";
import { packageImages, readAsset } from "../apps/server/plugins/assets.js";
import { PluginService } from "../apps/server/plugins/service.js";
import { pluginRoutes } from "../apps/server/plugins/routes.js";

const repoPlugins = path.resolve(import.meta.dirname, "..", "plugins");
const temps = [];
const tempDir = async (prefix) => { const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix)); temps.push(dir); return dir; };
test.after(() => Promise.all(temps.map((dir) => fs.rm(dir, { recursive: true, force: true }))));

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24, 1)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(24, 2)]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8 "), Buffer.alloc(16)]);
const AVIF = Buffer.concat([Buffer.from([0, 0, 0, 0x1c]), Buffer.from("ftypavif"), Buffer.alloc(16)]);
const HTML = Buffer.from("<script>alert(1)</script>");
const base = { manifestVersion: 1, id: "pantry", name: "Garde-manger", version: "1.2.0", description: "x", author: { name: "A" }, license: "MIT", noyau: ">=0.229.0", server: "server.js", permissions: [] };

async function writePackage(dir, files) {
  await fs.writeFile(path.join(dir, "noyau-plugin.json"), JSON.stringify(base));
  await fs.writeFile(path.join(dir, "server.js"), "import { definePlugin } from \"@getnoyau/plugin-sdk\";\nexport default definePlugin({});\n");
  for (const [name, body] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await fs.writeFile(path.join(dir, name), body);
  }
}

async function pantryService(files = { "assets/img/tomate.webp": WEBP, "ui/logo.png": PNG }) {
  const src = await tempDir("noyau-plugin-assets-src-");
  await writePackage(src, files);
  const svc = new PluginService({ pluginsDir: repoPlugins, dataDir: await tempDir("noyau-plugin-assets-"), version: "0.229.1", legacyModules: () => ({}), adminIds: () => ["alex"], primaryProfileId: () => "alex" });
  await svc.load();
  const preview = await svc.stage({ kind: "folder", path: src });
  await svc.confirm(preview.token, { accepted: [] });
  await svc.update("pantry", { availability: "members" });
  return svc;
}

test("assetPath: normalised, confined to ui/ or assets/, never a way out", () => {
  assert.equal(assetPath("assets/img/./tomate.webp"), "assets/img/tomate.webp");
  assert.equal(assetPath("assets//img/tomate.webp"), "assets/img/tomate.webp");
  assert.equal(assetPath("ui/logo.PNG"), "ui/logo.PNG");
  for (const bad of ["../assets/a.png", "assets/../server.js", "assets/../../etc/a.png", "/assets/a.png", "assets\\a.png", "assets/.hidden.png", "server.png", "lib/a.png",
    "assets/a.svg", "assets/a.html", "assets/node_modules/a.png", "assets/a b.png", "assets/%2e%2e/a.png", "assets/a.png\0", "", null, "a".repeat(201)]) assert.equal(assetPath(bad), null, String(bad));
});

test("sniffImage: the type comes from the bytes", () => {
  assert.equal(sniffImage(PNG), "image/png");
  assert.equal(sniffImage(JPEG), "image/jpeg");
  assert.equal(sniffImage(WEBP), "image/webp");
  assert.equal(sniffImage(AVIF), "image/avif");
  assert.equal(sniffImage(HTML), null);
  assert.equal(sniffImage(Buffer.alloc(0)), null);
});

test("checkAssets: size, total and content checked; other files ignored", () => {
  assert.deepEqual(checkAssets([{ path: "assets/a.png", bytes: 30, head: PNG }, { path: "lib/x.js", bytes: 9e9, head: HTML }]), []);
  assert.match(checkAssets([{ path: "assets/a.png", bytes: 30, head: HTML }]).join(), /Unreadable image/);
  assert.match(checkAssets([{ path: "assets/a.png", bytes: 600 * 1024, head: PNG }]).join(), /too large/);
  assert.match(checkAssets(Array.from({ length: 25 }, (_, index) => ({ path: `assets/${index}.png`, bytes: 500 * 1024, head: PNG }))).join(), /10 MB/);
  assert.match(checkAssets([{ path: "assets/.x.png", bytes: 30, head: PNG }]).join(), /disallowed path/);
});

test("readAsset: links, traversal, fake extensions and oversize files are refused", async () => {
  const root = await tempDir("noyau-plugin-assets-read-");
  const outside = await tempDir("noyau-plugin-assets-outside-");
  await writePackage(root, { "assets/ok.png": PNG, "assets/fake.png": HTML, "assets/big.png": Buffer.concat([PNG, Buffer.alloc(600 * 1024)]) });
  await fs.writeFile(path.join(outside, "secret.png"), PNG);
  await fs.symlink(path.join(outside, "secret.png"), path.join(root, "assets", "link.png"));
  await fs.symlink(outside, path.join(root, "assets", "dir"));
  await fs.symlink(outside, path.join(root, "ui"));
  const ok = await readAsset(root, "assets/ok.png");
  assert.equal(ok.type, "image/png");
  assert.deepEqual(ok.body, PNG);
  const status = (name) => readAsset(root, name).then(() => 200, (error) => error.statusCode);
  assert.equal(await status("assets/fake.png"), 415);
  for (const name of ["assets/link.png", "assets/dir/secret.png", "ui/secret.png", "assets/../server.js", "assets/missing.png", "assets/big.png"]) assert.equal(await status(name), 404, name);
  assert.deepEqual((await packageImages(root)).map((file) => file.path).sort(), ["assets/big.png", "assets/fake.png", "assets/ok.png"]);
});

test("install refuses a package whose image is not one", async () => {
  const src = await tempDir("noyau-plugin-assets-bad-");
  await writePackage(src, { "assets/menu.webp": HTML });
  const svc = new PluginService({ pluginsDir: repoPlugins, dataDir: await tempDir("noyau-plugin-assets-badsvc-"), version: "0.229.1", legacyModules: () => ({}), adminIds: () => ["alex"], primaryProfileId: () => "alex" });
  await svc.load();
  await assert.rejects(svc.stage({ kind: "folder", path: src }), (error) => error.statusCode === 422 && /Unreadable image/.test(error.message));
});

test("routes: images of an open plugin, with the type from the bytes, nosniff and a sandbox policy", async () => {
  const svc = await pantryService();
  const app = express();
  app.use((request, _response, next) => { request.profile = { id: request.get("x-profile") || "sam" }; next(); });
  app.use("/api/plugins", pluginRoutes({ service: svc, isAdmin: (request) => request.profile.id === "alex" }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const url = (rest) => `http://127.0.0.1:${server.address().port}/api/plugins/pantry/${rest}`;
  try {
    const image = await fetch(url("assets/assets/img/tomate.webp"));
    assert.equal(image.status, 200);
    assert.equal(image.headers.get("content-type"), "image/webp");
    assert.equal(image.headers.get("x-content-type-options"), "nosniff");
    assert.equal(image.headers.get("content-security-policy"), "default-src 'none'; sandbox");
    assert.match(image.headers.get("cache-control"), /^private/);
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), WEBP);
    assert.deepEqual(await (await fetch(url("assets"))).json(), { version: "1.2.0", assets: [{ path: "ui/logo.png", bytes: PNG.length }, { path: "assets/img/tomate.webp", bytes: WEBP.length }] });
    assert.equal((await fetch(url("assets/assets/%2e%2e/server.js"))).status, 404);
    assert.equal((await fetch(url("assets/server.js"))).status, 404);
    assert.equal((await fetch(url("assets/noyau-plugin.json"))).status, 404);
    // Not open to members: same answer as an unknown plugin.
    await svc.update("pantry", { availability: "admins" });
    assert.equal((await fetch(url("assets/ui/logo.png"))).status, 404);
    assert.equal((await fetch(url("assets/ui/logo.png"), { headers: { "x-profile": "alex" } })).status, 200);
    await svc.update("pantry", { enabled: false });
    assert.equal((await fetch(url("assets/ui/logo.png"), { headers: { "x-profile": "alex" } })).status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
