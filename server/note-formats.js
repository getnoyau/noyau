// SPDX-License-Identifier: AGPL-3.0-only
// Formats d'échange des notes : Markdown (front matter), dossier Obsidian, export Notion, Evernote (ENEX),
// pages HTML de OneNote ; plus un zip minimal (lecture et écriture) pour ne dépendre d'aucun paquet.
import crypto from "node:crypto";
import zlib from "node:zlib";
import { MAX_NOTE_FILE_BYTES, fileId, fileMarkdown, fileName as attachmentName, fileRefs, isAttachment, typeOf } from "./note-files.js";

export const MAX_IMPORT_FILES = 2_000;
const MAX_ENTRY_BYTES = 20 * 1024 * 1024;

export const hash = (text) => crypto.createHash("sha256").update(String(text)).digest("hex").slice(0, 16);

// --- Entités et HTML -> Markdown -------------------------------------------------------------

const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", mdash: "—", ndash: "–", laquo: "«", raquo: "»", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", eacute: "é", egrave: "è", ecirc: "ê", agrave: "à", ccedil: "ç", ocirc: "ô", ucirc: "û", icirc: "î", euro: "€", copy: "©", bull: "•" };
export function decodeEntities(text) {
  return String(text).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code) => {
    if (code[0] === "#") {
      const value = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(value) && value > 0 && value < 0x110000 ? String.fromCodePoint(value) : match;
    }
    return NAMED[code.toLowerCase()] ?? match;
  });
}

const VOID = new Set(["br", "hr", "img", "input", "meta", "link", "col", "en-todo", "en-media", "en-crypt", "object"]);
const BLOCK = new Set(["p", "div", "section", "article", "header", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "pre", "blockquote", "table", "tr", "hr", "body", "en-note", "html"]);

