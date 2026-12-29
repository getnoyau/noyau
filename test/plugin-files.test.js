// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import express from "express";
import { once } from "node:events";
import fs from "node:fs/promises";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { deviceFileName, PluginFiles, sniffMedia } from "../apps/server/plugins/files.js";
import { pluginRoutes } from "../apps/server/plugins/routes.js";
import { PluginRuntime } from "../apps/server/plugins/runtime.js";
import { PluginService } from "../apps/server/plugins/service.js";
import { pinnedHttpsRequest } from "../apps/server/public-url-fetch.js";
import { closeServer, onTeardown, removeTempDir } from "../apps/server/test-support/teardown.js";
import { uploadFile } from "../apps/web/src/plugins/bridge.js";
import { testPlugin } from "../packages/plugin-sdk/index.js";

async function tempDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-plugin-files-"));
  onTeardown(t, () => removeTempDir(dir));
  return dir;
}

const padded = (...parts) => Buffer.concat([Buffer.concat(parts.map((part) => Buffer.from(part, "latin1"))), Buffer.alloc(80)]);
const PNG = padded("\x89PNG\r\n\x1a\n");
const ftyp = (brand) => padded("\x00\x00\x00\x18", "ftyp", brand);
const MP4 = ftyp("isom");
// A stream of `size` bytes that starts like the given file, without ever holding it in memory.
function* big(head, size) {
  yield head;
  const block = Buffer.alloc(1_000_000);
  for (let sent = head.length; sent < size; sent += block.length) yield block.subarray(0, Math.min(block.length, size - sent));
}

test("device files: the type comes from the bytes, and only photos and videos pass", () => {
  const cases = [
    [PNG, "image/png"], [padded("\xff\xd8\xff\xe0"), "image/jpeg"], [padded("GIF89a"), "image/gif"], [padded("RIFF\x00\x00\x00\x00WEBP"), "image/webp"],
    [MP4, "video/mp4"], [ftyp("mp42"), "video/mp4"], [ftyp("qt  "), "video/quicktime"], [padded("\x1a\x45\xdf\xa3\x9f\x42\x82\x84webm"), "video/webm"],
    [ftyp("heic"), null], [ftyp("avif"), null], [ftyp("M4A "), null], [padded("\x1a\x45\xdf\xa3\x42\x82\x88matroska"), null],
    [padded("<svg xmlns="), null], [padded("<!doctype html>"), null], [padded("%PDF-1.7"), null], [padded("MZ"), null],
  ];
  for (const [bytes, type] of cases) assert.equal(sniffMedia(bytes), type, bytes.toString("latin1", 0, 16));
  assert.equal(deviceFileName("../../Été à la plage.HEIC", "image/jpeg"), "Ete a la plage.jpg");
  assert.equal(deviceFileName("a\r\nX-Evil: 1.png", "image/png"), "aX-Evil 1.png");
  assert.equal(deviceFileName("", "video/mp4"), "file.mp4");
});

test("device files: 20 MB for an image, 100 MB for a video, nothing left behind after a refusal", async (t) => {
  const dir = path.join(await tempDir(t), "uploads");
  const files = new PluginFiles({ dir });
  const send = (head, size, options) => files.receive("demo", "lea", Readable.from(big(head, size)), options);
  assert.equal((await send(PNG, 20_000_000)).size, 20_000_000);
  await assert.rejects(send(PNG, 20_000_001), { statusCode: 413, message: "This image is too large (at most 20 MB)." });
  assert.equal((await send(MP4, 100_000_000)).size, 100_000_000);
  await assert.rejects(send(MP4, 100_000_001), { statusCode: 413, message: "This video is too large (at most 100 MB)." });
  await assert.rejects(send(MP4, 10, { length: 100_000_001 }), { statusCode: 413 });
  await assert.rejects(send(Buffer.from("plain text, long enough to be read as a head"), 10), { statusCode: 415 });
  await assert.rejects(send(Buffer.alloc(0), 0), { statusCode: 415 });
  assert.equal((await fs.readdir(dir)).length, 2);
  // 120 MB are kept and 200 MB announced: one more video passes 400 MB for this account, not for another one.
  const open = [new Readable({ read() {} }), new Readable({ read() {} })];
  const waiting = open.map((stream) => files.receive("demo", "lea", stream, { length: 100_000_000 }));
  await assert.rejects(files.receive("demo", "lea", Readable.from([MP4]), { length: 100_000_000 }), { code: "files-full" });
  assert.equal((await files.receive("demo", "max", Readable.from([MP4]), { length: MP4.length })).type, "video/mp4");
  for (const stream of open) { stream.push(MP4); stream.push(null); }
  await Promise.all(waiting);
  assert.equal((await files.receive("demo", "lea", Readable.from([MP4]), { length: 100_000_000 })).type, "video/mp4");
});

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

