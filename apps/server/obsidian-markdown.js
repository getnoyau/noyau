// SPDX-License-Identifier: AGPL-3.0-only
// Obsidian note format: front matter kept byte for byte, and links converted between the vault ([[Note]], ![[image.png]])
// and Noyau (?note=<id> links, /api/notes/files/<id>/<name> attachments).
import crypto from "node:crypto";
import path from "node:path";
import { parseFrontMatter } from "./note-formats.js";
import { fileMarkdown, isAttachment, isImage } from "./note-files.js";

const WIKI_LINK = /(!?)\[\[([^\]\n|#^]+?)(#[^\]\n|]*)?(?:\|([^\]\n]*))?\]\]/g;
const MARKDOWN_LINK = /(!?)\[([^\]\n]*)\]\((<[^>\n]+>|[^)\s]+)\)/g;
// A URL with a scheme, or an absolute, query or anchor link: never an attachment of the vault.
const NOT_A_VAULT_FILE = /^[a-z][a-z0-9+.-]*:|^[?#/]/i;
const CODE_PARTS = /(^(?:```|~~~)[^\n]*\n[\s\S]*?^(?:```|~~~)[ \t]*$|`[^`\n]+`)/m;
// YAML scalars that would change type or meaning without quotes.
const YAML_RESERVED = /^(true|false|null|yes|no|~|\d[\d.]*)$/i;

export function digest(data) {
  return crypto.createHash("sha256").update(data).digest("hex").slice(0, 32);
}

export function lower(value) {
  return String(value).toLowerCase();
}

// File name without folder and without ".md".
export function stem(file) {
  return path.posix.basename(file).replace(/\.md$/i, "");
}

// Folder of a vault path, "" at the root.
export function dirOf(file) {
  const dir = path.posix.dirname(file);
  return dir === "." ? "" : dir;
}

export function isNote(file) {
  return /\.md$/i.test(file);
}

export function isTracked(file) {
  return isNote(file) || isAttachment(file);
}

function isRefusedSegment(part) {
  return part === ".." || part.startsWith(".") || part === "node_modules" || /[\u0000-\u001f]/.test(part);
}

// Relative vault path: "/" separators, no "..", no hidden segment (.obsidian, .trash, temporaries).
export function vaultPath(value) {
  const parts = String(value || "").replace(/\\/g, "/").split("/").filter((part) => part && part !== ".");
  if (!parts.length || parts.some(isRefusedSegment)) return null;
  return parts.join("/");
}

// A file or folder name safe on every system: no control or reserved character, no leading dot, no trailing dot or space.
export function safeSegment(value, fallback) {
  const clean = String(value || "")
    .replace(/[\u0000-\u001f<>:"/\\|?*#^[\]]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .replace(/[. ]+$/, "")
    .slice(0, 120);
  return clean || fallback;
}

// Where a Noyau note is written in the vault: its folder, then its title.
export function notePath(note) {
  const folders = String(note.folder || "").split("/").filter(Boolean).map((part) => safeSegment(part, "dossier"));
  return [...folders, `${safeSegment(note.title, "Sans titre")}.md`].join("/");
}

// `wanted`, or "name 2.ext", "name 3.ext"… when taken (case-insensitive); the result is added to `taken`.
export function uniquePath(wanted, taken) {
  const ext = path.posix.extname(wanted);
  const base = wanted.slice(0, wanted.length - ext.length);
  let candidate = wanted;
  for (let index = 2; taken.has(lower(candidate)); index += 1) candidate = `${base} ${index}${ext}`;
  taken.add(lower(candidate));
  return candidate;
}

// Attachment folder (.obsidian/app.json attachmentFolderPath): "/" root, "./" the note's folder.
export function attachmentDir(setting, noteDir) {
  const value = String(setting ?? "/").trim();
  if (!value || value === "/") return "";
  if (value === "./" || value === ".") return noteDir;
  if (value.startsWith("./")) return vaultPath([noteDir, value.slice(2)].filter(Boolean).join("/")) || noteDir;
  return vaultPath(value) || "";
}

// Lossless split: raw front matter, separator, body (LF), end of file.
export function splitNote(text) {
  const source = String(text).replace(/^﻿/, "").replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?)\n?---[ \t]*(?:\n|$)/.exec(source);
  const front = match ? match[1] : null;
  const rest = match ? source.slice(match[0].length) : source;
  const lead = /^\n*/.exec(rest)[0];
  const trail = /\n*$/.exec(rest.slice(lead.length))[0];
  const body = rest.slice(lead.length, rest.length - trail.length);
  const data = front === null ? {} : parseFrontMatter(`---\n${front}\n---\n`).data;
  return { front, lead, body, trail, data };
}

function yamlItem(value) {
  const isPlain = /^[\p{L}\p{N}_/-][\p{L}\p{N} _./-]*$/u.test(value) && !/\s$/.test(value) && !YAML_RESERVED.test(value);
  return isPlain ? value : JSON.stringify(value);
}

function tagLines(key, tags, isInline) {
  if (!tags.length) return [];
  if (isInline) return [`${key}: [${tags.map(yamlItem).join(", ")}]`];
  return [`${key}:`, ...tags.map((tag) => `  - ${yamlItem(tag)}`)];
}

// Replaces the "tags" (or "tag") key keeping all other lines and the style (inline or dashed list).
export function mergeFront(front, tags) {
  const hasFront = front !== null && front !== undefined;
  const lines = hasFront ? String(front).split("\n") : [];
  const start = lines.findIndex((line) => /^(tags|tag)\s*:/i.test(line));
  let end = start;
  if (start >= 0) {
    while (end + 1 < lines.length && (/^\s+\S/.test(lines[end + 1]) || /^-\s/.test(lines[end + 1]))) end += 1;
  }
  const key = start >= 0 ? /^(\w+)/.exec(lines[start])[1] : "tags";
  const isInline = start >= 0 && /:\s*\[/.test(lines[start]);
  const block = tagLines(key, tags, isInline);
  if (start >= 0) lines.splice(start, end - start + 1, ...block);
  else lines.push(...block);
  const text = lines.join("\n");
  // An empty front matter that was there stays (as an empty block); none is created for nothing.
  return text.trim() || (hasFront && !tags.length && start < 0) ? text : null;
}

export function joinNote({ front, lead = "\n", body, trail = "\n" }) {
  const head = front === null || front === undefined ? "" : `---\n${front}${front ? "\n" : ""}---\n`;
  const text = String(body || "");
  const gap = head && text ? lead || "\n" : "";
  const end = text ? trail || "\n" : "";
  return `${head}${gap}${text}${end}`;
}

// Applies fn to the text outside code blocks and spans (links are never converted there).
function outsideCode(text, fn) {
  return String(text).split(CODE_PARTS).map((part, index) => (index % 2 ? part : fn(part))).join("");
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

// Path part of a Markdown link target: brackets, anchor and URL encoding removed.
function linkFile(target) {
  return safeDecode(target.replace(/^<|>$/g, "").split("#")[0]);
}

function noteLink(label, id, anchor) {
  const section = anchor ? `#${encodeURIComponent(anchor.slice(1))}` : "";
  return `[${label.replace(/[[\]]/g, "")}](?note=${encodeURIComponent(id)}${section})`;
}

// Vault -> Noyau: [[Note]] as note link, attachments as Noyau files.
// resolveNote(target) -> id; resolveFile(target) -> { id, name } | null (null = reference left as is).
export function vaultToNoyau(body, { resolveNote = () => null, resolveFile = () => null } = {}) {
  const convertWiki = (match, embed, target, anchor = "", alias) => {
    const clean = target.trim();
    if (isAttachment(clean)) {
      const file = resolveFile(clean);
      return file ? fileMarkdown(file.id, file.name, alias !== undefined ? alias : "") : match;
    }
    if (embed) return match;
    const id = resolveNote(clean);
    if (!id) return match;
    const label = alias !== undefined && alias.trim() ? alias.trim() : `${clean}${anchor}`;
    return noteLink(label, id, anchor);
  };
  const convertMarkdown = (match, _embed, label, target) => {
    const raw = target.replace(/^<|>$/g, "");
    if (NOT_A_VAULT_FILE.test(raw) || !isAttachment(linkFile(target))) return match;
    const file = resolveFile(linkFile(target), true);
    return file ? fileMarkdown(file.id, file.name, label) : match;
  };
  return outsideCode(body, (text) => text.replace(WIKI_LINK, convertWiki).replace(MARKDOWN_LINK, convertMarkdown));
}

// Noyau -> vault: note links as [[Note]] in the vault, Noyau files as ![[file]].
// noteTarget(id) -> name to write | null; fileTarget(id, name) -> name to write | null.
export function noyauToVault(body, { noteTarget = () => null, fileTarget = () => null } = {}) {
  const convertFile = (match, embed, label, id, encoded) => {
    const name = safeDecode(encoded);
    const target = fileTarget(id, name);
    if (!target) return match;
    const isDefaultLabel = label.trim() === "" || label === name || label === name.replace(/\.[a-z0-9]{1,5}$/i, "");
    const alias = isDefaultLabel ? "" : `|${label}`;
    return `${embed || isImage(name) ? "!" : ""}[[${target}${alias}]]`;
  };
  const convertNote = (match, label, id, anchor) => {
    const target = noteTarget(safeDecode(id));
    if (!target) return match;
    const section = anchor ? `#${safeDecode(anchor)}` : "";
    const plain = `${target}${section}`;
    const isPlainLabel = label === plain || (!section && lower(label) === lower(path.posix.basename(target)));
    return isPlainLabel ? `[[${plain}]]` : `[[${plain}|${label}]]`;
  };
  return outsideCode(body, (text) => text
    .replace(/(!?)\[([^\]\n]*)\]\(\/api\/notes\/files\/([0-9a-f]{32})\/([^)\s]+)\)/g, convertFile)
    .replace(/\[([^\]\n]*)\]\(\?note=([\w.:-]+)(?:#([^)\s]*))?\)/g, convertNote));
}

// [[…]] and ![](…) links of a vault body: attachment targets, to know what to read.
export function attachmentTargets(body) {
  const targets = [];
  outsideCode(body, (text) => {
    for (const match of text.matchAll(WIKI_LINK)) {
      if (isAttachment(match[2].trim())) targets.push({ target: match[2].trim(), relative: false });
    }
    for (const match of text.matchAll(/!?\[[^\]\n]*\]\((<[^>\n]+>|[^)\s]+)\)/g)) {
      const raw = linkFile(match[1]);
      if (!NOT_A_VAULT_FILE.test(raw) && isAttachment(raw)) targets.push({ target: raw, relative: true });
    }
    return text;
  });
  return targets;
}