// Arbre minimal : suffisant pour l'ENML et le HTML de OneNote, tolérant aux balises mal fermées.
export function parseHtml(html) {
  const root = { tag: "#root", attrs: {}, children: [] };
  const stack = [root];
  const source = String(html).replace(/<!--[\s\S]*?-->/g, "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<\?[\s\S]*?\?>/g, "").replace(/<!DOCTYPE[^>]*>/gi, "");
  const pattern = /<\/?([a-zA-Z][\w:-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+|<)/g;
  let match;
  while ((match = pattern.exec(source))) {
    const top = stack[stack.length - 1];
    if (match[4] !== undefined) { top.children.push({ text: decodeEntities(match[4]) }); continue; }
    const tag = match[1].toLowerCase();
    if (match[0][1] === "/") {
      const index = stack.map((node) => node.tag).lastIndexOf(tag);
      if (index > 0) stack.length = index;
      continue;
    }
    const attrs = {};
    for (const attr of match[2].matchAll(/([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) attrs[attr[1].toLowerCase()] = decodeEntities(attr[2] ?? attr[3] ?? attr[4] ?? "");
    const node = { tag, attrs, children: [] };
    top.children.push(node);
    if (tag === "script" || tag === "style") {
      const end = source.toLowerCase().indexOf(`</${tag}`, pattern.lastIndex);
      pattern.lastIndex = end < 0 ? source.length : end;
      continue;
    }
    if (!match[3] && !VOID.has(tag)) stack.push(node);
  }
  return root;
}

const textOf = (node) => (node.text !== undefined ? node.text : node.children.map(textOf).join(""));
const squash = (text) => text.replace(/[ \t\r\n ]+/g, " ");
const escapeInline = (text) => text.replace(/([\\`*_[\]])/g, "\\$1");

function inline(nodes, ctx) {
  let out = "";
  for (const node of nodes) {
    if (node.text !== undefined) { out += ctx.pre ? node.text : escapeInline(squash(node.text)); continue; }
    const { tag, attrs } = node;
    const inner = () => inline(node.children, ctx);
    const style = String(attrs.style || "");
    if (tag === "br") out += ctx.pre ? "\n" : "  \n";
    else if (tag === "b" || tag === "strong" || /font-weight:\s*(bold|[6-9]00)/i.test(style) && tag === "span") { const value = inner(); out += value.trim() ? `**${value.trim()}**` : value; }
    else if (tag === "i" || tag === "em" || /font-style:\s*italic/i.test(style) && tag === "span") { const value = inner(); out += value.trim() ? `*${value.trim()}*` : value; }
    else if (tag === "s" || tag === "strike" || tag === "del") { const value = inner(); out += value.trim() ? `~~${value.trim()}~~` : value; }
    else if (tag === "code") out += `\`${textOf(node).replace(/`/g, "'")}\``;
    else if (tag === "a") {
      const label = inner().trim() || attrs.href || "";
      const href = attrs.href || "";
      out += /^(https?:|mailto:)/i.test(href) ? `[${label}](${href.replace(/\)/g, "%29")})` : label;
    } else if (tag === "img" || tag === "en-media" || tag === "object") {
      const file = ctx.media?.(node);
      if (file) out += file;
      else if (tag === "img") out += attrs.alt ? `[image : ${escapeInline(attrs.alt)}]` : "[image]";
      else out += `[pièce jointe${attrs["data-attachment"] ? ` : ${escapeInline(attrs["data-attachment"])}` : ""}]`;
    }
    else if (tag === "en-todo") out += attrs.checked === "true" ? "[x] " : "[ ] ";
    else if (BLOCK.has(tag)) out += `\n${block([node], ctx).trim()}\n`;
    else out += inner();
  }
  return out;
}

function listItems(node, ctx, ordered) {
  let index = 0;
  const lines = [];
  for (const child of node.children) {
    if (child.tag !== "li") { const loose = block([child], ctx).trim(); if (loose) lines.push(loose); continue; }
    index += 1;
    const nested = child.children.filter((item) => item.tag === "ul" || item.tag === "ol");
    const own = child.children.filter((item) => !nested.includes(item));
    let text = squash(inline(own, ctx)).trim();
    const todo = child.attrs["data-tag"]?.startsWith("to-do");
    if (todo && !/^\[[ x]\] /.test(text)) text = `${child.attrs["data-tag"].includes("completed") ? "[x]" : "[ ]"} ${text}`;
    lines.push(`${ordered ? `${index}.` : "-"} ${text}`);
    for (const sub of nested) lines.push(listItems(sub, ctx, sub.tag === "ol").split("\n").map((line) => `  ${line}`).join("\n"));
  }
  return lines.join("\n");
}

function table(node, ctx) {
  const rows = [];
  const walk = (item) => { for (const child of item.children || []) { if (child.tag === "tr") rows.push(child); else if (child.tag) walk(child); } };
  walk(node);
  const cells = rows.map((row) => row.children.filter((cell) => cell.tag === "td" || cell.tag === "th").map((cell) => squash(inline(cell.children, ctx)).trim().replace(/\|/g, "\\|") || " "));
  const width = Math.max(0, ...cells.map((row) => row.length));
  if (!width) return "";
  const line = (row) => `| ${Array.from({ length: width }, (_, i) => row[i] ?? " ").join(" | ")} |`;
  return [line(cells[0]), `| ${Array(width).fill("---").join(" | ")} |`, ...cells.slice(1).map(line)].join("\n");
}

function block(nodes, ctx) {
  const parts = [];
  let run = [];
  const flush = () => { const text = squash(inline(run, ctx)).replace(/ *\n */g, "\n").trim(); if (text) parts.push(text); run = []; };
  for (const node of nodes) {
    if (node.text !== undefined || !BLOCK.has(node.tag)) { run.push(node); continue; }
    flush();
    const { tag } = node;
    if (/^h[1-6]$/.test(tag)) { const text = squash(inline(node.children, ctx)).trim(); if (text) parts.push(`${"#".repeat(Number(tag[1]))} ${text}`); }
    else if (tag === "ul" || tag === "ol") { const text = listItems(node, ctx, tag === "ol"); if (text) parts.push(text); }
    else if (tag === "pre") parts.push(`\`\`\`\n${textOf(node).replace(/\n+$/, "")}\n\`\`\``);
    else if (tag === "blockquote") { const text = block(node.children, ctx); if (text) parts.push(text.split("\n").map((line) => `> ${line}`).join("\n")); }
    else if (tag === "table") { const text = table(node, ctx); if (text) parts.push(text); }
    else if (tag === "hr") parts.push("---");
    else if (tag === "li") parts.push(`- ${squash(inline(node.children, ctx)).trim()}`);
    else { const text = block(node.children, ctx); if (text) parts.push(text); }
  }
  flush();
  return parts.join("\n\n");
}

// media(node) : Markdown d'une image ou pièce jointe récupérée (ou null pour un repère texte).
export function htmlToMarkdown(html, { media } = {}) {
  const root = parseHtml(html);
  const find = (node, tag) => { if (node.tag === tag) return node; for (const child of node.children || []) { const hit = find(child, tag); if (hit) return hit; } return null; };
  const body = find(root, "en-note") || find(root, "body") || root;
  return block(body.children, { pre: false, media }).replace(/\n{3,}/g, "\n\n").trim();
}

export function htmlTitle(html) {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(String(html));
  return match ? squash(decodeEntities(match[1])).trim() : "";
}

// --- Markdown, front matter, Obsidian, Notion ------------------------------------------------

const scalar = (raw) => {
  const value = raw.trim();
  if (/^(["']).*\1$/.test(value)) return value.slice(1, -1);
  if (/^\[.*\]$/.test(value)) return value.slice(1, -1).split(",").map((item) => scalar(item)).filter((item) => item !== "");
  return value;
};

// Sous-ensemble YAML des front matter usuels : « clé: valeur », listes en ligne ou à tirets.
export function parseFrontMatter(text) {
  const source = String(text).replace(/^﻿/, "");
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(source);
  if (!match) return { data: {}, body: source };
  const data = {};
  let current = null;
  for (const line of match[1].split(/\r?\n/)) {
    const item = /^\s+-\s+(.*)$/.exec(line) || /^-\s+(.*)$/.exec(line);
    if (item && current) { if (!Array.isArray(data[current])) data[current] = []; data[current].push(scalar(item[1])); continue; }
    const pair = /^([\w.-]+)\s*:\s*(.*)$/.exec(line);
    if (!pair) continue;
    current = pair[1].toLowerCase();
    data[current] = pair[2].trim() === "" ? [] : scalar(pair[2]);
  }
  return { data, body: source.slice(match[0].length) };
}

const yamlValue = (value) => (/^[\p{L}\p{N} _./-]+$/u.test(value) && !/^\s|\s$/.test(value) && !/^(true|false|null|\d+)$/i.test(value) ? value : JSON.stringify(value));

export function toFrontMatter(data) {
  const lines = [];
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length)) continue;
    lines.push(Array.isArray(value) ? `${key}: [${value.map(yamlValue).join(", ")}]` : `${key}: ${yamlValue(String(value))}`);
  }
  return lines.length ? `---\n${lines.join("\n")}\n---\n\n` : "";
}

const NOTION_ID = /\s+[0-9a-f]{32}$/i;
const stripNotionId = (name) => name.replace(NOTION_ID, "");
const toTime = (value) => {
  if (!value) return null;
  const compact = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(String(value));
  const time = compact ? Date.UTC(+compact[1], +compact[2] - 1, +compact[3], +compact[4], +compact[5], +compact[6]) : Date.parse(String(value));
  return Number.isFinite(time) ? time : null;
};
const asList = (value) => (Array.isArray(value) ? value : typeof value === "string" && value ? value.split(/[,\s]+/) : []).map((tag) => String(tag).replace(/^#/, "").trim()).filter(Boolean);

// Chemins relatifs sûrs : pas d'absolu, pas de « .. », séparateurs normalisés.
export function cleanPath(value) {
  return String(value || "").replace(/\\/g, "/").split("/").filter((part) => part && part !== "." && part !== "..").join("/");
}

/**
 * Fichiers Markdown -> éléments à importer.
 * format : markdown (fichiers isolés), obsidian (dossier : sous-dossiers = dossiers Noyau), notion (export Markdown & CSV).
 */
// Images et pièces jointes citées par une note : chemin relatif, ou nom seul comme le résout Obsidian.
function attachmentPool(files) {
  const byPath = new Map();
  const byName = new Map();
  for (const file of files) {
    if (!isAttachment(file.path)) continue;
    const key = cleanPath(file.path).toLowerCase();
    byPath.set(key, file);
    const name = key.split("/").pop();
    if (!byName.has(name)) byName.set(name, file);
  }
  return { byPath, byName, size: byPath.size };
}

function resolveAttachment(pool, noteDir, ref) {
  let target = String(ref || "").trim().replace(/^<|>$/g, "").split("#")[0];
  try { target = decodeURIComponent(target); } catch { /* chemin déjà décodé */ }
  if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("/") || !isAttachment(target)) return null;
  const parts = [];
  for (const part of [...noteDir, ...target.split("/")]) {
    if (part === "..") parts.pop(); else if (part && part !== ".") parts.push(part);
  }
  return pool.byPath.get(parts.join("/").toLowerCase()) || pool.byName.get(target.split("/").pop().toLowerCase()) || null;
}

// Réécrit les références vers des fichiers de l'import en liens Noyau, et collecte les fichiers.
function linkAttachments(body, pool, noteDir, files) {
  if (!pool.size) return body;
  const attach = (file, label) => {
    const name = attachmentName(file.path);
    const id = fileId(file.data);
    if (!files.some((entry) => entry.id === id)) files.push({ id, data: file.data });
    return fileMarkdown(id, name, label);
  };
  let out = body.replace(/(!?)\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|([^\]\n]*))?\]\]/g, (match, embed, target, alias) => {
    const file = resolveAttachment(pool, noteDir, target);
    if (!file) return match;
    return attach(file, alias && !/^\d+(x\d+)?$/.test(alias.trim()) ? alias.trim() : "");
  });
  out = out.replace(/(!?)\[([^\]\n]*)\]\((<[^>\n]+>|[^)\s]+)(?:\s+"[^"\n]*")?\)/g, (match, embed, label, target) => {
    const file = resolveAttachment(pool, noteDir, target);
    return file ? attach(file, label) : match;
  });
  return out;
}