test("device files: a picked file reaches a permitted host byte for byte, and only for its owner", async (t) => {
  const { upload, call, sent } = await installed(t);
  const reply = await upload(PNG);
  assert.equal(reply.status, 200);
  const { file } = await reply.json();
  assert.deepEqual({ ...file, id: null }, { id: null, name: "my photo.png", type: "image/png", size: PNG.length });

  const done = await call("/send", { url: "https://cdn.example/put", file: file.id });
  assert.deepEqual(done.body, { file, status: 200, text: "stored" });
  assert.equal(sent[0].method, "PUT");
  assert.equal(sent[0].headers["content-length"], String(PNG.length));
  assert.equal(sent[0].headers["content-type"], "image/png");
  assert.ok(sent[0].body.equals(PNG));

  // A redirect sends the whole file again.
  await call("/send", { url: "https://cdn.example/moved", file: file.id });
  assert.deepEqual(sent.slice(1).map(({ url, body }) => [url, body.equals(PNG)]), [["https://cdn.example/moved", true], ["https://cdn.example/final", true]]);

  assert.match((await call("/send", { url: "https://evil.example/put", file: file.id })).body.error, /not in the plugin permissions/);
  assert.match((await call("/send", { url: "https://cdn.example/put", file: file.id }, "max")).body.error, /no longer available/);
  assert.equal(sent.length, 3);
  assert.deepEqual((await call("/delete", { file: file.id })).body, { deleted: true, after: null });
  assert.match((await call("/send", { url: "https://cdn.example/put", file: file.id })).body.error, /no longer available/);
});

test("ctx.fetch with a form: the file goes as one part, after the fields, under a name chosen by Noyau", async (t) => {
  const { upload, call, sent } = await installed(t);
  const { file } = await (await upload(PNG)).json();
  const form = { name: "source", fields: { published: false, caption: "Two\r\nlines, \"quoted\"" } };
  assert.equal((await call("/form", { url: "https://cdn.example/moved", file: file.id, form })).body.status, 200);
  assert.equal(sent.length, 2, "a redirect sends the whole form again");
  const [{ method, headers, body }] = sent;
  assert.deepEqual([method, headers.authorization, headers["content-length"]], ["POST", "Bearer t", String(body.length)]);
  assert.match(headers["content-type"], /^multipart\/form-data; boundary=noyau-[0-9a-f]{36}$/);
  const read = await new Response(body, { headers: { "content-type": headers["content-type"] } }).formData();
  assert.deepEqual([read.get("published"), read.get("caption")], ["false", form.fields.caption]);
  const part = read.get("source");
  assert.deepEqual([part.name, part.type], ["file.png", "image/png"]);
  assert.ok(Buffer.from(await part.arrayBuffer()).equals(PNG));

  for (const wrong of [{ name: 'a"; filename="x' }, { fields: { "a\r\nX-Evil": "1" } }, { fields: { a: { deep: 1 } } }, { fields: { a: "x".repeat(100_001) } }, { fields: Object.fromEntries(Array.from({ length: 21 }, (_, index) => [`f${index}`, "1"])) }]) {
    assert.match((await call("/form", { url: "https://cdn.example/put", file: file.id, form: wrong })).body.error, /A form/);
  }
  assert.match((await call("/form", { url: "https://cdn.example/put", form })).body.error, /goes with a device file/);
  assert.equal(sent.length, 2);
});

test("ctx.fetch: bytes made by the plugin keep every value, 5 MB at most", async (t) => {
  const { call, sent } = await installed(t);
  assert.equal((await call("/bytes", { size: 1000 })).body.status, 200);
  assert.deepEqual([sent[0].body.length, new Set(sent[0].body)], [999, new Set([0xfe])]);
  assert.equal((await call("/bytes", { size: 5 * 1024 * 1024, blob: true })).body.status, 200);
  assert.equal(sent[1].body.length, 5 * 1024 * 1024);
  assert.match((await call("/bytes", { size: 5 * 1024 * 1024 + 1, blob: true })).body.error, /at most 5 MB/);
});

test("device files: refused without the permission, for another type, or for another body", async (t) => {
  const { upload } = await installed(t);
  const refused = await upload("<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'></svg>".padEnd(200));
  assert.deepEqual([refused.status, (await refused.json()).error], [415, "Choose a JPEG, PNG, WebP or GIF image, or an MP4, MOV or WebM video."]);
  assert.equal((await upload("{}", { type: "application/json" })).status, 415);
  const bare = await installed(t, { permissions: ["network:cdn.example"] });
  assert.equal((await bare.upload(PNG)).status, 403);
});

