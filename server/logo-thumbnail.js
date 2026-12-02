// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { openConfined } from "./safe-file.js";

const SIZE = 192; // 64 px maximum à l'écran, écrans x3.
const pending = new Map();

// Un logo source fait parfois 2048 px pour 37 px affichés: 16 Mo décodés par icône sur iPhone.
// Échec de sharp : null, jamais le fichier brut (un « logo » peut être un lien vers un secret).
// With roots, the source is read from a descriptor confined to them: a link swapped in after the caller's check reads nothing.
export async function logoThumbnail(file, dir, { size = SIZE, roots = null } = {}) {
  if (path.extname(file).toLowerCase() === ".svg") return file;
  let opened = null;
  try {
    if (roots) {
      opened = await openConfined(file, roots);
      if (!opened) return null;
    }
    const stat = opened ? opened.stat : await fs.stat(file);
    const key = crypto.createHash("sha1").update(`${file}:${stat.mtimeMs}:${stat.size}:${size}`).digest("hex");
    const target = path.join(dir, `${key}.webp`);
    if (await fs.access(target).then(() => true, () => false)) return target;
    if (!pending.has(target)) {
      const input = opened ? await opened.handle.readFile() : file;
      const work = (async () => {
        await fs.mkdir(dir, { recursive: true, mode: 0o700 });
        const temporary = `${target}.${process.pid}.tmp`;
        await sharp(input).resize(size, size, { fit: "inside", withoutEnlargement: true }).webp({ quality: 85 }).toFile(temporary);
        await fs.rename(temporary, target);
      })().finally(() => pending.delete(target));
      pending.set(target, work);
    }
    await pending.get(target);
    return target;
  } catch {
    return null;
  } finally {
    await opened?.handle.close().catch(() => {});
  }
}
