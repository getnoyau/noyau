// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import express from "express";
import { precompressDirectory, precompressedStatic } from "./http-compression.js";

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