export function markdownItems(files, format = "markdown", attachments = []) {
  const pool = attachmentPool(attachments);
  const items = [];
  const notion = format === "notion";
  const markdown = files.filter((file) => /\.(md|markdown|txt)$/i.test(file.path));
  // Racine commune d'un dossier choisi : « Coffre/Projets/a.md » -> dossier « Projets ».
  const roots = markdown.map((file) => cleanPath(file.path).split("/"));
  const common = roots.length > 1 ? roots[0].slice(0, -1).filter((part, index) => roots.every((parts) => parts.length > index + 1 && parts[index] === part)).length : Math.max(0, (roots[0]?.length || 1) - 1);
  for (const file of markdown) {
    const parts = cleanPath(file.path).split("/");
    if (parts.some((part) => part.startsWith(".") || part === "node_modules")) continue;
    const name = parts.pop().replace(/\.(md|markdown|txt)$/i, "");
    const { data, body: raw } = parseFrontMatter(file.text);
    let body = raw.replace(/\r\n/g, "\n");
    let title = String(data.title || "").trim() || (notion ? stripNotionId(name) : name);
    if (notion) {
      const heading = /^#\s+(.+)\n+/.exec(body);
      if (heading && heading[1].trim() === title) body = body.slice(heading[0].length);
      body = body.replace(/\[([^\]]+)\]\(([^)]+?)\.md\)/g, (match, label, target) => (/^https?:/i.test(target) ? match : `[[${stripNotionId(decodeURIComponent(target).split("/").pop())}]]`));
    }
    const linked = [];
    body = linkAttachments(body, pool, parts, linked);
    const folderParts = parts.slice(common).map((part) => (notion ? stripNotionId(part) : part));
    items.push({
      key: `${format}:${cleanPath(file.path)}`,
      title, body: body.trim(), files: linked,
      tags: [...new Set([...asList(data.tags), ...asList(data.tag)])],
      folder: format === "markdown" && !folderParts.length ? "" : folderParts.join("/"),
      createdAt: toTime(data.created || data.date || data.created_at), updatedAt: toTime(data.updated || data.modified || data.updated_at),
    });
  }
  return items;
}

