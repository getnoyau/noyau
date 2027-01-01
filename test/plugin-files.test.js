// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import express from "express";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { PluginFiles } from "../apps/server/plugins/files.js";
import { pluginRoutes } from "../apps/server/plugins/routes.js";
import { PluginService } from "../apps/server/plugins/service.js";
import { closeServer, onTeardown, removeTempDir } from "../apps/server/test-support/teardown.js";

async function tempDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-plugin-files-"));
  onTeardown(t, () => removeTempDir(dir));
  return dir;
}

const padded = (...parts) => Buffer.concat([Buffer.concat(parts.map((part) => Buffer.from(part, "latin1"))), Buffer.alloc(80)]);
const PNG = padded("\x89PNG\r\n\x1a\n");

test("device files: one account of one plugin, one hour, gone after a restart", async (t) => {
  const dir = path.join(await tempDir(t), "uploads");
  let now = 1_000;
  const files = new PluginFiles({ dir, clock: () => now });
  const { id } = await files.receive("demo", "lea", Readable.from([PNG]), { name: "cat.jpg" });
  assert.deepEqual(files.describe(files.get("demo", "lea", id)), { id, name: "cat.png", type: "image/png", size: PNG.length });
  assert.equal(files.get("demo", "max", id), null);
  assert.equal(files.get("other", "lea", id), null);
  assert.equal(files.get("demo", null, id), null);
  assert.equal(await files.delete("demo", "max", id), false);
  now += 60 * 60_000;
  assert.equal(files.get("demo", "lea", id), null);
  await files.sweep();
  assert.deepEqual(await fs.readdir(dir), []);
  await files.receive("demo", "lea", Readable.from([PNG]));
  await files.purge("demo");
  assert.deepEqual(await fs.readdir(dir), []);
  await files.receive("demo", "lea", Readable.from([PNG]));
  await new PluginFiles({ dir }).load();
  await assert.rejects(fs.readdir(dir), { code: "ENOENT" });
});

// --- The whole way, with a real worker: page, Noyau, plugin, remote host ---

const PLUGIN = `export default { routes: {
  "POST /send": async ({ body }, ctx) => {
    const reply = await ctx.fetch(body.url, { method: "PUT", file: body.file, headers: body.headers || {} });
    return { file: await ctx.files.get(body.file), status: reply.status, text: await reply.text() };
  },
  "POST /bytes": async ({ body }, ctx) => {
    const bytes = new Uint8Array(body.size).fill(0xfe);
    const reply = await ctx.fetch("https://cdn.example/raw", { method: "POST", body: body.blob ? new Blob([bytes]) : bytes.subarray(1) });
    return { status: reply.status };
  },
  "POST /form": async ({ body }, ctx) => {
    const reply = await ctx.fetch(body.url, { file: body.file, form: body.form, headers: { "content-type": "text/plain", authorization: "Bearer t" } });
    return { status: reply.status };
  },
  "POST /delete": async ({ body }, ctx) => ({ deleted: await ctx.files.delete(body.file), after: await ctx.files.get(body.file) }),
} };`;

async function installed(t, { permissions = ["files:device", "network:cdn.example"], pinnedFetch } = {}) {
  const dir = await tempDir(t);
  const source = path.join(dir, "source");
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, "noyau-plugin.json"), JSON.stringify({ manifestVersion: 1, id: "demo", name: "Demo", version: "1.0.0", description: "Sends files.", author: { name: "Test" }, license: "MIT", noyau: ">=0.1.0", permissions, server: "server.js", contributes: {} }));
  await fs.writeFile(path.join(source, "server.js"), PLUGIN);
  const sent = [];
  const service = new PluginService({
    pluginsDir: path.join(dir, "none"), dataDir: path.join(dir, "data"), version: "1.0.0", lookup: async () => [{ address: "93.184.216.34" }],
    pinnedFetch: pinnedFetch || (async (url, { headers, body, method }) => {
      const chunks = [];
      for await (const chunk of typeof body?.pipe === "function" ? body : [body]) chunks.push(chunk);
      sent.push({ url: String(url), method, headers, body: Buffer.concat(chunks) });
      return url.pathname === "/moved" ? new Response(null, { status: 307, headers: { location: "/final" } }) : new Response("stored", { status: 200 });
    }),
  });
  onTeardown(t, () => service.stopAll());
  await service.load();
  await service.confirm((await service.stage({ kind: "folder", path: source })).token, { accepted: permissions });
  await service.update("demo", { enabled: true, availability: "members" });
  const app = express();
  app.use((request, _response, next) => { request.profile = { id: request.get("x-noyau-profile") }; next(); });
  app.use("/api/plugins", express.json(), pluginRoutes({ service, isAdmin: () => false }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  onTeardown(t, () => closeServer(server));
  const base = `http://127.0.0.1:${server.address().port}/api/plugins/demo`;
  const upload = (body, { as = "lea", type = "application/octet-stream" } = {}) => fetch(`${base}/files?name=${encodeURIComponent("my photo.png")}`, { method: "POST", headers: { "content-type": type, "x-noyau-profile": as }, body });
  const call = async (route, body, as = "lea") => { const reply = await fetch(`${base}/routes${route}`, { method: "POST", headers: { "content-type": "application/json", "x-noyau-profile": as }, body: JSON.stringify(body) }); return { status: reply.status, body: await reply.json() }; };
  return { upload, call, sent, service };
}

test("device files: refused without the permission, for another type, or for another body", async (t) => {
  const { upload } = await installed(t);
  const refused = await upload("<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'></svg>".padEnd(200));
  assert.deepEqual([refused.status, (await refused.json()).error], [415, "Choose a JPEG, PNG, WebP or GIF image, or an MP4, MOV or WebM video."]);
  assert.equal((await upload("{}", { type: "application/json" })).status, 415);
  const bare = await installed(t, { permissions: ["network:cdn.example"] });
  assert.equal((await bare.upload(PNG)).status, 403);
});
