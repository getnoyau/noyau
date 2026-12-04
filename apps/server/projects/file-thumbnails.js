// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { readConfined } from "../safe-file.js";

const THUMBNAIL_EXTENSION = /^\.(png|jpe?g|webp|gif|avif|heic|bmp|tiff?)$/i;
const THUMBNAIL_SIZE_PX = 480;
const THUMBNAIL_QUALITY = 72;
// Decompression-bomb guard for sharp.
const MAX_INPUT_PIXELS = 80_000_000;

export const canThumbnail = (filename, stat) => THUMBNAIL_EXTENSION.test(path.extname(filename)) && stat.size > 0;

// A shrunk image made once and kept on disk: file cards no longer download the original.
// Returns the thumbnail path, or null when the image cannot be decoded.
export async function projectFileThumbnail({ dataDir, projectId, filePath, filename, stat }) {
  const thumbDir = path.join(dataDir, "thumb-cache", projectId);
  const key = crypto.createHash("sha1").update(`${filename}:${stat.size}:${stat.mtimeMs}`).digest("hex");
  const thumbPath = path.join(thumbDir, `${key}.webp`);
  if (await fs.stat(thumbPath).catch(() => null)) return thumbPath;
  await fs.mkdir(thumbDir, { recursive: true, mode: 0o700 });
  const source = await readConfined(filePath, [path.dirname(filePath)]);
  if (!source) return null;
  const buffer = await sharp(source, { animated: false, limitInputPixels: MAX_INPUT_PIXELS })
    .rotate()
    .resize(THUMBNAIL_SIZE_PX, THUMBNAIL_SIZE_PX, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: THUMBNAIL_QUALITY })
    .toBuffer()
    .catch(() => null);
  if (!buffer) return null;
  await fs.writeFile(thumbPath, buffer, { mode: 0o600 });
  return thumbPath;
}
