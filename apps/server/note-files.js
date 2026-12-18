// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Images and attachments of imported notes. Content-addressed storage (same file = same id, stable reimport);
// a file is readable if a note readable by the profile cites it, and is cleaned up when no note cites it anymore.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fold } from "./notes.js";
import { extractPdfText, isPdf } from "./pdf-text.js";
import { swallow } from "./observability.js";

const FILE_PREFIX = "/api/notes/files/";
export const MAX_NOTE_FILE_BYTES = 20 * 1024 * 1024;
const ORPHAN_GRACE_MS = 60 * 60 * 1000;
const REF = /\/api\/notes\/files\/([0-9a-f]{32})/g;

const TYPES = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", bmp: "image/bmp", svg: "image/svg+xml", heic: "image/heic",
  pdf: "application/pdf", txt: "text/plain", csv: "text/csv", json: "application/json", zip: "application/zip",
  mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
const EXTENSIONS = Object.fromEntries(Object.entries(TYPES).reverse().map(([ext, type]) => [type, ext]));

const extensionOf = (name) => (/\.([a-z0-9]{1,5})$/i.exec(String(name || ""))?.[1] || "").toLowerCase();
export const typeOf = (name) => TYPES[extensionOf(name)] || "application/octet-stream";
export const isImage = (name) => /^image\/(png|jpeg|gif|webp|avif|bmp|svg\+xml)$/.test(typeOf(name));
export const isAttachment = (name) => Boolean(TYPES[extensionOf(name)]) && !/^(md|markdown|txt|enex)$/.test(extensionOf(name));
export const fileId = (data) => crypto.createHash("sha256").update(data).digest("hex").slice(0, 32);
export const fileName = (name, mime = "") => {
  let clean = String(name || "").split(/[\\/]/).pop().replace(/[\u0000-\u001f<>:"|?*()[\]]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 100) || "fichier";
  if (!extensionOf(clean) && EXTENSIONS[mime]) clean = `${clean}.${EXTENSIONS[mime]}`;
  return clean;
};
export const fileUrl = (id, name) => `${FILE_PREFIX}${id}/${encodeURIComponent(name)}`;
// Markdown link to a file: inline image, otherwise clickable link.
export const fileMarkdown = (id, name, label = "") => {
  const text = String(label || name).replace(/[[\]]/g, "");
  return isImage(name) ? `![${text}](${fileUrl(id, name)})` : `[${text}](${fileUrl(id, name)})`;
};
export const fileRefs = (body) => [...String(body || "").matchAll(/\]\(\/api\/notes\/files\/([0-9a-f]{32})\/([^)\s]+)\)/g)].map((match) => ({ id: match[1], name: safeDecode(match[2]), url: `${FILE_PREFIX}${match[1]}/${match[2]}` }));
function safeDecode(value) { try { return decodeURIComponent(value); } catch { return value; } }

export class NoteFiles {
  constructor({ dir, notes, now = () => Date.now(), extract = extractPdfText }) {
    this.dir = path.join(dir, "note-files");
    this.notes = notes;
    this.now = now;
    this.extract = extract;
    // PDF text (search): id -> { text, folded }, cached in <id>.txt next to the file.
    this.texts = new Map();
    this.pending = new Set();
    this.indexing = Promise.resolve();
    this.timer = null;
    // Uploads from the editor: readable by their author before the note citing them is saved.
    this.grants = new Map();
  }

  async load() {
    await fs.mkdir(this.dir, { recursive: true });
    for (const name of await fs.readdir(this.dir).catch(() => [])) {
      const id = /^([0-9a-f]{32})\.txt$/.exec(name)?.[1];
      if (!id) continue;
      const text = await fs.readFile(path.join(this.dir, name), "utf8").catch(() => null);
      if (text !== null) this.texts.set(id, { text, folded: fold(text) });
    }
  }

  start() {
    this.sweep().then(() => this.backfill()).catch(() => {});
    this.timer = setInterval(() => this.sweep().catch(() => {}), 24 * 60 * 60 * 1000);
    this.timer.unref?.();
  }

  stop() { clearInterval(this.timer); }

  file(id) {
    if (!/^[0-9a-f]{32}$/.test(String(id))) return null;
    return path.join(this.dir, id);
  }

