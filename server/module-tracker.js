// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

// Liste éditable décrite par le manifeste du module (ex. suivi de vidéos); les données vivent dans Noyau, pas dans le dépôt.
const FIELD_ID = /^[a-z][a-zA-Z0-9_]{0,30}$/;
const TYPES = new Set(["text", "longtext", "select", "checkbox", "image"]);
const MAX_ITEMS = 2000;
export const IMAGE_MAX = 15 * 1024 * 1024;
const IMAGE_TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
const UPLOAD_VALUE = /^upload:[0-9a-f-]{36}\.(png|jpg|webp|gif)$/;
// Image field value: an upload kept by Noyau, or a path inside the project (what agents write when they generate a visual).
const PROJECT_IMAGE = /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[^\0]{1,300}\.(png|jpe?g|webp|gif)$/i;
export function imageValue(value) {
  const text = clean(String(value ?? ""), 320).replace(/^\.\//, "");
  if (!text || UPLOAD_VALUE.test(text) || PROJECT_IMAGE.test(text)) return text;
  throw new Error("Image invalide : importez un fichier ou donnez un chemin d'image dans le projet.");
}
export function imageKind(buffer) {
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
    if (!FIELD_ID.test(field?.id) || !TYPES.has(field?.type)) throw new Error("Champ suivi module invalide.");
    const options = field.type === "select" ? (Array.isArray(field.options) ? field.options : []).map((option) => clean(option, 40)).filter(Boolean).slice(0, 20) : undefined;
    if (field.type === "select" && !options.length) throw new Error("Liste de choix vide.");
    return { id: field.id, label: clean(field.label, 40) || field.id, type: field.type, ...(options ? { options, allowCustom: field.allowCustom === true } : {}), ...(field.required ? { required: true } : {}), ...(field.type === "longtext" && field.placeholder ? { placeholder: clean(field.placeholder, 160) } : {}) };
  });
  const titleField = fields.find((field) => field.id === raw.titleField) || fields.find((field) => field.type === "text");
  if (!titleField) throw new Error("Suivi module sans champ titre.");
  const archive = raw.archive && fields.some((field) => field.id === raw.archive.field && field.options?.includes(raw.archive.value)) ? { field: raw.archive.field, value: raw.archive.value } : null;
  return { label: clean(raw.label, 40) || "Suivi", itemLabel: clean(raw.itemLabel, 30) || "élément", titleField: titleField.id, fields, archive };
}

