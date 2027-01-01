// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { assetPath } from "../packages/shared/plugin-manifest.js";
import { packageImages, readAsset } from "../apps/server/plugins/assets.js";
import { PluginService } from "../apps/server/plugins/service.js";

const repoPlugins = path.resolve(import.meta.dirname, "..", "plugins");
const temps = [];
const tempDir = async (prefix) => { const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix)); temps.push(dir); return dir; };
test.after(() => Promise.all(temps.map((dir) => fs.rm(dir, { recursive: true, force: true }))));

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24, 1)]);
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

test("assetPath: normalised, confined to ui/ or assets/, never a way out", () => {
  assert.equal(assetPath("assets/img/./tomate.webp"), "assets/img/tomate.webp");
  assert.equal(assetPath("assets//img/tomate.webp"), "assets/img/tomate.webp");
  assert.equal(assetPath("ui/logo.PNG"), "ui/logo.PNG");
  for (const bad of ["../assets/a.png", "assets/../server.js", "assets/../../etc/a.png", "/assets/a.png", "assets\\a.png", "assets/.hidden.png", "server.png", "lib/a.png",
    "assets/a.svg", "assets/a.html", "assets/node_modules/a.png", "assets/a b.png", "assets/%2e%2e/a.png", "assets/a.png\0", "", null, "a".repeat(201)]) assert.equal(assetPath(bad), null, String(bad));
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