// --- Evernote (ENEX) --------------------------------------------------------------------------

export function enexItems(xml, fileName = "evernote.enex") {
  const items = [];
  const stack = String(cleanPath(fileName)).replace(/\.enex$/i, "").split("/").pop();
  for (const [, note] of String(xml).matchAll(/<note>([\s\S]*?)<\/note>/g)) {
    const pick = (tag) => { const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(note); return match ? decodeEntities(match[1].replace(/^<!\[CDATA\[|\]\]>$/g, "")).trim() : ""; };
    const content = /<content>([\s\S]*?)<\/content>/.exec(note);
    const enml = content ? content[1].replace(/^\s*<!\[CDATA\[/, "").replace(/\]\]>\s*$/, "") : "";
    const title = pick("title") || "Note Evernote";
    const created = pick("created");
    const resources = new Map();
    for (const [, resource] of note.matchAll(/<resource>([\s\S]*?)<\/resource>/g)) {
      const raw = /<data[^>]*>([\s\S]*?)<\/data>/.exec(resource);
      if (!raw) continue;
      const data = Buffer.from(raw[1].replace(/\s+/g, ""), "base64");
      if (!data.length || data.length > MAX_NOTE_FILE_BYTES) continue;
      const mime = (/<mime>([\s\S]*?)<\/mime>/.exec(resource)?.[1] || "").trim();
      const named = /<file-name>([\s\S]*?)<\/file-name>/.exec(resource);
      resources.set(crypto.createHash("md5").update(data).digest("hex"), { data, name: attachmentName(named ? decodeEntities(named[1]).trim() : mime.startsWith("image/") ? "image" : "piece-jointe", mime) });
    }
    const linked = [];
    const media = (node) => {
      const found = node.tag === "en-media" ? resources.get(String(node.attrs.hash || "").toLowerCase()) : dataUri(node.attrs.src);
      if (!found) return null;
      const id = fileId(found.data);
      if (!linked.some((entry) => entry.id === id)) linked.push({ id, data: found.data });
      return fileMarkdown(id, found.name, node.attrs.alt || "");
    };
    items.push({
      key: `enex:${hash(`${title}\n${created}`)}`,
      title, body: htmlToMarkdown(enml, { media }), files: linked,
      tags: [...note.matchAll(/<tag>([\s\S]*?)<\/tag>/g)].map((match) => decodeEntities(match[1]).trim()).filter(Boolean),
      folder: stack === "evernote" ? "" : stack,
      createdAt: toTime(created), updatedAt: toTime(pick("updated")),
    });
  }
  return items;
}

