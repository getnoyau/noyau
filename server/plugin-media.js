// SPDX-License-Identifier: AGPL-3.0-only
// Image work done by Noyau for plugins, which cannot load native modules in their sandbox (permission media:thumbnail).
import sharp from "sharp";

export const THUMBNAIL_MAX_BYTES = 256 * 1024;
const INPUT_PIXELS = 40_000_000;

// Bounded WebP on a white background: 16-512 px square, quality 20-90, at most 256 KB.
export async function thumbnailWebp(buffer, { size = 112, quality = 46 } = {}) {
  const side = Math.min(512, Math.max(16, Math.round(Number(size) || 112)));
  const q = Math.min(90, Math.max(20, Math.round(Number(quality) || 46)));
  let image;
  try {
    image = await sharp(buffer, { limitInputPixels: INPUT_PIXELS, failOn: "error" })
      .resize(side, side, { fit: "contain", background: "#ffffff" })
      .flatten({ background: "#ffffff" })
      .webp({ quality: q })
      .toBuffer();
  } catch {
    throw Object.assign(new Error("Image illisible."), { statusCode: 422 });
  }
  if (image.length > THUMBNAIL_MAX_BYTES) throw Object.assign(new Error("Vignette trop lourde."), { statusCode: 422 });
  return { dataUrl: `data:image/webp;base64,${image.toString("base64")}`, width: side, height: side, bytes: image.length };
}