  // Stores a file, returns its id. The file is only readable once cited by a note.
  // profileId: the importer, who may then cite the file in its notes.
  async put(data, profileId = null) {
    if (!Buffer.isBuffer(data) || !data.length) return null;
    if (data.length > MAX_NOTE_FILE_BYTES) throw Object.assign(new Error("Attachment too large (at most 20 MB)."), { statusCode: 413 });
    const id = fileId(data);
    const target = this.file(id);
    try {
      const at = new Date(this.now());
      await fs.utimes(target, at, at);
    } catch {
      const temp = `${target}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
      await fs.writeFile(temp, data, { mode: 0o600 });
      await fs.rename(temp, target);
    }
    if (isPdf(data)) this.index(id, data);
    if (profileId) this.grant(profileId, id);
    return id;
  }

  // A note may only add references to files its author can already read: the id is not a capability that outlives a share.
  citable(profileId, body, previous = "") {
    const known = new Set([...String(previous || "").matchAll(REF)].map((match) => match[1]));
    return [...String(body || "").matchAll(REF)].every((match) => known.has(match[1]) || this.readable(profileId, match[1]));
  }

  // Queued extraction (one PDF at a time); "indexing" lets callers wait for the end.
  index(id, data) {
    if (this.texts.has(id) || this.pending.has(id)) return this.indexing;
    this.pending.add(id);
    this.indexing = this.indexing.then(async () => {
      const text = await this.extract(data).catch(() => "");
      const target = `${this.file(id)}.txt`;
      const temp = `${target}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
      await fs.writeFile(temp, text, { mode: 0o600 });
      await fs.rename(temp, target);
      this.texts.set(id, { text, folded: fold(text) });
    }).catch(() => {}).finally(() => this.pending.delete(id));
    return this.indexing;
  }

  // PDFs already present before indexing (imports, earlier uploads).
  async backfill() {
    const ids = new Set();
    for (const note of Object.values(this.notes.notes.all())) for (const match of String(note.body || "").matchAll(REF)) ids.add(match[1]);
    for (const id of ids) {
      if (this.texts.has(id)) continue;
      const data = await fs.readFile(this.file(id)).catch(() => null);
      if (isPdf(data)) await this.index(id, data);
    }
  }

  // Text of the PDFs cited by a note: [{ name, text, folded }].
  attachmentTexts(body) {
    const seen = new Set();
    return fileRefs(body).filter((ref) => !seen.has(ref.id) && seen.add(ref.id) && this.texts.get(ref.id)?.text).map((ref) => ({ name: ref.name, ...this.texts.get(ref.id) }));
  }

  grant(profileId, id) {
    const until = this.now() + ORPHAN_GRACE_MS;
    for (const [key, value] of this.grants) if (value.until < this.now()) this.grants.delete(key);
    const entry = this.grants.get(id) || { profiles: new Set(), until };
    entry.profiles.add(profileId);
    entry.until = until;
    this.grants.set(id, entry);
  }

  readable(profileId, id) {
    const granted = this.grants.get(id);
    if (granted && granted.until >= this.now() && granted.profiles.has(profileId)) return true;
    const marker = `${FILE_PREFIX}${id}/`;
    return Object.values(this.notes.notes.all()).some((note) => String(note.body || "").includes(marker) && this.notes.readableNote(note, profileId));
  }

  async read(profileId, id) {
    const target = this.file(id);
    if (!target || !this.readable(profileId, id)) return null;
    return fs.readFile(target).catch(() => null);
  }

  // Unchecked read: reserved for export, which only passes notes that are already readable.
  async raw(id) {
    const target = this.file(id);
    return target ? fs.readFile(target).catch(() => null) : null;
  }

  // Cleanup: files that no note (trash included) cites anymore, after a grace period.
  async sweep() {
    const used = new Set();
    for (const note of Object.values(this.notes.notes.all())) for (const match of String(note.body || "").matchAll(REF)) used.add(match[1]);
    let removed = 0;
    for (const name of await fs.readdir(this.dir).catch(() => [])) {
      const id = name.replace(/\..*$/, "");
      if (used.has(id) && !name.endsWith(".tmp")) continue;
      const stat = await fs.stat(path.join(this.dir, name)).catch(() => null);
      if (!stat || this.now() - stat.mtimeMs < ORPHAN_GRACE_MS) continue;
      await fs.unlink(path.join(this.dir, name)).catch(swallow("notes.unlink", { ignore: ["ENOENT"] }));
      if (name === `${id}.txt`) this.texts.delete(id);
      removed += 1;
    }
    return removed;
  }
}
