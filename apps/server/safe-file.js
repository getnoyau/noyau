// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import { constants, existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream";
import { swallow } from "./observability.js";

const inside = (root, file) => {
  const rel = path.relative(root, file);
  return Boolean(rel) && !rel.startsWith("..") && !path.isAbsolute(rel);
};

// The descriptor must be a regular file, the same as its real path, and under an allowed root.
async function verifyConfined(handle, file, roots, { singleLink = false } = {}) {
  const stat = await handle.stat();
  if (!stat.isFile()) throw new Error("not a file");
  // A hard link planted by a member would let the server write a host file through a confined name.
  if (singleLink && stat.nlink > 1) throw new Error("hard link");
  const real = await fs.realpath(file);
  const again = await fs.stat(real);
  if (again.dev !== stat.dev || again.ino !== stat.ino) throw new Error("swapped");
  const realRoots = await Promise.all(roots.map((root) => fs.realpath(root).catch(() => null)));
  if (!realRoots.some((root) => root && inside(root, real))) throw new Error("outside");
  return stat;
}

// O_NONBLOCK: a FIFO planted in place of a file must not hang the request on open.
const NOFOLLOW = (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

// Opens without following links (O_NOFOLLOW), then checks on the descriptor that it is that file, under an allowed root:
// a link planted between the check and the read (TOCTOU) no longer makes anything else read. Returns { handle, stat } or null.
export async function openConfined(file, roots, options = {}) {
  const handle = await fs.open(file, constants.O_RDONLY | NOFOLLOW).catch(() => null);
  if (!handle) return null;
  try {
    return { handle, stat: await verifyConfined(handle, file, roots, options) };
  } catch {
    await handle.close().catch(() => {});
    return null;
  }
}

// Empties a file through a descriptor checked like openConfined. "missing" when it is not there, "refused" when it is not
// a plain file under an allowed root; any other error (permissions) is thrown.
export async function truncateConfined(file, roots) {
  let handle;
  try {
    handle = await fs.open(file, constants.O_WRONLY | NOFOLLOW);
  } catch (error) {
    if (error.code === "ENOENT") return "missing";
    if (["ELOOP", "EMLINK", "ENXIO", "EISDIR", "ENOTDIR"].includes(error.code)) return "refused";
    throw error;
  }
  try {
    if (!await verifyConfined(handle, file, roots, { singleLink: true }).catch(() => null)) return "refused";
    await handle.truncate(0);
    return "emptied";
  } finally { await handle.close().catch(() => {}); }
}

// Creates the missing folders of `relative` under `root`, never through a link. false when something else is in the way.
async function ensureConfinedDir(root, relative) {
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  let dir = root;
  for (const part of relative.split(path.sep).filter((item) => item && item !== ".")) {
    if (part === "..") return false;
    dir = path.join(dir, part);
    await fs.mkdir(dir, { mode: 0o700 }).catch((error) => { if (error.code !== "EEXIST") throw error; });
    if (!(await fs.lstat(dir)).isDirectory()) return false;
  }
  return true;
}

// Copies a file between two folders an agent may write: neither side follows a link out of its root. false if refused.
export async function copyConfined(source, sourceRoot, target, targetRoot) {
  const opened = await openConfined(source, [sourceRoot]);
  if (!opened) return false;
  try {
    if (!await ensureConfinedDir(targetRoot, path.relative(targetRoot, path.dirname(target)))) return false;
    return await writeConfined(target, [targetRoot], opened.handle.createReadStream({ autoClose: false }), { mode: opened.stat.mode & 0o777 });
  } finally { await opened.handle.close().catch(() => {}); }
}

// Files under `dir` whose name matches, without entering linked folders. A missing folder is empty; other errors are thrown.
export async function listPlainFiles(dir, match, { io = fs } = {}) {
  const entries = await io.readdir(dir, { withFileTypes: true }).catch((error) => { if (error.code === "ENOENT") return []; throw error; });
  const found = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...await listPlainFiles(full, match, { io }));
    else if (match(entry.name)) found.push(full);
  }
  return found;
}

// Test seam for the creation race: runs between the parent check and the create (never set in production).
export const writeRaceHooks = { afterParentCheck: null };