// Image intégrée « data:image/png;base64,… ».
export function dataUri(src) {
  const match = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(String(src || ""));
  if (!match) return null;
  const data = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
  return data.length && data.length <= MAX_NOTE_FILE_BYTES ? { data, name: attachmentName("image", match[1].toLowerCase()) } : null;
}

// --- Export -----------------------------------------------------------------------------------

const safeName = (value, fallback) => (String(value || "").replace(/[\u0000-\u001f<>:"/\\|?*]+/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "").slice(0, 120) || fallback);

// Une note -> chemin « Carnet/dossier/Titre.md » ; les doublons de nom reçoivent un suffixe.
// attachments (id -> contenu) : fichiers joints, rangés dans « Carnet/_fichiers » et cités en chemin relatif.
export function exportFiles(notes, notebookName, attachments = new Map()) {
  const used = new Set();
  const placed = new Map();
  const extra = [];
  const out = notes.map((note) => {
    const dir = [safeName(notebookName(note.notebookId), "Notes"), ...String(note.folder || "").split("/").filter(Boolean).map((part) => safeName(part, "dossier"))].join("/");
    const base = safeName(note.title, "Sans titre");
    let file = `${dir}/${base}.md`;
    for (let index = 2; used.has(file.toLowerCase()); index += 1) file = `${dir}/${base} (${index}).md`;
    used.add(file.toLowerCase());
    const front = toFrontMatter({ title: note.title, tags: note.tags || [], created: new Date(note.createdAt).toISOString(), updated: new Date(note.updatedAt).toISOString(), noyau: note.id });
    let body = note.body || "";
    const root = dir.split("/")[0];
    const up = "../".repeat(dir.split("/").length - 1);
    for (const ref of fileRefs(body)) {
      const data = attachments.get(ref.id);
      if (!data) continue;
      const key = `${root}/${ref.id}`;
      if (!placed.has(key)) {
        const target = `${root}/_fichiers/${ref.id.slice(0, 8)}-${safeName(ref.name, "fichier")}`;
        placed.set(key, target);
        extra.push({ path: target, data });
      }
      body = body.split(`](${ref.url})`).join(`](${encodeURI(`${up}${placed.get(key).slice(root.length + 1)}`)})`);
    }
    return { path: file, data: Buffer.from(`${front}${body}\n`, "utf8") };
  });
  return [...out, ...extra];
}

// --- Zip --------------------------------------------------------------------------------------

export function readZip(buffer) {
  const data = Buffer.from(buffer);
  let end = -1;
  for (let index = data.length - 22; index >= Math.max(0, data.length - 65_557); index -= 1) if (data.readUInt32LE(index) === 0x06054b50) { end = index; break; }
  if (end < 0) throw Object.assign(new Error("Archive zip illisible."), { statusCode: 400 });
  const count = data.readUInt16LE(end + 10);
  if (count > MAX_IMPORT_FILES * 4) throw Object.assign(new Error("Archive trop volumineuse."), { statusCode: 413 });
  let offset = data.readUInt32LE(end + 16);
  const entries = [];
  let total = 0;
  for (let index = 0; index < count; index += 1) {
    if (data.readUInt32LE(offset) !== 0x02014b50) throw Object.assign(new Error("Archive zip corrompue."), { statusCode: 400 });
    const flags = data.readUInt16LE(offset + 8);
    const method = data.readUInt16LE(offset + 10);
    const csize = data.readUInt32LE(offset + 20);
    const size = data.readUInt32LE(offset + 24);
    const nameLength = data.readUInt16LE(offset + 28);
    const extra = data.readUInt16LE(offset + 30);
    const comment = data.readUInt16LE(offset + 32);
    const local = data.readUInt32LE(offset + 42);
    const rawName = data.subarray(offset + 46, offset + 46 + nameLength);
    const name = (flags & 0x800 ? rawName.toString("utf8") : rawName.toString("latin1"));
    offset += 46 + nameLength + extra + comment;
    if (name.endsWith("/") || flags & 1) continue;
    if (size > MAX_ENTRY_BYTES || (total += size) > MAX_ENTRY_BYTES * 10) throw Object.assign(new Error("Archive trop volumineuse."), { statusCode: 413 });
    const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
    const compressed = data.subarray(start, start + csize);
    let content;
    if (method === 0) content = compressed;
    else if (method === 8) content = zlib.inflateRawSync(compressed, { maxOutputLength: MAX_ENTRY_BYTES });
    else continue;
    entries.push({ path: cleanPath(name), data: content });
  }
  return entries;
}

export function writeZip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  const stamp = new Date();
  const time = (stamp.getHours() << 11) | (stamp.getMinutes() << 5) | (stamp.getSeconds() >> 1);
  const date = ((stamp.getFullYear() - 1980) << 9) | ((stamp.getMonth() + 1) << 5) | stamp.getDate();
  for (const file of files) {
    const name = Buffer.from(cleanPath(file.path), "utf8");
    const raw = Buffer.from(file.data);
    const packed = zlib.deflateRawSync(raw);
    const crc = zlib.crc32(raw);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(0x800, 6); header.writeUInt16LE(8, 8);
    header.writeUInt16LE(time, 10); header.writeUInt16LE(date, 12); header.writeUInt32LE(crc, 14); header.writeUInt32LE(packed.length, 18); header.writeUInt32LE(raw.length, 22); header.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(0x800, 8); entry.writeUInt16LE(8, 10);
    entry.writeUInt16LE(time, 12); entry.writeUInt16LE(date, 14); entry.writeUInt32LE(crc, 16); entry.writeUInt32LE(packed.length, 20); entry.writeUInt32LE(raw.length, 24); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(offset, 42);
    locals.push(header, name, packed);
    central.push(entry, name);
    offset += header.length + name.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

// --- Markdown -> HTML (pages envoyées à OneNote) ---------------------------------------------

const escapeHtml = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// parts(id) : nom de la partie multipart qui porte le fichier envoyé avec la page, sinon repère texte.
function inlineHtml(text, parts = null) {
  const part = (id) => (parts ? parts(id) : null);
  const codes = [];
  let out = escapeHtml(text).replace(/`([^`]+)`/g, (_, code) => { codes.push(code); return `\u0000${codes.length - 1}\u0000`; });
  out = out
    .replace(/!\[([^\]]*)\]\((https:\/\/[^\s)]+)\)/g, '<img src="$2" alt="$1"/>')
    .replace(/!\[([^\]]*)\]\(\/api\/notes\/files\/([0-9a-f]{32})[^\s)]*\)/g, (_, alt, id) => (part(id) ? `<img src="name:${part(id)}" alt="${alt}"/>` : `[image${alt ? ` : ${alt}` : ""}]`))
    .replace(/\[([^\]]+)\]\(\/api\/notes\/files\/([0-9a-f]{32})\/?([^\s)]*)\)/g, (_, label, id, encoded) => {
      if (!part(id)) return label;
      const name = attachmentName(safeUriDecode(encoded) || label);
      return `<object data-attachment="${escapeHtml(name)}" data="name:${part(id)}" type="${typeOf(name)}"/>`;
    })
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, label) => label || target)
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<i>$2</i>").replace(/~~([^~]+)~~/g, "<s>$1</s>")
    .replace(/\\([\\`*_[\]])/g, "$1");
  return out.replace(/\u0000(\d+)\u0000/g, (_, index) => `<code>${codes[Number(index)]}</code>`);
}