export function trackerItem(config, input, previous = {}) {
  const item = { ...previous };
  for (const field of config.fields) {
    if (input?.[field.id] === undefined) continue;
    const value = input[field.id];
    if (field.type === "checkbox") item[field.id] = Boolean(value);
    else if (field.type === "image") item[field.id] = imageValue(value);
    else if (field.type === "select") {
      const choice = clean(String(value ?? ""), 40);
      if (choice && !field.options.includes(choice) && !field.allowCustom) throw new Error(`Valeur invalide pour ${field.label}.`);
      item[field.id] = choice;
    } else item[field.id] = clean(String(value ?? ""), field.type === "longtext" ? 120_000 : 160);
  }
  for (const field of config.fields) {
    if (item[field.id] !== undefined) continue;
    item[field.id] = field.type === "checkbox" ? false : field.type === "select" ? field.options[0] : "";
  }
  for (const field of config.fields) if (field.required && !item[field.id]) throw new Error(`${field.label} requis.`);
  // Archivée dès qu'elle atteint la valeur d'archive (ex. Posté), ressortie si on la remet en arrière.
  if (config.archive) {
    const reached = item[config.archive.field] === config.archive.value;
    item.archivedAt = reached ? (previous.archivedAt || new Date().toISOString()) : null;
  }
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

  // Where an item's image lives on disk, with the root it must stay confined to.
  async image(module, itemId, fieldId) {
    const field = module.tracker.fields.find((entry) => entry.id === fieldId && entry.type === "image");
    const item = field && (await this.read(module.id)).find((entry) => entry.id === itemId);
    const value = item?.[field.id];
    if (!value) throw Object.assign(new Error("Image introuvable."), { statusCode: 404 });
    const upload = value.startsWith("upload:");
    const root = upload ? this.imagesDir(module.id) : module.projectRoot;
    const file = path.resolve(root, upload ? value.slice(7) : value);
    if (!file.startsWith(`${path.resolve(root)}${path.sep}`)) throw Object.assign(new Error("Image introuvable."), { statusCode: 404 });
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile() || stat.size > IMAGE_MAX) throw Object.assign(new Error("Image introuvable."), { statusCode: 404 });
    return { file, root, type: IMAGE_TYPES[path.extname(file).slice(1).toLowerCase()] };
  }

  async saveImage(moduleId, config, itemId, fieldId, buffer) {
    if (!config.fields.some((entry) => entry.id === fieldId && entry.type === "image")) throw new Error("Champ image introuvable.");
    const kind = imageKind(buffer);
    if (!kind) throw new Error("Format d'image non pris en charge (PNG, JPEG, WebP ou GIF).");
    if (buffer.length > IMAGE_MAX) throw new Error("Image trop lourde (15 Mo maximum).");
    const name = `${crypto.randomUUID()}.${kind}`;
    await fs.mkdir(this.imagesDir(moduleId), { recursive: true });
    await fs.writeFile(path.join(this.imagesDir(moduleId), name), buffer);
    try { return await this.edit(moduleId, config, itemId, { [fieldId]: `upload:${name}` }); }
    catch (error) { await fs.rm(path.join(this.imagesDir(moduleId), name), { force: true }); throw error; }
  }

  // Uploads no longer referenced by any item are deleted (replaced, cleared or item removed).
  async dropUploads(moduleId, before, after) {
    const kept = new Set(after.flatMap((item) => Object.values(item)).filter((value) => typeof value === "string" && value.startsWith("upload:")));
    const gone = before.flatMap((item) => Object.values(item)).filter((value) => typeof value === "string" && UPLOAD_VALUE.test(value) && !kept.has(value));
    await Promise.all(gone.map((value) => fs.rm(path.join(this.imagesDir(moduleId), value.slice(7)), { force: true })));
  }

  async load(moduleId) {
    const data = JSON.parse(await fs.readFile(this.file(moduleId), "utf8").catch(() => "{}"));
    return { items: Array.isArray(data.items) ? data.items : [], tags: data.tags && typeof data.tags === "object" ? data.tags : {} };
  }

  async read(moduleId) {
    return (await this.load(moduleId)).items;
  }

  // Écritures en file par module: deux modifications rapprochées ne s'écrasent pas.
  update(moduleId, change) {
    const run = (this.queues.get(moduleId) || Promise.resolve()).then(async () => {
      const current = await this.load(moduleId);
      const result = await change(current.items, current.tags);
      await fs.mkdir(this.directory, { recursive: true });
      const target = this.file(moduleId);
      const temp = `${target}.${process.pid}.tmp`;
      await fs.writeFile(temp, JSON.stringify({ moduleId, items: result.items ?? current.items, tags: result.tags ?? current.tags }, null, 1));
      await fs.rename(temp, target);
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

  // Tags ajoutés par l'utilisateur pour un champ de choix ouvert (ex. type de vidéo); les éléments gardent leur valeur si le tag est retiré.
  async setTags(moduleId, config, fieldId, list) {
    const field = config.fields.find((entry) => entry.id === fieldId && entry.type === "select" && entry.allowCustom);
    if (!field) throw new Error("Ce champ n'accepte pas de tags.");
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
      if (items.length >= MAX_ITEMS) throw new Error("Suivi plein.");
      const now = new Date().toISOString();
      const bottom = items.reduce((max, entry, index) => Math.max(max, Number.isFinite(entry.position) ? entry.position : index), -1);
      const item = { ...trackerItem(config, input), id: crypto.randomUUID(), position: bottom + 1, createdAt: now, updatedAt: now };
      return { items: [...items, item], value: item };
    });
  }

  async edit(moduleId, config, itemId, input) {
    return this.update(moduleId, (items) => {
      const index = items.findIndex((item) => item.id === itemId);
      if (index < 0) throw new Error("Élément introuvable.");
      const item = { ...trackerItem(config, input, items[index]), updatedAt: new Date().toISOString() };
      const next = [...items];
      next[index] = item;
      return { items: next, value: item };
    });
  }

  // Ordre choisi à la main (glisser-déposer): les éléments absents de la liste gardent leur place relative, après.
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

  async remove(moduleId, itemId) {
    return this.update(moduleId, (items) => {
      if (!items.some((item) => item.id === itemId)) throw new Error("Élément introuvable.");
      return { items: items.filter((item) => item.id !== itemId), value: { removed: itemId } };
    });
  }
}