const sameNode = (a, b) => Boolean(a && b) && a.dev === b.dev && a.ino === b.ino;
const insideAny = (realRoots, dir) => realRoots.some((root) => root && (root === dir || inside(root, dir)));
// Linux: /proc/self/fd/<dir fd>/<name> resolves through the opened directory itself, like openat(2), whatever is renamed meanwhile.
const PINNED_DIRS = process.platform === "linux" && existsSync("/proc/self/fd");

const EXISTS = Symbol("exists");

// Removes the file this call created when a check failed after the create, but only while the name still points at it.
async function removeCreated(at, stat) {
  const now = await fs.lstat(at).catch(() => null);
  if (stat && sameNode(now, stat)) await fs.unlink(at).catch(swallow("safe-file.unlink", { ignore: ["ENOENT"] }));
}

// Creates `name` with O_EXCL|O_NOFOLLOW inside the checked parent. On Linux the parent is held open and the file created
// through that descriptor, so a parent swapped for a link never moves the create outside; elsewhere the parent inode is
// rechecked after the open. Returns { handle, at, confirm, release }, EXISTS when the name appeared meanwhile, or null.
async function createInParent(file, realRoots, mode) {
  const parent = await fs.realpath(path.dirname(file)).catch(() => null);
  if (!parent || !insideAny(realRoots, parent)) return null;
  const name = path.basename(file);
  const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW;
  if (PINNED_DIRS) {
    const dir = await fs.open(parent, constants.O_RDONLY | (constants.O_DIRECTORY ?? 0) | (constants.O_NOFOLLOW ?? 0)).catch(() => null);
    if (!dir) return null;
    const pinned = `/proc/self/fd/${dir.fd}`;
    const stillInside = async () => insideAny(realRoots, await fs.realpath(pinned).catch(() => ""));
    const release = () => dir.close().catch(() => {});
    if (!(await stillInside())) { await release(); return null; }
    await writeRaceHooks.afterParentCheck?.(file);
    const handle = await fs.open(path.join(pinned, name), flags, mode).catch((error) => (error.code === "EEXIST" ? EXISTS : null));
    if (!handle || handle === EXISTS) { await release(); return handle; }
    return { handle, at: path.join(pinned, name), confirm: stillInside, release };
  }
  const parentStat = await fs.stat(parent).catch(() => null);
  if (!parentStat?.isDirectory()) return null;
  await writeRaceHooks.afterParentCheck?.(file);
  const handle = await fs.open(file, flags, mode).catch((error) => (error.code === "EEXIST" ? EXISTS : null));
  if (!handle || handle === EXISTS) return handle;
  return { handle, at: file, confirm: async () => sameNode(await fs.stat(path.dirname(file)).catch(() => null), parentStat), release: async () => {} };
}

// Writes through a descriptor checked like openConfined; an existing file is truncated only once verified. false if refused.
// A file created here and refused by a later check is removed, wherever its parent has moved.
export async function writeConfined(file, roots, data, { mode = 0o644 } = {}) {
  /** @type {any} */
  let handle = await fs.open(file, constants.O_WRONLY | NOFOLLOW).catch((error) => (error.code === "ENOENT" ? null : false));
  if (handle === false) return false;
  /** @type {any} */
  let created = null;
  if (!handle) {
    // Checked before creating too, so a linked parent does not leave even an empty file outside.
    const realRoots = await Promise.all(roots.map((root) => fs.realpath(root).catch(() => null)));
    created = await createInParent(file, realRoots, mode);
    if (!created) return false;
    if (created === EXISTS) {
      // Another writer (or a planted link) took the name: treat it as an existing file, fully checked below.
      created = null;
      handle = await fs.open(file, constants.O_WRONLY | NOFOLLOW).catch(() => null);
      if (!handle) return false;
    } else handle = created.handle;
  }
  let stat = null;
  try {
    stat = await handle.stat();
    if (created && !(await created.confirm())) throw new Error("parent moved");
    await verifyConfined(handle, file, roots, { singleLink: true });
  } catch {
    await handle.close().catch(() => {});
    if (created) { await removeCreated(created.at, stat); await created.release(); }
    return false;
  }
  try {
    await handle.truncate(0);
    await handle.writeFile(data);
    return true;
  } finally {
    await handle.close().catch(() => {});
    await created?.release();
  }
}

