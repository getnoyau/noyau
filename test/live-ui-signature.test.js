// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { UI_SIGNATURE_FILE, uiSignatureFile, uiSignedPayload, validateUiManifest } from "../packages/shared/native-ui.js";
import { writeUiManifest } from "../scripts/ui-manifest.mjs";
import { loadUiSigningKey, signUiManifest, uiBundleRoutes } from "../apps/server/ui-bundle-routes.js";
import { closeServer, onTeardown, removeTempDir } from "../apps/server/test-support/teardown.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const hash = (data) => crypto.createHash("sha256").update(data).digest("hex");

async function tempDir(t, prefix) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  onTeardown(t, () => removeTempDir(dir));
  return dir;
}

// A downloaded UI folder as apps/web/src/live-ui.js leaves it: the files, then the signature file.
async function signedFolder(dir, files, privateKey) {
  const list = Object.entries(files).map(([name, text]) => ({ path: name, sha256: hash(text), size: Buffer.byteLength(text) }));
  const manifest = signUiManifest({ files: list }, privateKey);
  for (const [name, text] of Object.entries(files)) { await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true }); await fs.writeFile(path.join(dir, name), text); }
  await fs.writeFile(path.join(dir, UI_SIGNATURE_FILE), uiSignatureFile(manifest));
  return manifest;
}

test("the server signs its UI manifest with its own persisted P-256 key", async (t) => {
  const dir = await tempDir(t, "ui-sign-");
  const keyFile = path.join(dir, "data", "ui-signing-key.pem");
  const key = await loadUiSigningKey(keyFile);
  assert.equal((await fs.stat(keyFile)).mode & 0o777, 0o600);
  assert.equal((await loadUiSigningKey(keyFile)).export({ type: "pkcs8", format: "pem" }), key.export({ type: "pkcs8", format: "pem" }), "the same key across restarts");
  const dist = path.join(dir, "dist");
  await fs.mkdir(path.join(dist, "assets"), { recursive: true });
  await fs.writeFile(path.join(dist, "index.html"), '<script type="module" src="/assets/index-a.js"></script>');
  await fs.writeFile(path.join(dist, "assets/index-a.js"), "a");
  await writeUiManifest({ outDir: dist, bundleFiles: ["index.html", "assets/index-a.js"], version: "1.0.0" });
  const app = express(); app.use("/ui", uiBundleRoutes({ distDir: dist, signingKey: key }));
  const server = app.listen(0);
  onTeardown(t, () => closeServer(server));
  const manifest = validateUiManifest(await (await fetch(`http://127.0.0.1:${server.address().port}/ui/manifest`)).json());
  const publicKey = crypto.createPublicKey({ key: Buffer.from(manifest.publicKey, "base64"), format: "der", type: "spki" });
  assert.equal(crypto.verify("sha256", Buffer.from(uiSignedPayload(manifest.files)), publicKey, Buffer.from(manifest.signature, "hex")), true);
  const tampered = manifest.files.map((file) => (file.path === "index.html" ? { ...file, sha256: hash("evil") } : file));
  assert.equal(crypto.verify("sha256", Buffer.from(uiSignedPayload(tampered)), publicKey, Buffer.from(manifest.signature, "hex")), false);
  assert.throws(() => validateUiManifest({ ...manifest, signature: "not hex" }), /signature/);
});

// The Android check itself (LiveUiSignature.java, plain Java), compiled and run against folders signed by the server.
const javac = spawnSync("javac", ["-version"]).status === 0;
test("the native check loads only a UI signed by the pinned key, with every file as signed", { skip: !javac && "javac absent" }, async (t) => {
  const dir = await tempDir(t, "ui-native-");
  const classes = path.join(dir, "classes");
  const harness = path.join(dir, "Check.java");
  await fs.writeFile(harness, `package com.getnoyau.app;
public class Check { public static void main(String[] args) {
  byte[] key = java.util.Base64.getDecoder().decode(args[1]);
  System.out.print(LiveUiSignature.verify(new java.io.File(args[0]), key) ? "ok" : "refused");
} }`);
  execFileSync("javac", ["-d", classes, path.join(root, "apps/mobile/android/app/src/main/java/com/getnoyau/app/LiveUiSignature.java"), harness]);
  const check = (folder, publicKey) => execFileSync("java", ["-cp", classes, "com.getnoyau.app.Check", folder, publicKey], { encoding: "utf8" });

  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const other = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const files = { "index.html": "<html>ok", "assets/index-a.js": "console.log(1)", "icons/a_b+c@2x.png": "png" };
  const make = async (name, key = privateKey) => { const folder = path.join(dir, name); const manifest = await signedFolder(folder, files, key); return { folder, manifest }; };
  const good = await make("good");
  assert.equal(check(good.folder, good.manifest.publicKey), "ok");

  const foreign = await make("foreign", other.privateKey);
  assert.equal(check(foreign.folder, good.manifest.publicKey), "refused", "signed by another key than the pinned one");
  const altered = await make("altered");
  await fs.writeFile(path.join(altered.folder, "assets/index-a.js"), "steal()");
  assert.equal(check(altered.folder, good.manifest.publicKey), "refused", "a file changed after the download");
  const grown = await make("grown");
  await fs.appendFile(path.join(grown.folder, "index.html"), "<script>steal()</script>");
  assert.equal(check(grown.folder, good.manifest.publicKey), "refused");
  const unsigned = await make("unsigned");
  await fs.rm(path.join(unsigned.folder, UI_SIGNATURE_FILE));
  assert.equal(check(unsigned.folder, good.manifest.publicKey), "refused");
  const relisted = await make("relisted");
  const text = await fs.readFile(path.join(relisted.folder, UI_SIGNATURE_FILE), "utf8");
  await fs.writeFile(path.join(relisted.folder, UI_SIGNATURE_FILE), text.replace(hash("console.log(1)"), hash("steal()")));
  await fs.writeFile(path.join(relisted.folder, "assets/index-a.js"), "steal()");
  assert.equal(check(relisted.folder, good.manifest.publicKey), "refused", "a file list edited without the key");
  const missing = await make("missing");
  await fs.rm(path.join(missing.folder, "icons"), { recursive: true });
  assert.equal(check(missing.folder, good.manifest.publicKey), "refused");
  assert.equal(check(good.folder, Buffer.from("garbage-key-garbage-key-garbage-key-garbage").toString("base64")), "refused");

  // A list naming a file outside the folder is refused even when signed.
  const escape = path.join(dir, "escape");
  await fs.mkdir(escape);
  await fs.writeFile(path.join(escape, "index.html"), "x");
  const payload = `noyau-ui-signature-v1\n../good/index.html\0${hash("<html>ok")}\0${Buffer.byteLength("<html>ok")}\nindex.html\0${hash("x")}\0${1}\n`;
  await fs.writeFile(path.join(escape, UI_SIGNATURE_FILE), `${crypto.sign("sha256", Buffer.from(payload), privateKey).toString("hex")}\n${payload}`);
  assert.equal(check(escape, good.manifest.publicKey), "refused");
});
