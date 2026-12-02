// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { logoThumbnail } from "./logo-thumbnail.js";

export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_SIZES = Object.freeze([64, 128, 256, 512]);
const STORED_SIZE = 512;
// SVG can carry script and GIF/AVIF add decoders for no gain: the three formats every phone camera and browser export.
const FORMATS = new Set(["png", "jpeg", "webp"]);
const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;

export function avatarSize(value) {
  const wanted = Number.parseInt(value, 10) || 128;
  return AVATAR_SIZES.find((size) => size >= wanted) || STORED_SIZE;
}

// One folder per account under .data/avatars: the photo and its thumbnails go away together with the account.
export class ProfileAvatarService {
  constructor({ dir }) {
    this.dir = path.resolve(dir);
  }

  folder(id) {
    if (!ID.test(String(id || ""))) throw new Error("Profil introuvable.");
    return path.join(this.dir, id);
  }

  file(id) {
    return path.join(this.folder(id), "avatar.webp");
  }

  async exists(id) {
    try {
      return (await fs.stat(this.file(id))).isFile();
    } catch {
      return false;
    }
  }

  // Re-encoded, never stored as sent: EXIF (GPS included) is dropped and a disguised file fails here.
  async save(id, buffer) {
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw Object.assign(new Error("Aucune image reçue."), { statusCode: 400 });
    if (buffer.length > AVATAR_MAX_BYTES) throw Object.assign(new Error("Image trop lourde (5 Mo au plus)."), { statusCode: 413 });
    const input = sharp(buffer, { animated: false, limitInputPixels: 40_000_000 });
    const meta = await input.metadata().catch(() => null);
    if (!meta || !FORMATS.has(meta.format)) throw Object.assign(new Error("Format non pris en charge : PNG, JPEG ou WebP."), { statusCode: 415 });
    const output = await input.rotate().resize(STORED_SIZE, STORED_SIZE, { fit: "cover", position: "centre" }).webp({ quality: 86 }).toBuffer()
      .catch(() => { throw Object.assign(new Error("Image illisible."), { statusCode: 415 }); });
    const folder = this.folder(id);
    await fs.rm(path.join(folder, "thumbs"), { recursive: true, force: true });
    await fs.mkdir(folder, { recursive: true, mode: 0o700 });
    const temporary = path.join(folder, `avatar.${process.pid}.${Date.now()}.tmp`);
    await fs.writeFile(temporary, output, { mode: 0o600 });
    await fs.rename(temporary, this.file(id));
    return { bytes: output.length };
  }

  async remove(id) {
    await fs.rm(this.folder(id), { recursive: true, force: true });
  }

  async thumbnail(id, size) {
    if (!await this.exists(id)) return null;
    const folder = this.folder(id);
    return logoThumbnail(this.file(id), path.join(folder, "thumbs"), { size: avatarSize(size), roots: [folder] });
  }
}
