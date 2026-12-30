// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { promisify } from "node:util";
import { staticCachePolicy } from "./static-cache.js";

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

// Encodings the client takes, br first; an explicit q=0 refuses one.
export function acceptedEncodings(header) {
  const offered = new Map();
  for (const part of String(header || "").toLowerCase().split(",")) {
    const [name, ...params] = part.trim().split(";");
    const q = params.map((item) => item.trim()).find((item) => item.startsWith("q="));
    offered.set(name.trim(), q ? Number(q.slice(2)) : 1);
  }
  const allowed = (name) => (offered.get(name) ?? (offered.has("*") ? offered.get("*") : 0)) > 0;
  return ["br", "gzip"].filter(allowed);
}

function acceptedEncoding(header) {
  return acceptedEncodings(header)[0] || null;
}

function appendVary(response, field) {
  const current = String(response.getHeader("Vary") || "");
  if (!current.split(",").map((item) => item.trim().toLowerCase()).includes(field.toLowerCase())) response.setHeader("Vary", current ? `${current}, ${field}` : field);
}

function bodyTag(text) {
  return `"${crypto.createHash("sha1").update(text).digest("base64url")}"`;
}

// JSON API answers: ETag on the uncompressed body (304 before any compression work), then br/gzip off the main thread.
// A 500-agent /api/sessions is ~600 KB of repetitive JSON: ~12 KB on the wire.
export function compressJson({ minBytes = 1024 } = {}) {
  return (request, response, next) => {
    const json = response.json.bind(response);
    response.json = (value) => {
      // Noyau Connect's Worker encodes bodies itself from Content-Encoding: relayed answers stay plain.
      const encoding = request.noyauHome ? null : acceptedEncoding(request.headers["accept-encoding"]);
      if (response.getHeader("Content-Encoding")) return json(value);
      const text = JSON.stringify(value);
      if (text === undefined) return json(value);
      const status = response.statusCode;
      if (status >= 200 && status < 300 && !response.getHeader("ETag")) response.setHeader("ETag", bodyTag(text));
      if (status >= 200 && status < 300 && (request.method === "GET" || request.method === "HEAD") && request.fresh) {
        for (const header of ["Content-Type", "Content-Length"]) response.removeHeader(header);
        response.status(304).end();
        return response;
      }
      if (!encoding || Buffer.byteLength(text) < minBytes) return json(value);
      if (!response.getHeader("Content-Type")) response.setHeader("Content-Type", "application/json; charset=utf-8");
      appendVary(response, "Accept-Encoding");
      // Quality 5 compresses 600 KB in a few ms and still beats gzip -9.
      const work = encoding === "br" ? brotli(text, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: text.length } }) : gzip(text, { level: 6 });
      work.then((body) => {
        if (response.headersSent || response.destroyed) return;
        response.setHeader("Content-Encoding", encoding);
        response.setHeader("Content-Length", body.length);
        response.end(request.method === "HEAD" ? undefined : body);
      }, () => { if (!response.headersSent) json(value); });
      return response;
    };
    next();
  };
}

const COMPRESSIBLE = /\.(?:js|mjs|css|html|json|svg|txt|map|wasm|xml|webmanifest)$/i;
const PRECOMPRESS_MIN_BYTES = 1024;

// Build step: writes name.br and name.gz next to each text asset (kept files of older builds keep theirs).
export async function precompressDirectory(directory, { log = () => {} } = {}) {
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (COMPRESSIBLE.test(entry.name) && fs.statSync(file).size >= PRECOMPRESS_MIN_BYTES) files.push(file);
    }
  };
  walk(directory);
  let saved = 0;
  // A few at a time: libuv's pool has four threads and brotli 11 holds one per file.
  const queue = [...files];
  const worker = async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      const stat = fs.statSync(file);
      const fresh = (target) => fs.existsSync(target) && fs.statSync(target).mtimeMs >= stat.mtimeMs;
      if (fresh(`${file}.br`) && fresh(`${file}.gz`)) continue;
      const source = fs.readFileSync(file);
      const [br, gz] = await Promise.all([
        brotli(source, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: source.length } }),
        gzip(source, { level: 9 }),
      ]);
      // Never ship a compressed copy that is not smaller.
      if (br.length < source.length) fs.writeFileSync(`${file}.br`, br);
      if (gz.length < source.length) fs.writeFileSync(`${file}.gz`, gz);
      saved += source.length - Math.min(br.length, source.length);
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  log(`precompressed ${files.length} files, ${Math.round(saved / 1024)} KiB saved with br`);
  return files.length;
}

const TYPES = { ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".html": "text/html; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8", ".map": "application/json; charset=utf-8", ".wasm": "application/wasm", ".xml": "application/xml; charset=utf-8", ".webmanifest": "application/manifest+json; charset=utf-8" };

/** The build manifest names the exact version: 404 for its file and its compressed copies, however the path is written. */
export function hideBuildManifest(request, response, next) {
  let pathname;
  try { pathname = path.posix.normalize(decodeURIComponent(request.path)); } catch { return next(); }
  return /^\/+ui-manifest\.json(?:\.br|\.gz)?$/i.test(pathname) ? response.status(404).end() : next();
}

// Serves dist/x.js.br or .gz when the browser accepts it; anything else falls through to express.static.
export function precompressedStatic(root) {
  const base = path.resolve(root);
  const exists = new Map();
  const has = (file) => {
    const known = exists.get(file);
    if (known && Date.now() - known.at < 10_000) return known.value;
    const value = fs.existsSync(file);
    exists.set(file, { value, at: Date.now() });
    if (exists.size > 5000) exists.delete(exists.keys().next().value);
    return value;
  };
  return (request, response, next) => {
    if ((request.method !== "GET" && request.method !== "HEAD") || request.noyauHome) return next();
    let pathname;
    try { pathname = decodeURIComponent(request.path); } catch { return next(); }
    const extension = path.extname(pathname).toLowerCase();
    if (!TYPES[extension] || pathname.includes("\0")) return next();
    const file = path.resolve(base, `.${pathname}`);
    const relative = path.relative(base, file);
    // Same rules as express.static: nothing outside dist, no dotfiles.
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative) || relative.split(path.sep).some((part) => part.startsWith("."))) return next();
    appendVary(response, "Accept-Encoding");
    const suffix = (name) => (name === "br" ? "br" : "gz");
    const choice = acceptedEncodings(request.headers["accept-encoding"]).find((name) => has(file) && has(`${file}.${suffix(name)}`));
    if (!choice) return next();
    const policy = staticCachePolicy(file);
    // root keeps send's dotfile check on the relative part only (worktrees live under a hidden folder).
    response.sendFile(`${relative}.${suffix(choice)}`, { root: base, headers: { "Content-Type": TYPES[extension], "Content-Encoding": choice, ...(policy ? { "Cache-Control": policy } : {}) } }, (error) => { if (error && !response.headersSent) next(); });
  };
}