test("route time limit: it stops while Noyau sends a file, and only then", async (t) => {
  const dir = await tempDir(t);
  await fs.writeFile(path.join(dir, "index.mjs"), `export default { routes: {
    "POST /file": async (_request, ctx) => { await ctx.fetch("https://cdn.example/", { file: "one" }); return "sent"; },
    "POST /after": async (_request, ctx) => { await ctx.fetch("https://cdn.example/", { file: "one" }); await new Promise((resolve) => setTimeout(resolve, 1500)); return "late"; },
    "POST /text": async (_request, ctx) => { await ctx.fetch("https://cdn.example/", { body: "x" }); return "sent"; },
  } };`);
  const post = async (route) => {
    const runtime = new PluginRuntime({ timeouts: { route: 400, init: 10_000 }, handle: () => new Promise((resolve) => setTimeout(resolve, 900, { status: 200, headers: {}, body: "" })) });
    onTeardown(t, () => runtime.stopAll());
    return runtime.invoke({ id: "demo", version: "1.0.0", codeDir: dir, entry: path.join(dir, "index.mjs") }, "route", null, { method: "POST", path: route }, { profileId: "lea" });
  };
  await Promise.all([
    post("/file").then(({ body }) => assert.equal(body, "sent")),
    assert.rejects(post("/after"), { code: "plugin-timeout" }),
    assert.rejects(post("/text"), { code: "plugin-timeout" }),
  ]);
});

test("pinnedHttpsRequest: streams a file, and keeps an answer given before the end of it", async (t) => {
  const dir = await tempDir(t);
  const key = path.join(dir, "key.pem"), cert = path.join(dir, "cert.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=upload.invalid", "-addext", "subjectAltName=DNS:upload.invalid"], { stdio: "ignore" });
  const ca = await fs.readFile(cert);
  const server = https.createServer({ key: await fs.readFile(key), cert: ca }, async (request, response) => {
    // Answers and reads nothing more; closing here would reset the connection and could drop the answer itself.
    if (request.url === "/refuse") return request.socket.write("HTTP/1.1 403 Forbidden\r\ncontent-length: 7\r\n\r\nexpired");
    if (request.url === "/cut") { response.writeHead(200, { "content-length": "100" }).write("half"); return setTimeout(() => request.socket.destroy(), 20); }
    if (request.url === "/odd") return request.socket.write("HTTP/1.1 999 Denied\r\ncontent-length: 0\r\n\r\n");
    let size = 0;
    for await (const chunk of request) size += chunk.length;
    response.end(`${size} ${request.headers["content-length"]}`);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTeardown(t, () => closeServer(server));
  const size = 8_000_000;
  const put = (route, body) => pinnedHttpsRequest(`https://upload.invalid:${server.address().port}${route}`, { address: "127.0.0.1", ca, method: "PUT", headers: { "content-length": String(size) }, body });
  assert.equal(await (await put("/", Readable.from(big(MP4, size)))).text(), `${size} ${size}`);
  const early = Readable.from(big(MP4, size));
  const stopped = once(early, "close", { signal: AbortSignal.timeout(5000) });
  const reply = await put("/refuse", early);
  assert.deepEqual([reply.status, await reply.text()], [403, "expired"]);
  await stopped; // the rest of the file is not read
  await assert.rejects(put("/cut", Readable.from(big(MP4, size))), "a cut answer is not an answer");
  const broken = new Readable({ read() { this.destroy(new Error("disk")); } });
  await assert.rejects(put("/", broken), /disk/);
  await assert.rejects(put("/odd"), { status: 999 }, "a code Response refuses rejects instead of stopping the server");
});

test("noyau:upload: permission, a real file, and the limits before anything is sent", () => {
  const plugin = { id: "demo", permissions: ["files:device"] };
  const photo = new File([PNG], "été 1.png", { type: "image/png" });
  assert.deepEqual(uploadFile(plugin, { file: photo }), { path: "/api/plugins/demo/files?name=%C3%A9t%C3%A9%201.png", file: photo });
  assert.throws(() => uploadFile({ id: "demo", permissions: [] }, { file: photo }), /files:device/);
  for (const file of [null, "text", { size: 4 }, new File([], "empty.png")]) assert.throws(() => uploadFile(plugin, { file }), /Choose a photo/);
  assert.throws(() => uploadFile(plugin, { file: new File([Buffer.alloc(20_000_001)], "big.png", { type: "image/png" }) }), /at most 20 MB/);
});

test("plugin SDK: the test bench holds device files per account", async () => {
  const definition = { routes: { "GET /file/:id": async ({ params }, ctx) => ({ file: await ctx.files.get(params.id) }), "POST /send/:id": async ({ params }, ctx) => ({ status: (await ctx.fetch("https://cdn.example/", { file: params.id })).status }) } };
  const bench = testPlugin(definition, { permissions: ["files:device", "network:cdn.example"], files: [{ id: "one", name: "a.png", type: "image/png", size: 3 }], fetch: async () => new Response("ok") });
  assert.deepEqual((await bench.route("GET", "/file/one")).body.file, { id: "one", name: "a.png", type: "image/png", size: 3 });
  assert.equal((await bench.route("GET", "/file/one", { as: "other" })).body.file, null);
  assert.equal((await bench.route("POST", "/send/one")).body.status, 200);
  await assert.rejects(bench.route("POST", "/send/two"), /no longer available/);
  await assert.rejects(testPlugin(definition).route("GET", "/file/one"), /files:device/);
});
