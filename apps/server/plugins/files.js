// SPDX-License-Identifier: AGPL-3.0-only
// Photos and videos a user picks in a plugin page (permission files:device). They are streamed to disk, typed from their
// bytes, kept for one account of one plugin, and removed after an hour. The plugin's worker only ever holds their id.
import crypto from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { DEVICE_FILE_LIMITS, DEVICE_FILE_MAX_BYTES } from "../../../packages/shared/plugin-manifest.js";

const TTL_MS = 60 * 60_000;
const FILES_MAX = 20;
const TOTAL_MAX_BYTES = 4 * DEVICE_FILE_MAX_BYTES;
const HEAD_BYTES = 64;
const NAME_MAX = 120;
const MP4_BRANDS = /^(?:iso[m2-9]|mp4[12]|avc1|M4V[ HP]|MSNV|dash|mmp4)$/;

const fail = (message, statusCode = 400, code = "file-refused") => Object.assign(new Error(message), { statusCode, code });
const megabytes = (bytes) => `${Math.round(bytes / 1_000_000)} MB`;

// Type read in the first bytes of the file, never in its name or in what the browser says. Null for anything else.
export function sniffMedia(head) {
  const ascii = (from, to) => head.toString("latin1", from, to);
  if (head[0] === 0x89 && ascii(1, 8) === "PNG\r\n\x1a\n") return "image/png";
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
  if (/^GIF8[79]a$/.test(ascii(0, 6))) return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(4, 8) === "ftyp") return ascii(8, 12) === "qt  " ? "video/quicktime" : MP4_BRANDS.test(ascii(8, 12)) ? "video/mp4" : null;
  if (head.readUInt32BE(0) === 0x1a45dfa3 && ascii(4, HEAD_BYTES).includes("webm")) return "video/webm";
  return null;
}

const EXTENSION = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm" };

// Safe in a header and in an address: plain characters, and the extension of the real type.
export function deviceFileName(value, type) {
  const base = String(value || "").split(/[/\\]/).at(-1).replace(/\.[A-Za-z0-9]{1,5}$/, "").normalize("NFKD").replace(/[^A-Za-z0-9._ -]/g, "").replace(/^[.\s]+/, "").trim().slice(0, NAME_MAX);
  return `${base || "file"}.${EXTENSION[type]}`;
}

export class PluginFiles {
  constructor({ dir, clock = () => Date.now() }) {
    Object.assign(this, { dir, clock });
    this.entries = new Map();
  }

  // Ids live in memory: files left by an earlier run belong to nobody.
  async load() { await fs.rm(this.dir, { recursive: true, force: true }); }

  owned(pluginId, profileId) { return [...this.entries.values()].filter((entry) => entry.pluginId === pluginId && entry.profileId === profileId); }

  get(pluginId, profileId, id) {
    const entry = this.entries.get(String(id || ""));
    return entry?.type && profileId && entry.pluginId === pluginId && entry.profileId === profileId && this.clock() - entry.at < TTL_MS ? entry : null;
  }

  describe(entry) { return entry ? { id: entry.id, name: entry.name, type: entry.type, size: entry.size } : null; }

  async receive(pluginId, profileId, stream, { name = "", length = null } = {}) {
    await this.sweep();
    if (length !== null && length > DEVICE_FILE_MAX_BYTES) throw fail(`This file is too large (at most ${megabytes(DEVICE_FILE_MAX_BYTES)}).`, 413, "file-too-large");
    // Counted at its announced size from the start, so uploads sent together cannot pass the limit.
    const kept = this.owned(pluginId, profileId);
    const reserved = length ?? DEVICE_FILE_MAX_BYTES;
    if (kept.length >= FILES_MAX || kept.reduce((sum, entry) => sum + entry.reserved, reserved) > TOTAL_MAX_BYTES) throw fail("Too many files are waiting. Try again later.", 429, "files-full");
    const id = crypto.randomUUID();
    const entry = { id, pluginId, profileId, file: path.join(this.dir, id), at: this.clock(), size: 0, reserved, type: null, name: "" };
    this.entries.set(id, entry);
    let handle;
    try {
      await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
      handle = await fs.open(entry.file, "wx", 0o600);
      await this.write(entry, handle, stream);
      await handle.close();
      entry.name = deviceFileName(name, entry.type);
      setTimeout(() => { this.remove(entry).catch(() => {}); }, TTL_MS).unref();
      return this.describe(entry);
    } catch (error) {
      await handle?.close().catch(() => {});
      await this.remove(entry);
      throw error;
    }
  }

  async write(entry, handle, stream) {
    let type = null;
    let head = Buffer.alloc(0);
    const check = () => {
      type = head.length >= 12 ? sniffMedia(head) : null;
      if (!type) throw fail("Choose a JPEG, PNG, WebP or GIF image, or an MP4, MOV or WebM video.", 415, "file-type");
    };
    // The request stays open after a refusal, so the answer reaches the browser.
    const chunks = typeof stream.iterator === "function" ? stream.iterator({ destroyOnReturn: false }) : stream;
    for await (const chunk of chunks) {
      entry.size += chunk.length;
      if (!type) {
        head = Buffer.concat([head, chunk.subarray(0, HEAD_BYTES - head.length)]);
        if (head.length === HEAD_BYTES) check();
      }
      const limit = type ? DEVICE_FILE_LIMITS[type.split("/")[0]] : DEVICE_FILE_MAX_BYTES;
      if (entry.size > limit) throw fail(`This ${type.startsWith("image/") ? "image" : "video"} is too large (at most ${megabytes(limit)}).`, 413, "file-too-large");
      await handle.writeFile(chunk);
    }
    if (!type) check();
    if (stream.destroyed && stream.complete === false) throw fail("The upload was interrupted.");
    entry.type = type;
    entry.reserved = entry.size;
  }

  async delete(pluginId, profileId, id) {
    const entry = this.get(pluginId, profileId, id);
    if (entry) await this.remove(entry);
    return Boolean(entry);
  }

  async remove(entry) {
    this.entries.delete(entry.id);
    await fs.rm(entry.file, { force: true });
  }

  async sweep() {
    await Promise.all([...this.entries.values()].filter((entry) => this.clock() - entry.at >= TTL_MS).map((entry) => this.remove(entry)));
  }

  async purge(pluginId) {
    await Promise.all([...this.entries.values()].filter((entry) => entry.pluginId === pluginId).map((entry) => this.remove(entry)));
  }

  // A fresh stream each time: a redirect sends the file again.
  outgoing(entry) { return { size: entry.size, type: entry.type, open: () => createReadStream(entry.file) }; }
}
