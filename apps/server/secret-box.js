// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Server-side secrets at rest: AES-256-GCM with a local master key kept in its own 0600 file, apart from the sealed data.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

export async function writePrivate(file, content) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  await fs.writeFile(temporary, content, { mode: 0o600 });
  await fs.rename(temporary, file);
}

/**
 * AES-256 takes 32 bytes; a secret of that exact size stays as is, so what it already sealed still opens.
 * @param {string} label
 * @param {string} secret
 */
export const cipherKey = (label, secret) => (Buffer.byteLength(secret) === 32 ? secret : crypto.createHash("sha256").update(`${label}:${secret}`).digest());

export class SecretBox {
  constructor(file) { this.file = file; this.key = null; }
  async load() {
    try {
      const raw = await fs.readFile(this.file);
      if (raw.length === 32) { this.key = raw; return; }
      // Replacing a damaged key would silently make every sealed secret unreadable, then lose the old key for good.
      throw Object.assign(new Error(`Cannot read the encryption key (${path.basename(this.file)}, ${raw.length} bytes instead of 32). Restore it from a backup.`), { code: "SECRET_KEY_INVALID" });
    } catch (error) { if (error.code !== "ENOENT") throw error; }
    this.key = crypto.randomBytes(32);
    await writePrivate(this.file, this.key);
  }
  seal(text) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", this.key, iv);
    const data = Buffer.concat([cipher.update(String(text), "utf8"), cipher.final()]);
    return `v1:${iv.toString("base64")}:${cipher.getAuthTag().toString("base64")}:${data.toString("base64")}`;
  }
  open(sealed) {
    if (!sealed) return "";
    const [version, iv, tag, data] = String(sealed).split(":");
    if (version !== "v1") return "";
    try {
      const decipher = crypto.createDecipheriv("aes-256-gcm", this.key, Buffer.from(iv, "base64"));
      decipher.setAuthTag(Buffer.from(tag, "base64"));
      return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
    } catch { return ""; }
  }
}