// Source files are shown as text; ".ts" would otherwise map to video/mp2t.
const SCRIPT_EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx"]);
const SAFE_TYPE_FAMILIES = ["image/", "audio/", "video/", "font/"];
const SAFE_TYPES = new Set(["application/pdf", "application/json", "text/plain", "text/markdown", "text/csv", "text/html"]);
const TEXT = "text/plain; charset=utf-8";
const BINARY = "application/octet-stream";

// User content is served on the app origin, where script-src 'self' trusts every same-origin script:
// only an allowlist of types goes out as is, other text becomes text/plain, the rest an opaque download.
export function safeContentType(file, candidate) {
  if (SCRIPT_EXTENSIONS.has(path.extname(file).toLowerCase())) return TEXT;
  const value = String(candidate || "").trim();
  const base = value.split(";")[0].trim().toLowerCase();
  if (!base) return BINARY;
  if (SAFE_TYPES.has(base) || SAFE_TYPE_FAMILIES.some((family) => base.startsWith(family))) return base.startsWith("text/") ? `${base}; charset=utf-8` : base;
  if (base.startsWith("text/") || /script/.test(base)) return TEXT;
  return BINARY;
}

// Every user file response gets a sandbox (opaque origin, no script), except PDF: Chrome's viewer refuses sandboxed documents.
export function sandboxedPolicy(contentType, current) {
  if (contentType.startsWith("application/pdf")) return current || null;
  if (!current) return "sandbox";
  return /(^|;)\s*sandbox(\s|;|$)/i.test(current) ? current : `${current}; sandbox`;
}

// Serves the open descriptor: simple Range (video, PDF), weak ETag and 304. The type set by the caller goes through the allowlist.
export async function sendConfined(request, response, file, roots, { type = null } = {}) {
  const opened = await openConfined(file, roots);
  if (!opened) return response.status(404).end();
  const { handle, stat } = opened;
  const etag = `W/"${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}"`;
  if (type) response.type(type);
  else if (!response.getHeader("Content-Type")) response.type(path.extname(file) || BINARY);
  response.setHeader("X-Content-Type-Options", "nosniff");
  const contentType = safeContentType(file, response.getHeader("Content-Type"));
  response.setHeader("Content-Type", contentType);
  const policy = sandboxedPolicy(contentType, response.getHeader("Content-Security-Policy"));
  if (policy) response.setHeader("Content-Security-Policy", policy);
  response.setHeader("ETag", etag);
  response.setHeader("Last-Modified", stat.mtime.toUTCString());
  response.setHeader("Accept-Ranges", "bytes");
  if (request.headers["if-none-match"] === etag) {
    await handle.close();
    return response.status(304).end();
  }
  let start = 0;
  let end = stat.size - 1;
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(request.headers.range || ""));
  if (range && stat.size > 0 && (range[1] || range[2])) {
    if (range[1]) { start = Number(range[1]); if (range[2]) end = Math.min(Number(range[2]), end); }
    else start = Math.max(0, stat.size - Number(range[2]));
    if (start > end || start >= stat.size) {
      await handle.close();
      response.setHeader("Content-Range", `bytes */${stat.size}`);
      return response.status(416).end();
    }
    response.status(206).setHeader("Content-Range", `bytes ${start}-${end}/${stat.size}`);
  }
  response.setHeader("Content-Length", stat.size ? end - start + 1 : 0);
  if (request.method === "HEAD" || !stat.size) {
    await handle.close();
    return response.end();
  }
  // pipeline, not pipe: a client gone before this point (thumbnail grid left mid-load) must still close the descriptor.
  pipeline(handle.createReadStream({ start, end, autoClose: true }), response, () => {});
}

// Reads the whole confined file (thumbnails); null if refused.
export async function readConfined(file, roots) {
  const opened = await openConfined(file, roots);
  if (!opened) return null;
  try { return await opened.handle.readFile(); } finally { await opened.handle.close().catch(() => {}); }
}