function safeUriDecode(value) { try { return decodeURIComponent(value); } catch { return value; } }

export function markdownToHtml(markdown, { parts = null } = {}) {
  const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let list = null;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^```/.test(line)) {
      close();
      const code = [];
      for (index += 1; index < lines.length && !/^```/.test(lines[index]); index += 1) code.push(lines[index]);
      out.push(`<pre>${escapeHtml(code.join("\n"))}</pre>`);
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const item = /^\s*(?:([-*+])|(\d+)[.)])\s+(.*)$/.exec(line);
    if (heading) { close(); out.push(`<h${heading[1].length}>${inlineHtml(heading[2], parts)}</h${heading[1].length}>`); }
    else if (item) {
      const kind = item[1] ? "ul" : "ol";
      if (list !== kind) { close(); out.push(`<${kind}>`); list = kind; }
      const todo = /^\[([ xX])\]\s+(.*)$/.exec(item[3]);
      out.push(todo ? `<li data-tag="${todo[1] === " " ? "to-do" : "to-do:completed"}">${inlineHtml(todo[2], parts)}</li>` : `<li>${inlineHtml(item[3], parts)}</li>`);
    } else if (/^>\s?/.test(line)) { close(); out.push(`<blockquote>${inlineHtml(line.replace(/^>\s?/, ""), parts)}</blockquote>`); }
    else if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { close(); out.push("<hr/>"); }
    else if (!line.trim()) close();
    else { close(); out.push(`<p>${inlineHtml(line, parts)}</p>`); }
  }
  close();
  return out.join("\n");
}
