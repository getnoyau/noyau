// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import express from "express";
import { acceptedEncodings, compressJson, hideBuildManifest, precompressDirectory, precompressedStatic } from "./http-compression.js";

async function serve(app) {
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, close: () => new Promise((resolve) => server.close(resolve)) };
}

// fetch decodes bodies itself: read the raw wire through node:http instead.
import http from "node:http";
function raw(url, headers = {}) {
  return new Promise((resolve, reject) => {
    http.get(url, { headers }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
    }).on("error", reject);
  });
}

test("acceptedEncodings prefers br, honours q=0 and wildcards", () => {
  assert.deepEqual(acceptedEncodings("gzip, deflate, br"), ["br", "gzip"]);
  assert.deepEqual(acceptedEncodings("gzip;q=1, br;q=0"), ["gzip"]);
  assert.deepEqual(acceptedEncodings("identity"), []);
  assert.deepEqual(acceptedEncodings("*"), ["br", "gzip"]);
  assert.deepEqual(acceptedEncodings(""), []);
});

test("compressJson compresses large answers, keeps small ones and answers 304 on a matching ETag", async () => {
  const app = express();
  app.use(compressJson());
  const big = { items: Array.from({ length: 500 }, (_, i) => ({ id: `agent-${i}`, name: `Agent ${i}` })) };
  app.get("/big", (request, response) => response.json(big));
  app.get("/small", (request, response) => response.json({ ok: true }));
  app.get("/error", (request, response) => response.status(500).json({ error: "x".repeat(4000) }));
  const { base, close } = await serve(app);
  try {
    const br = await raw(`${base}/big`, { "accept-encoding": "gzip, br" });
    assert.equal(br.headers["content-encoding"], "br");
    assert.match(br.headers.vary, /Accept-Encoding/);
    assert.deepEqual(JSON.parse(zlib.brotliDecompressSync(br.body)), big);
    assert.ok(br.body.length < JSON.stringify(big).length / 5);
    const gz = await raw(`${base}/big`, { "accept-encoding": "gzip" });
    assert.equal(gz.headers["content-encoding"], "gzip");
    assert.deepEqual(JSON.parse(zlib.gunzipSync(gz.body)), big);
    assert.equal(gz.headers.etag, br.headers.etag, "the tag describes the JSON, not its encoding");
    const plain = await raw(`${base}/big`);
    assert.equal(plain.headers["content-encoding"], undefined);
    assert.deepEqual(JSON.parse(plain.body), big);
    const again = await raw(`${base}/big`, { "accept-encoding": "br", "if-none-match": br.headers.etag });
    assert.equal(again.status, 304);
    assert.equal(again.body.length, 0);
    const small = await raw(`${base}/small`, { "accept-encoding": "br" });
    assert.equal(small.headers["content-encoding"], undefined);
    assert.deepEqual(JSON.parse(small.body), { ok: true });
    const error = await raw(`${base}/error`, { "accept-encoding": "br", "if-none-match": "*" });
    assert.equal(error.status, 500);
    assert.equal(JSON.parse(zlib.brotliDecompressSync(error.body)).error.length, 4000);
  } finally { await close(); }
});

test("precompressed assets are served with the original type and stay inside the root", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-precompress-"));
  try {
    const dist = path.join(dir, "dist");
    fs.mkdirSync(path.join(dist, "assets"), { recursive: true });
    const source = `export const value = ${JSON.stringify("x".repeat(5000))};\n`;
    fs.writeFileSync(path.join(dist, "assets", "app.js"), source);
    fs.writeFileSync(path.join(dist, "assets", "tiny.js"), "1");
    fs.writeFileSync(path.join(dir, "secret.json"), JSON.stringify({ secret: "y".repeat(4000) }));
    fs.writeFileSync(path.join(dir, "secret.json.br"), zlib.brotliCompressSync("{}"));
    assert.equal(await precompressDirectory(dist), 1);
    assert.ok(fs.existsSync(path.join(dist, "assets", "app.js.br")) && fs.existsSync(path.join(dist, "assets", "app.js.gz")));
    assert.ok(!fs.existsSync(path.join(dist, "assets", "tiny.js.br")));
    const app = express();
    app.use(precompressedStatic(dist));
    app.use(express.static(dist));
    app.use((request, response) => response.status(404).end());
    const { base, close } = await serve(app);
    try {
      const br = await raw(`${base}/assets/app.js`, { "accept-encoding": "gzip, br" });
      assert.equal(br.status, 200);
      assert.equal(br.headers["content-encoding"], "br");
      assert.match(br.headers["content-type"], /javascript/);
      assert.match(br.headers["cache-control"], /immutable/);
      assert.equal(zlib.brotliDecompressSync(br.body).toString(), source);
      const gz = await raw(`${base}/assets/app.js`, { "accept-encoding": "gzip" });
      assert.equal(zlib.gunzipSync(gz.body).toString(), source);
      const plain = await raw(`${base}/assets/app.js`);
      assert.equal(plain.headers["content-encoding"], undefined);
      assert.equal(plain.body.toString(), source);
      const escape = await raw(`${base}/assets/..%2F..%2Fsecret.json`, { "accept-encoding": "br" });
      assert.notEqual(escape.headers["content-encoding"], "br");
      assert.equal(escape.status, 404);
    } finally { await close(); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("the build manifest is hidden however its path is written, other files are not", () => {
  const status = (pathname) => { let code = 200; hideBuildManifest({ path: pathname }, { status: (value) => { code = value; return { end() {} }; } }, () => {}); return code; };
  for (const pathname of ["/ui-manifest.json", "/ui-manifest.json.br", "//ui-manifest.json", "/UI-manifest.json.gz", "/%75i-manifest.json", "/assets/%2e%2e/ui-manifest.json"]) assert.equal(status(pathname), 404, pathname);
  for (const pathname of ["/manifest.webmanifest", "/api/mobile/ui/manifest", "/assets/ui-manifest.json", "/%"]) assert.equal(status(pathname), 200, pathname);
});
