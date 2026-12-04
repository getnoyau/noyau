// SPDX-License-Identifier: AGPL-3.0-only
// Package images of a plugin (ui/ and assets/), read for frame pages through noyau:asset. Rules live in the shared manifest.
import fs from "node:fs/promises";
import path from "node:path";
import { ASSET_DIRS, ASSET_EXTENSIONS, ASSET_MAX_BYTES, assetPath, checkAssets, sniffImage } from "../../../packages/shared/plugin-manifest.js";

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

async function head(file) {
  const handle = await fs.open(file, "r");
  try { const buffer = Buffer.alloc(16); const { bytesRead } = await handle.read(buffer, 0, 16, 0); return buffer.subarray(0, bytesRead); } finally { await handle.close(); }
}

// Every image file under ui/ and assets/: { path, bytes, head }. Symbolic links are skipped (staging refuses them anyway).
export async function packageImages(root) {
  const found = [];
  const walk = async (dir, rel) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(dir, entry.name);
      const name = `${rel}/${entry.name}`;
      if (entry.isDirectory() && entry.name !== "node_modules") await walk(full, name);
      else if (entry.isFile() && ASSET_EXTENSIONS.test(entry.name)) found.push({ path: name, bytes: (await fs.stat(full)).size, head: await head(full) });
    }
  };
  for (const dir of ASSET_DIRS) {
    const top = await fs.lstat(path.join(root, dir)).catch(() => null);
    if (top?.isDirectory()) await walk(path.join(root, dir), dir);
  }
  return found;
}

export async function checkPackageImages(root) {
  return checkAssets(await packageImages(root));
}

// One image, confined to the installed package: normalised path, no link on the way, type from the bytes.
export async function readAsset(root, name) {
  const relative = assetPath(name);
  if (!relative) throw fail("Image not found.", 404);
  const base = await fs.realpath(root);
  let current = base;
  for (const part of relative.split("/")) {
    current = path.join(current, part);
    const stat = await fs.lstat(current).catch(() => null);
    if (!stat || stat.isSymbolicLink()) throw fail("Image not found.", 404);
  }
  const real = await fs.realpath(current);
  if (!real.startsWith(`${base}${path.sep}`)) throw fail("Image not found.", 404);
  const stat = await fs.stat(real);
  if (!stat.isFile() || stat.size > ASSET_MAX_BYTES) throw fail("Image not found.", 404);
  const body = await fs.readFile(real);
  const type = sniffImage(body.subarray(0, 16));
  if (!type) throw fail("Unreadable image.", 415);
  return { path: relative, type, body };
}
