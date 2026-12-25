// SPDX-License-Identifier: AGPL-3.0-only
import { publicError } from "./http-error.js";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { writeJsonAtomic } from "./json-file.js";

// Editable list described by the module manifest (e.g. video tracking); data lives in Noyau, not in the repo.
const FIELD_ID = /^[a-z][a-zA-Z0-9_]{0,30}$/;
const TYPES = new Set(["text", "longtext", "select", "checkbox", "image", "video"]);
const MAX_ITEMS = 2000;
// Detail fields hold links, which are often longer than a label.
const DETAIL_TEXT_MAX = 2000;
export const IMAGE_MAX = 15 * 1024 * 1024;
const IMAGE_TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
export const VIDEO_MAX = 1024 * 1024 * 1024;
const VIDEO_TYPES = { mp4: "video/mp4", webm: "video/webm" };
const UPLOAD_VALUE = /^upload:[0-9a-f-]{36}\.(png|jpg|webp|gif)$/;
const VIDEO_UPLOAD_VALUE = /^upload:[0-9a-f-]{36}\.(mp4|webm)$/;
const PROJECT_VIDEO = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[^\0]{1,300}\.(mp4|webm)$/i;
const ITEM_KEY = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,79}$/;
// Video field value: an upload kept by Noyau, or a path inside the project (checked again on every read).
function videoValue(value) {
  const text = clean(String(value ?? ""), 320).replace(/^\.\//, "");
  if (!text || VIDEO_UPLOAD_VALUE.test(text) || PROJECT_VIDEO.test(text)) return text;
  throw publicError("tracker-video-invalid", "Invalid video: upload an mp4 or webm file or specify a video path inside the project.");
}
// mp4 has "ftyp" at byte 4, webm starts with the EBML magic.
export function videoKind(head) {
  if (!Buffer.isBuffer(head) || head.length < 12) return null;
  if (head.toString("ascii", 4, 8) === "ftyp") return "mp4";
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return "webm";
  return null;
}
// Image field value: an upload kept by Noyau, or a path inside the project (what agents write when they generate a visual).
const PROJECT_IMAGE = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[^\0]{1,300}\.(png|jpe?g|webp|gif)$/i;
function imageValue(value) {
  const text = clean(String(value ?? ""), 320).replace(/^\.\//, "");
  if (!text || UPLOAD_VALUE.test(text) || PROJECT_IMAGE.test(text)) return text;
  throw publicError("tracker-image-invalid", "Invalid image: upload a file or specify an image path inside the project.");
}
function imageKind(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpg";
  if (buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "webp";
  if (buffer.toString("ascii", 0, 4) === "GIF8") return "gif";
  return null;
}
const clean = (value, limit) => (typeof value === "string" ? value.trim().slice(0, limit) : "");

export function trackerConfig(raw) {
  if (raw == null) return null;
  const fields = (Array.isArray(raw.fields) ? raw.fields : []).slice(0, 16).map((field) => {
    if (!FIELD_ID.test(field?.id) || !TYPES.has(field?.type)) throw publicError("invalid-module-tracker-field", "Invalid module tracker field.");
    const options = field.type === "select" ? (Array.isArray(field.options) ? field.options : []).map((option) => clean(option, 40)).filter(Boolean).slice(0, 20) : undefined;
    if (field.type === "select" && !options.length) throw publicError("tracker-choices-empty", "The list of choices is empty.");
    return { id: field.id, label: clean(field.label, 40) || field.id, type: field.type, ...(options ? { options, allowCustom: field.allowCustom === true } : {}), ...(field.required ? { required: true } : {}), ...(field.type === "longtext" && field.placeholder ? { placeholder: clean(field.placeholder, 160) } : {}), ...(field.detail === true ? { detail: true } : {}) };
  });
  const titleField = fields.find((field) => field.id === raw.titleField) || fields.find((field) => field.type === "text");
  if (!titleField) throw publicError("tracker-title-missing", "The module tracker has no title field.");
  // The title and the required fields stay in the row and the creation form: hiding them would make an item impossible to create.
  for (const field of fields) if (field === titleField || field.required) delete field.detail;
  const archive = raw.archive && fields.some((field) => field.id === raw.archive.field && field.options?.includes(raw.archive.value)) ? { field: raw.archive.field, value: raw.archive.value } : null;
  const first = (type) => fields.find((field) => field.type === type)?.id || null;
  const descriptionField = fields.find((field) => field.id === raw.descriptionField && field.type === "longtext")?.id || first("longtext");
  const view = raw.view === "gallery" ? "gallery" : "list";
  return { label: clean(raw.label, 40) || "Tracker", itemLabel: clean(raw.itemLabel, 30) || "item", titleField: titleField.id, fields, archive, view, coverField: first("image"), videoField: first("video"), descriptionField };
}

// `by` is "user" (UI: the touched fields become manual on agent-keyed items) or "agent" (skips manual fields, never marks).
function trackerItem(config, input, previous = {}, by = "user") {
  const item = { ...previous };
  const manual = new Set(Array.isArray(previous.manual) ? previous.manual : []);
  for (const id of Array.isArray(input?._release) ? input._release : []) manual.delete(id);
  for (const field of config.fields) {
    if (input?.[field.id] === undefined) continue;
    if (by === "agent" && manual.has(field.id)) continue;
    if (by === "user" && previous.key && String(input[field.id]) !== String(previous[field.id] ?? "")) manual.add(field.id);
    const value = input[field.id];
    if (field.type === "checkbox") item[field.id] = Boolean(value);
    else if (field.type === "image") item[field.id] = imageValue(value);
    else if (field.type === "video") item[field.id] = videoValue(value);
    else if (field.type === "select") {
      const choice = clean(String(value ?? ""), 40);
      if (choice && !field.options.includes(choice) && !field.allowCustom) throw new Error(`Invalid value for ${field.label}.`);
      item[field.id] = choice;
    } else item[field.id] = clean(String(value ?? ""), field.type === "longtext" ? 120_000 : field.detail ? DETAIL_TEXT_MAX : 160);
  }
  for (const field of config.fields) {
    if (item[field.id] !== undefined) continue;
    item[field.id] = field.type === "checkbox" ? false : field.type === "select" ? field.options[0] : "";
  }
  for (const field of config.fields) if (field.required && !item[field.id]) throw new Error(`${field.label} is required.`);
  if (item.key) item.manual = [...manual].filter((id) => config.fields.some((field) => field.id === id));
  // Archived as soon as it reaches the archive value (e.g. Posted), restored if moved back or once the module has no archive.
  const reached = config.archive && item[config.archive.field] === config.archive.value;
  item.archivedAt = reached ? (previous.archivedAt || new Date().toISOString()) : null;
  return item;
}

export class ModuleTrackerStore {
  constructor(directory) {
    this.directory = directory;
    this.queues = new Map();
  }

  file(moduleId) {
    return path.join(this.directory, `${crypto.createHash("sha256").update(moduleId).digest("hex").slice(0, 24)}.json`);
  }

  imagesDir(moduleId) {
    return this.file(moduleId).replace(/\.json$/, "-images");
  }

  videosDir(moduleId) {
    return this.file(moduleId).replace(/\.json$/, "-videos");
  }

  // Where an item's video lives, with the root it must stay confined to (the module store or the project).
  async video(module, itemId, fieldId) {
    const field = module.tracker.fields.find((entry) => entry.id === fieldId && entry.type === "video");
    const item = field && (await this.read(module.id)).find((entry) => entry.id === itemId);
    const value = item?.[field.id];
    if (!value) throw publicError("video-not-found", "Video not found.", 404);
    const upload = value.startsWith("upload:");
    const root = upload ? this.videosDir(module.id) : module.projectRoot;
    const file = path.resolve(root, upload ? value.slice(7) : value);
    if (!file.startsWith(`${path.resolve(root)}${path.sep}`)) throw publicError("video-not-found", "Video not found.", 404);
    const stat = await fs.lstat(file).catch(() => null);
    if (!stat?.isFile() || stat.size > VIDEO_MAX) throw publicError("video-not-found", "Video not found.", 404);
    return { file, root, type: VIDEO_TYPES[path.extname(file).slice(1).toLowerCase()] };
  }

  // The upload is already on disk (temp name inside videosDir): checked by magic bytes, then given its final name.
  async saveVideo(moduleId, config, itemId, fieldId, tempFile, by = "user") {
    const discard = () => fs.rm(tempFile, { force: true });
    try {
      if (!config.fields.some((entry) => entry.id === fieldId && entry.type === "video")) throw publicError("video-field-not-found", "Video field not found.", 404);
      const handle = await fs.open(tempFile, "r");
      const head = Buffer.alloc(12);
      try { await handle.read(head, 0, 12, 0); } finally { await handle.close(); }
      const kind = videoKind(head);
      if (!kind) throw publicError("unsupported-video-format", "Unsupported video format. Use MP4 or WebM.", 415);
      const name = `${crypto.randomUUID()}.${kind}`;
      await fs.rename(tempFile, path.join(this.videosDir(moduleId), name));
      try { return await this.edit(moduleId, config, itemId, { [fieldId]: `upload:${name}` }, by); }
      catch (error) { await fs.rm(path.join(this.videosDir(moduleId), name), { force: true }); throw error; }
    } catch (error) { await discard(); throw error; }
  }

  // Where an item's image lives on disk, with the root it must stay confined to.
  async image(module, itemId, fieldId) {
    const field = module.tracker.fields.find((entry) => entry.id === fieldId && entry.type === "image");
    const item = field && (await this.read(module.id)).find((entry) => entry.id === itemId);
    const value = item?.[field.id];
    if (!value) throw publicError("image-not-found", "Image not found.", 404);
    const upload = value.startsWith("upload:");
    const root = upload ? this.imagesDir(module.id) : module.projectRoot;
    const file = path.resolve(root, upload ? value.slice(7) : value);
    if (!file.startsWith(`${path.resolve(root)}${path.sep}`)) throw publicError("image-not-found", "Image not found.", 404);
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile() || stat.size > IMAGE_MAX) throw publicError("image-not-found", "Image not found.", 404);
    return { file, root, type: IMAGE_TYPES[path.extname(file).slice(1).toLowerCase()] };
  }

  async saveImage(moduleId, config, itemId, fieldId, buffer) {
    if (!config.fields.some((entry) => entry.id === fieldId && entry.type === "image")) throw publicError("image-field-not-found", "Image field not found.", 404);
    const kind = imageKind(buffer);
    if (!kind) throw publicError("unsupported-image-format", "Unsupported image format. Use PNG, JPEG, WebP or GIF.");
    if (buffer.length > IMAGE_MAX) throw publicError("image-too-large-15-mb-maximum", "Image too large (15 MB maximum).");
    const name = `${crypto.randomUUID()}.${kind}`;
    await fs.mkdir(this.imagesDir(moduleId), { recursive: true });
    await fs.writeFile(path.join(this.imagesDir(moduleId), name), buffer);
    try { return await this.edit(moduleId, config, itemId, { [fieldId]: `upload:${name}` }); }
    catch (error) { await fs.rm(path.join(this.imagesDir(moduleId), name), { force: true }); throw error; }
  }

  // Uploads no longer referenced by any item are deleted (replaced, cleared or item removed).
  async dropUploads(moduleId, before, after) {
    const kept = new Set(after.flatMap((item) => Object.values(item)).filter((value) => typeof value === "string" && value.startsWith("upload:")));
    const gone = before.flatMap((item) => Object.values(item)).filter((value) => typeof value === "string" && (UPLOAD_VALUE.test(value) || VIDEO_UPLOAD_VALUE.test(value)) && !kept.has(value));
    await Promise.all(gone.map((value) => fs.rm(path.join(VIDEO_UPLOAD_VALUE.test(value) ? this.videosDir(moduleId) : this.imagesDir(moduleId), value.slice(7)), { force: true })));
  }

  async load(moduleId) {
    const data = JSON.parse(await fs.readFile(this.file(moduleId), "utf8").catch(() => "{}"));
    return { items: Array.isArray(data.items) ? data.items : [], tags: data.tags && typeof data.tags === "object" ? data.tags : {}, removed: Array.isArray(data.removed) ? data.removed : [] };
  }

  async read(moduleId) {
    return (await this.load(moduleId)).items;
  }

  // Writes queued per module: two close edits do not overwrite each other.
  update(moduleId, change) {
    const run = (this.queues.get(moduleId) || Promise.resolve()).then(async () => {
      const current = await this.load(moduleId);
      const result = await change(current.items, current.tags, current.removed);
      await writeJsonAtomic(this.file(moduleId), { moduleId, items: result.items ?? current.items, tags: result.tags ?? current.tags, removed: result.removed ?? current.removed }, { space: 1, newline: false, mode: 0o644 });
      if (result.items) await this.dropUploads(moduleId, current.items, result.items).catch(() => {});
      return result.value;
    });
    this.queues.set(moduleId, run.catch(() => {}));
    return run;
  }

  async list(moduleId) {
    return this.read(moduleId);
  }

  async tags(moduleId) {
    return (await this.load(moduleId)).tags;
  }

  // Tags added by the user for an open choice field (e.g. video type); items keep their value if the tag is removed.
  async setTags(moduleId, config, fieldId, list) {
    const field = config.fields.find((entry) => entry.id === fieldId && entry.type === "select" && entry.allowCustom);
    if (!field) throw publicError("tracker-tags-unsupported", "This field does not accept tags.");
    const clean = [];
    for (const raw of Array.isArray(list) ? list : []) {
      const tag = typeof raw === "string" ? raw.trim().slice(0, 40) : "";
      if (tag && !field.options.includes(tag) && !clean.some((entry) => entry.toLowerCase() === tag.toLowerCase())) clean.push(tag);
    }
    return this.update(moduleId, (items, tags) => {
      const next = { ...tags, [fieldId]: clean.slice(0, 60) };
      return { tags: next, value: next };
    });
  }

  async create(moduleId, config, input) {
    return this.update(moduleId, (items) => {
      if (items.length >= MAX_ITEMS) throw publicError("tracker-full", "The tracker is full.");
      const now = new Date().toISOString();
      const bottom = items.reduce((max, entry, index) => Math.max(max, Number.isFinite(entry.position) ? entry.position : index), -1);
      const item = { ...trackerItem(config, input, {}, "agent"), id: crypto.randomUUID(), position: bottom + 1, createdAt: now, updatedAt: now };
      return { items: [...items, item], value: item };
    });
  }

  async edit(moduleId, config, itemId, input, by = "user") {
    return this.update(moduleId, (items) => {
      const index = items.findIndex((item) => item.id === itemId);
      if (index < 0) throw publicError("item-not-found", "Item not found.", 404);
      const item = { ...trackerItem(config, input, items[index], by), updatedAt: new Date().toISOString() };
      const next = [...items];
      next[index] = item;
      return { items: next, value: item };
    });
  }

  // Manually chosen order (drag and drop): items absent from the list keep their relative place, after.
  async reorder(moduleId, ids) {
    const wanted = (Array.isArray(ids) ? ids : []).map(String).slice(0, MAX_ITEMS);
    return this.update(moduleId, (items) => {
      const known = new Set(items.map((item) => item.id));
      const order = wanted.filter((id, index) => known.has(id) && wanted.indexOf(id) === index);
      const rest = items.filter((item) => !order.includes(item.id)).sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity)).map((item) => item.id);
      const position = new Map([...order, ...rest].map((id, index) => [id, index]));
      const next = items.map((item) => ({ ...item, position: position.get(item.id) }));
      return { items: next, value: order.length };
    });
  }

  // Agents: create or update the item that carries this key. Manual fields win; an item deleted by hand stays deleted.
  async upsert(moduleId, config, key, input) {
    if (!ITEM_KEY.test(String(key || ""))) throw publicError("tracker-key-invalid", "Invalid item key.");
    return this.update(moduleId, (items, tags, removed) => {
      if (removed.includes(key)) return { value: { skipped: "deleted", key } };
      const index = items.findIndex((item) => item.key === key);
      const now = new Date().toISOString();
      if (index >= 0) {
        const item = { ...trackerItem(config, input, items[index], "agent"), updatedAt: now };
        const next = [...items];
        next[index] = item;
        return { items: next, value: { item } };
      }
      if (items.length >= MAX_ITEMS) throw publicError("tracker-full", "The tracker is full.");
      const bottom = items.reduce((max, entry, position) => Math.max(max, Number.isFinite(entry.position) ? entry.position : position), -1);
      const item = { ...trackerItem(config, input, { key }, "agent"), key, id: crypto.randomUUID(), position: bottom + 1, createdAt: now, updatedAt: now };
      return { items: [...items, item], value: { item, created: true } };
    });
  }

  async remove(moduleId, itemId) {
    return this.update(moduleId, (items, tags, removed) => {
      const gone = items.find((item) => item.id === itemId);
      if (!gone) throw publicError("item-not-found", "Item not found.", 404);
      return { items: items.filter((item) => item.id !== itemId), removed: gone.key ? [...new Set([...removed, gone.key])].slice(-2000) : removed, value: { removed: itemId } };
    });
  }
}
