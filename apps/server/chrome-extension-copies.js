// SPDX-License-Identifier: AGPL-3.0-only
// Unpacked copies of Noyau for Chrome that browsers on this computer load (--load-extension): kept in step with
// apps/chrome-extension, so a new Noyau also brings the new extension (it then reloads itself, see update.js).
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const EXTENSION_SOURCE = path.join(path.dirname(fileURLToPath(import.meta.url)), "../chrome-extension");
export const COPIES_ROOT = path.join(os.homedir(), ".local", "share", "noyau", "chrome-extension");
// Where the first copy was made by hand, before Noyau installed them itself.
export const LEGACY_COPY = path.join(os.homedir(), ".local", "share", "noyau", "chrome-extension-unpacked");
const SHIPPED = ["manifest.json", "icons", "src"];

const readJson = (file) => fs.readFile(file, "utf8").then(JSON.parse, () => null);

async function listFiles(dir, base = dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(full, base));
    else if (entry.isFile()) files.push(path.relative(base, full));
  }
  return files;
}

async function shippedFiles(source) {
  const files = [];
  for (const item of SHIPPED) {
    const stat = await fs.stat(path.join(source, item)).catch(() => null);
    if (stat?.isFile()) files.push(item);
    else if (stat?.isDirectory()) files.push(...(await listFiles(path.join(source, item))).map((file) => path.join(item, file)));
  }
  return files;
}

export function compareVersions(a, b) {
  const parts = (value) => String(value || "").split(".").map((part) => Number.parseInt(part, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}

// Writes only what differs and drops files the extension no longer ships; returns whether anything changed.
export async function syncExtensionCopy(target, { source = EXTENSION_SOURCE, create = false } = {}) {
  const wanted = await readJson(path.join(source, "manifest.json"));
  if (!wanted) throw new Error("The extension's files are missing from this Noyau.");
  const existing = await readJson(path.join(target, "manifest.json"));
  // Never overwrite a folder that is not a copy of this extension.
  if (existing ? existing.name !== wanted.name : !create) return { changed: false, version: existing?.version || null, skipped: true };
  // A copy from a newer Noyau (another checkout on this computer) is not rolled back.
  if (existing && compareVersions(existing.version, wanted.version) > 0) return { changed: false, version: existing.version, skipped: true };
  const files = await shippedFiles(source);
  let changed = false;
  for (const file of files) {
    const [from, to] = [path.join(source, file), path.join(target, file)];
    const [next, current] = await Promise.all([fs.readFile(from), fs.readFile(to).catch(() => null)]);
    if (current && next.equals(current)) continue;
    await fs.mkdir(path.dirname(to), { recursive: true });
    await fs.writeFile(to, next);
    changed = true;
  }
  const keep = new Set(files);
  for (const item of SHIPPED.filter((name) => name !== "manifest.json")) {
    for (const file of await listFiles(path.join(target, item))) {
      const relative = path.join(item, file);
      if (!keep.has(relative)) { await fs.rm(path.join(target, relative), { force: true }); changed = true; }
    }
  }
  return { changed, version: wanted.version, skipped: false };
}

export async function extensionCopies({ root = COPIES_ROOT, legacy = LEGACY_COPY } = {}) {
  const dirs = (await fs.readdir(root, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory()).map((entry) => path.join(root, entry.name));
  return [legacy, ...dirs];
}

// At server start: every copy a browser here loads gets this Noyau's extension.
export async function syncExtensionCopies({ source = EXTENSION_SOURCE, root, legacy, log = () => {} } = {}) {
  const results = [];
  for (const dir of await extensionCopies({ root, legacy })) {
    const result = await syncExtensionCopy(dir, { source }).catch((error) => ({ error: error.message }));
    if (result.changed || result.error) log({ dir, ...result });
    results.push({ dir, ...result });
  }
  return results;
}
