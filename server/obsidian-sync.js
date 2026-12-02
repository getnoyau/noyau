// SPDX-License-Identifier: AGPL-3.0-only
// Synchro bidirectionnelle coffre Obsidian <-> carnet Noyau. Un même moteur (planVaultSync) sert deux modes :
// coffre sur le serveur (dossier local, réservé à l'administrateur, appliqué ici) et coffre sur l'ordinateur
// de la personne (File System Access API : le navigateur envoie les fichiers demandés et applique les opérations).
// Règles : rien n'est écrasé quand une note a changé des deux côtés (copie « conflit Noyau » dans le coffre),
// les suppressions vont à la corbeille (Noyau) ou dans .trash (coffre), les écritures sont atomiques.
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseFrontMatter } from "./note-formats.js";
import { MAX_NOTE_FILE_BYTES, fileId, fileMarkdown, fileName, fileRefs, isAttachment, isImage } from "./note-files.js";
import { MAX_BODY, cleanFolder, cleanTags } from "./notes.js";
import { SessionStore } from "./session-store.js";

const MAX_VAULT_NOTES = 5_000;
const MAX_VAULT_FILES = 20_000;
const MAX_LINKS = 10;
const AUTO_EVERY_MS = 5 * 60_000;
const WATCH_DELAY_MS = 3_000;
const UPLOAD_TTL_MS = 10 * 60_000;
const CONFIG_KEY = "@config";
export const CONFLICT_NAME = / \(conflit Noyau \d{4}-\d{2}-\d{2}\)(?: \d+)?\.md$/i;
const RANK = { read: 1, write: 2, owner: 3 };

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
export const digest = (data) => crypto.createHash("sha256").update(data).digest("hex").slice(0, 32);
const lower = (value) => String(value).toLowerCase();
const stem = (file) => path.posix.basename(file).replace(/\.md$/i, "");
const dirOf = (file) => { const dir = path.posix.dirname(file); return dir === "." ? "" : dir; };

// Chemin relatif d'un coffre : séparateurs « / », sans « .. », sans segment caché (.obsidian, .trash, temporaires).
export function vaultPath(value) {
  const parts = String(value || "").replace(/\\/g, "/").split("/").filter((part) => part && part !== ".");
  if (!parts.length || parts.some((part) => part === ".." || part.startsWith(".") || part === "node_modules" || /[\u0000-\u001f]/.test(part))) return null;
  return parts.join("/");
}
const isNote = (file) => /\.md$/i.test(file);
const tracked = (file) => isNote(file) || isAttachment(file);

// --- Front matter et corps -------------------------------------------------------------------

// Découpe sans perte : front matter brut, séparateur, corps (LF), fin de fichier.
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

const yamlItem = (value) => (/^[\p{L}\p{N}_/-][\p{L}\p{N} _./-]*$/u.test(value) && !/\s$/.test(value) && !/^(true|false|null|yes|no|~|\d[\d.]*)$/i.test(value) ? value : JSON.stringify(value));

// Remplace la clé « tags » (ou « tag ») en gardant toutes les autres lignes et le style (liste en ligne ou à tirets).
export function mergeFront(front, tags) {
  const lines = front === null || front === undefined ? [] : String(front).split("\n");
  const start = lines.findIndex((line) => /^(tags|tag)\s*:/i.test(line));
  let end = start;
  if (start >= 0) while (end + 1 < lines.length && (/^\s+\S/.test(lines[end + 1]) || /^-\s/.test(lines[end + 1]))) end += 1;
  const key = start >= 0 ? /^(\w+)/.exec(lines[start])[1] : "tags";
  const inline = start >= 0 && /:\s*\[/.test(lines[start]);
  const block = !tags.length ? [] : inline ? [`${key}: [${tags.map(yamlItem).join(", ")}]`] : [`${key}:`, ...tags.map((tag) => `  - ${yamlItem(tag)}`)];
  if (start >= 0) lines.splice(start, end - start + 1, ...block); else lines.push(...block);
  const text = lines.join("\n");
  return text.trim() || (front !== null && front !== undefined && !tags.length && start < 0) ? text : null;
}

export function joinNote({ front, lead = "\n", body, trail = "\n" }) {
  const head = front === null || front === undefined ? "" : `---\n${front}${front ? "\n" : ""}---\n`;
  const text = String(body || "");
  return `${head}${head ? (text ? lead || "\n" : "") : ""}${text}${text ? trail || "\n" : ""}`;
}

// Applique fn au texte hors blocs et extraits de code (les liens n'y sont jamais convertis).
function outsideCode(text, fn) {
  return String(text).split(/(^(?:```|~~~)[^\n]*\n[\s\S]*?^(?:```|~~~)[ \t]*$|`[^`\n]+`)/m).map((part, index) => (index % 2 ? part : fn(part))).join("");
}

const WIKI = /(!?)\[\[([^\]\n|#^]+?)(#[^\]\n|]*)?(?:\|([^\]\n]*))?\]\]/g;
const safeDecode = (value) => { try { return decodeURIComponent(value); } catch { return value; } };

// Coffre -> Noyau : [[Note]] en lien de note, pièces jointes en fichiers Noyau.
// resolveNote(cible) -> id ; resolveFile(cible) -> { id, name } | null (null = référence laissée telle quelle).
export function vaultToNoyau(body, { resolveNote = () => null, resolveFile = () => null } = {}) {
  return outsideCode(body, (text) => text
    .replace(WIKI, (match, embed, target, anchor = "", alias) => {
      const clean = target.trim();
      if (isAttachment(clean)) {
        const file = resolveFile(clean);
        return file ? fileMarkdown(file.id, file.name, alias !== undefined ? alias : "") : match;
      }
      if (embed) return match;
      const id = resolveNote(clean);
      if (!id) return match;
      const label = alias !== undefined && alias.trim() ? alias.trim() : `${clean}${anchor}`;
      return `[${label.replace(/[[\]]/g, "")}](?note=${encodeURIComponent(id)}${anchor ? `#${encodeURIComponent(anchor.slice(1))}` : ""})`;
    })
    .replace(/(!?)\[([^\]\n]*)\]\((<[^>\n]+>|[^)\s]+)\)/g, (match, embed, label, target) => {
      const raw = target.replace(/^<|>$/g, "");
      if (/^[a-z][a-z0-9+.-]*:|^[?#/]/i.test(raw) || !isAttachment(safeDecode(raw.split("#")[0]))) return match;
      const file = resolveFile(safeDecode(raw.split("#")[0]), true);
      return file ? fileMarkdown(file.id, file.name, label) : match;
    }));
}

// Noyau -> coffre : liens de note du coffre en [[Note]], fichiers Noyau en ![[fichier]].
// noteTarget(id) -> nom à écrire | null ; fileTarget(id, nom) -> nom à écrire | null.
export function noyauToVault(body, { noteTarget = () => null, fileTarget = () => null } = {}) {
  return outsideCode(body, (text) => text
    .replace(/(!?)\[([^\]\n]*)\]\(\/api\/notes\/files\/([0-9a-f]{32})\/([^)\s]+)\)/g, (match, embed, label, id, encoded) => {
      const name = safeDecode(encoded);
      const target = fileTarget(id, name);
      if (!target) return match;
      const alias = label.trim() === "" || label === name || label === name.replace(/\.[a-z0-9]{1,5}$/i, "") ? "" : `|${label}`;
      return `${embed || isImage(name) ? "!" : ""}[[${target}${alias}]]`;
    })
    .replace(/\[([^\]\n]*)\]\(\?note=([\w.:-]+)(?:#([^)\s]*))?\)/g, (match, label, id, anchor) => {
      const target = noteTarget(safeDecode(id));
      if (!target) return match;
      const section = anchor ? `#${safeDecode(anchor)}` : "";
      const plain = `${target}${section}`;
      return label === plain || (!section && lower(label) === lower(path.posix.basename(target))) ? `[[${plain}]]` : `[[${plain}|${label}]]`;
    }));
}

// Liens [[…]] et ![](…) d'un corps de coffre : cibles de pièces jointes, pour savoir quoi lire.
function attachmentTargets(body) {
  const out = [];
  outsideCode(body, (text) => {
    for (const match of text.matchAll(WIKI)) if (isAttachment(match[2].trim())) out.push({ target: match[2].trim(), relative: false });
    for (const match of text.matchAll(/!?\[[^\]\n]*\]\((<[^>\n]+>|[^)\s]+)\)/g)) {
      const raw = safeDecode(match[1].replace(/^<|>$/g, "").split("#")[0]);
      if (!/^[a-z][a-z0-9+.-]*:|^[?#/]/i.test(raw) && isAttachment(raw)) out.push({ target: raw, relative: true });
    }
    return text;
  });
  return out;
}

// --- Index du coffre : résolution des noms comme Obsidian -------------------------------------

class VaultIndex {
  constructor(paths) {
    this.byName = new Map();
    this.byPath = new Map();
    for (const file of paths) this.add(file);
  }

  add(file) {
    this.byPath.set(lower(file), file);
    const key = lower(isNote(file) ? stem(file) : path.posix.basename(file));
    if (!this.byName.has(key)) this.byName.set(key, []);
    if (!this.byName.get(key).includes(file)) this.byName.get(key).push(file);
  }

  remove(file) {
    this.byPath.delete(lower(file));
    const key = lower(isNote(file) ? stem(file) : path.posix.basename(file));
    const list = (this.byName.get(key) || []).filter((item) => item !== file);
    if (list.length) this.byName.set(key, list); else this.byName.delete(key);
  }

  // Cible « Note », « dossier/Note » ou « image.png » ; même dossier d'abord, puis le chemin le plus court.
  resolve(target, fromDir = "", note = true) {
    const clean = String(target || "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
    if (!clean) return null;
    const withExt = note && !isNote(clean) ? `${clean}.md` : clean;
    const exact = this.byPath.get(lower(withExt)) || this.byPath.get(lower(clean));
    if (exact) return exact;
    const key = lower(path.posix.basename(note ? clean.replace(/\.md$/i, "") : clean));
    const candidates = (this.byName.get(key) || []).filter((file) => (note ? isNote(file) : !isNote(file)) && (clean.includes("/") ? lower(file).endsWith(lower(withExt)) : true));
    if (!candidates.length) return null;
    return candidates.sort((a, b) => Number(dirOf(b) === fromDir) - Number(dirOf(a) === fromDir) || a.split("/").length - b.split("/").length || a.localeCompare(b))[0];
  }

  relative(target, fromDir) {
    const parts = [];
    for (const part of [...(fromDir ? fromDir.split("/") : []), ...target.split("/")]) { if (part === "..") parts.pop(); else if (part && part !== ".") parts.push(part); }
    return this.byPath.get(lower(parts.join("/"))) || null;
  }

  // Nom le plus court qui désigne le fichier sans ambiguïté.
  shortName(file) {
    const key = lower(isNote(file) ? stem(file) : path.posix.basename(file));
    const unique = (this.byName.get(key) || []).length <= 1;
    if (isNote(file)) return unique ? stem(file) : file.replace(/\.md$/i, "");
    return unique ? path.posix.basename(file) : file;
  }
}

const safeSegment = (value, fallback) => (String(value || "").replace(/[\u0000-\u001f<>:"/\\|?*#^[\]]+/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "").replace(/[. ]+$/, "").slice(0, 120) || fallback);
const notePath = (note) => [...String(note.folder || "").split("/").filter(Boolean).map((part) => safeSegment(part, "dossier")), `${safeSegment(note.title, "Sans titre")}.md`].join("/");

function uniquePath(wanted, taken) {
  const ext = path.posix.extname(wanted);
  const base = wanted.slice(0, wanted.length - ext.length);
  let candidate = wanted;
  for (let index = 2; taken.has(lower(candidate)); index += 1) candidate = `${base} ${index}${ext}`;
  taken.add(lower(candidate));
  return candidate;
}

// Dossier des pièces jointes (.obsidian/app.json attachmentFolderPath) : « / » racine, « ./ » dossier de la note.
export function attachmentDir(setting, noteDir) {
  const value = String(setting ?? "/").trim();
  if (!value || value === "/") return "";
  if (value === "./" || value === ".") return noteDir;
  if (value.startsWith("./")) return vaultPath([noteDir, value.slice(2)].filter(Boolean).join("/")) || noteDir;
  return vaultPath(value) || "";
}

const dayOf = (time) => new Date(time).toISOString().slice(0, 10);

/**
 * Moteur commun. vault = { entries: [{ path, mtime, size }], read(path) -> Buffer | null (null : contenu à envoyer),
 * attachmentFolder }. Renvoie { need } (contenus manquants, rien n'a été modifié) ou { ops, state, result } : les notes
 * Noyau sont déjà à jour, les opérations du coffre restent à appliquer puis à confirmer (commit).
 */
export async function planVaultSync({ notes, files, profileId, link, vault, now = Date.now() }) {
  const state = { notes: { ...(link.state?.notes || {}) }, files: { ...(link.state?.files || {}) } };
  const result = { created: 0, updated: 0, unchanged: 0, pushed: 0, trashed: 0, conflicts: [], errors: [] };
  const entries = new Map();
  for (const entry of vault.entries || []) {
    const clean = vaultPath(entry.path);
    if (clean && tracked(clean) && !entries.has(clean)) entries.set(clean, { path: clean, mtime: Number(entry.mtime) || 0, size: Number(entry.size) || 0 });
  }
  if ([...entries.keys()].filter(isNote).length > MAX_VAULT_NOTES || entries.size > MAX_VAULT_FILES) throw fail(`Coffre trop volumineux : ${MAX_VAULT_NOTES} notes et ${MAX_VAULT_FILES} fichiers au plus.`, 413);
  const need = new Set();
  const contents = new Map();
  const load = async (file) => {
    if (contents.has(file)) return contents.get(file);
    const data = await vault.read(file);
    if (data === null || data === undefined) { need.add(file); return null; }
    contents.set(file, Buffer.from(data));
    return contents.get(file);
  };
  const same = (known, entry) => known && !known.pending && known.mtime === entry.mtime && known.size === entry.size;

  // 1. Pièces jointes changées, notes changées (ou qui citent une pièce jointe changée), puis ce qu'elles citent.
  const dirtyFiles = new Set([...entries.values()].filter((entry) => !isNote(entry.path) && !same(state.files[entry.path], entry)).map((entry) => entry.path));
  const toRead = [...entries.values()].filter((entry) => isNote(entry.path) && !CONFLICT_NAME.test(entry.path) && (!same(state.notes[entry.path], entry) || (state.notes[entry.path]?.refs || []).some((ref) => dirtyFiles.has(ref)))).map((entry) => entry.path);
  for (const file of toRead) await load(file);
  const index = new VaultIndex(entries.keys());
  const fileFor = new Map();
  const wantFile = async (target, fromDir, relative) => {
    const found = (relative && index.relative(target, fromDir)) || index.resolve(target, fromDir, false);
    if (!found || isNote(found)) return null;
    if (fileFor.has(found)) return fileFor.get(found);
    const known = state.files[found];
    if (known?.id && !dirtyFiles.has(found)) { fileFor.set(found, { id: known.id, name: fileName(path.posix.basename(found)), path: found }); return fileFor.get(found); }
    const entry = entries.get(found);
    if (!entry || entry.size > MAX_NOTE_FILE_BYTES) return null;
    const data = await load(found);
    if (!data) return null;
    fileFor.set(found, { id: fileId(data), name: fileName(path.posix.basename(found)), path: found, data });
    return fileFor.get(found);
  };
  const parsed = new Map();
  for (const file of toRead) {
    const data = contents.get(file);
    if (!data) continue;
    const split = splitNote(data.toString("utf8"));
    parsed.set(file, { ...split, hash: digest(data) });
    for (const ref of attachmentTargets(split.body)) await wantFile(ref.target, dirOf(file), ref.relative);
  }
  if (need.size) return { need: [...need] };

  // 2. Notes du carnet relié (et notes suivies, même passées à la corbeille ou ailleurs).
  const notebookId = link.notebookId;
  if (!notes.notebooks.get(notebookId)) throw fail("Le carnet Noyau relié a été supprimé.", 409);
  const canWrite = (note) => RANK[notes.noteLevel(note, profileId)] >= RANK.write;
  const live = notes.exportable(profileId, notebookId).filter(canWrite);
  const pathOf = new Map(Object.entries(state.notes).filter(([, value]) => value.noteId).map(([file, value]) => [value.noteId, file]));
  const ops = [];
  const taken = new Set([...entries.keys()].map(lower));
  const synced = (note) => note.source?.kind === "obsidian" && note.source.link === link.id;
  const changedInNoyau = (note) => !synced(note) || note.updatedAt > (note.source.syncedAt || 0);
  const vaultChanged = (file) => parsed.has(file) && parsed.get(file).hash !== state.notes[file]?.hash;
  const sourceFor = (file) => ({ kind: "obsidian", key: `vault:${link.id}:${pathOf.get(state.notes[file]?.noteId) || file}`, link: link.id, label: link.name });

  // Renommage côté coffre : un fichier suivi disparu et un nouveau fichier au contenu identique.
  for (const [file, known] of Object.entries(state.notes)) {
    if (entries.has(file)) continue;
    const twin = [...parsed.entries()].find(([other, info]) => !state.notes[other] && (info.hash === known.hash || (known.prev && info.hash === known.prev)));
    if (!twin) continue;
    state.notes[twin[0]] = { ...known, mtime: entries.get(twin[0]).mtime, size: entries.get(twin[0]).size, renamedFrom: file };
    delete state.notes[file];
    if (known.noteId) pathOf.set(known.noteId, twin[0]);
  }

  const aliases = new Map();
  for (const [file, value] of Object.entries(state.notes)) for (const alias of value.aliases || []) if (!aliases.has(lower(alias))) aliases.set(lower(alias), file);
  for (const [file, info] of parsed) for (const alias of [].concat(info.data.aliases || info.data.alias || [])) aliases.set(lower(alias), file);
  const resolveNote = (fromDir) => (target) => { const found = index.resolve(target, fromDir, true) || aliases.get(lower(target)); return found ? state.notes[found]?.noteId || null : null; };
  const resolveFile = (fromDir) => (target, relative) => {
    const found = (relative && index.relative(target, fromDir)) || index.resolve(target, fromDir, false);
    const file = found ? fileFor.get(found) : null;
    return file ? { id: file.id, name: file.name } : null;
  };
  const refsOf = (body, fromDir) => [...new Set(attachmentTargets(body).map((ref) => ((ref.relative && index.relative(ref.target, fromDir)) || index.resolve(ref.target, fromDir, false))).filter((file) => file && !isNote(file)))];
  const storeFiles = async (refs) => { for (const ref of refs) { const file = fileFor.get(ref); if (file?.data && files) await files.put(file.data, profileId); if (file) state.files[ref] = { ...(state.files[ref] || {}), id: file.id, mtime: entries.get(ref)?.mtime || 0, size: entries.get(ref)?.size || 0, hash: file.id }; } };
  const fields = (file, info) => ({ title: stem(file).slice(0, 200), body: info.body.slice(0, MAX_BODY), tags: cleanTags([...(Array.isArray(info.data.tags) ? info.data.tags : info.data.tags ? String(info.data.tags).split(/[,\s]+/) : []), ...(Array.isArray(info.data.tag) ? info.data.tag : [])]), folder: cleanFolder(dirOf(file)) });
  const remember = (file, info, noteId, extra = {}) => { state.notes[file] = { noteId, hash: info.hash, mtime: entries.get(file)?.mtime || 0, size: entries.get(file)?.size || 0, front: info.front, lead: info.lead, trail: info.trail, refs: refsOf(info.body, dirOf(file)), aliases: [].concat(info.data.aliases || info.data.alias || []).map(String), ...extra }; };
  const pulled = [];

  // Écriture d'une note Noyau dans le coffre (création, mise à jour, renommage) ; Markdown fidèle, front matter gardé.
  const attachmentFolder = vault.attachmentFolder;
  const fileIds = () => new Map(Object.entries(state.files).filter(([, value]) => value.id).map(([file, value]) => [value.id, file]));
  const renderNote = (note, file, previous) => {
    const byId = fileIds();
    const body = noyauToVault(note.body || "", {
      noteTarget: (id) => { const target = pathOf.get(id); return target ? index.shortName(target) : null; },
      fileTarget: (id, name) => {
        let target = byId.get(id);
        if (!target) {
          target = uniquePath([attachmentDir(attachmentFolder, dirOf(file)), safeSegment(name, "fichier")].filter(Boolean).join("/"), taken);
          ops.push({ type: "write", path: target, fileId: id, name });
          state.files[target] = { id, hash: id, mtime: 0, size: 0, pending: true };
          index.add(target);
          byId.set(id, target);
        }
        return index.shortName(target);
      },
    });
    const front = mergeFront(previous?.front ?? null, note.tags || []);
    return { text: joinNote({ front, lead: previous?.lead ?? "\n", body, trail: previous?.trail ?? "\n" }), front, lead: previous?.lead ?? "\n", trail: previous?.trail ?? "\n" };
  };
  const pushNote = async (note, file, previous, report = true) => {
    const wanted = notePath(note);
    let target = file;
    if (!file || lower(dirOf(file)) !== lower(dirOf(wanted)) || stem(file) !== stem(wanted)) {
      if (file) taken.delete(lower(file));
      target = uniquePath(wanted, taken);
      if (file && entries.has(file)) ops.push({ type: "rename", from: file, to: target });
      if (file) { index.remove(file); delete state.notes[file]; }
      index.add(target);
      pathOf.set(note.id, target);
    }
    const rendered = renderNote(note, target, previous);
    const data = Buffer.from(rendered.text, "utf8");
    ops.push({ type: "write", path: target, text: rendered.text });
    state.notes[target] = { noteId: note.id, hash: digest(data), prev: previous?.hash || null, mtime: 0, size: data.length, pending: true, front: rendered.front, lead: rendered.lead, trail: rendered.trail, refs: [], aliases: previous?.aliases || [] };
    await notes.update(profileId, note.id, {}, { source: { kind: "obsidian", key: note.source?.link === link.id ? note.source.key : `vault:${link.id}:${target}`, link: link.id, label: link.name } });
    if (report) result.pushed += 1;
    return target;
  };
  const conflictCopy = (note, file) => {
    const wanted = `${dirOf(file) ? `${dirOf(file)}/` : ""}${stem(file)} (conflit Noyau ${dayOf(now)}).md`;
    const target = uniquePath(wanted, taken);
    const rendered = renderNote(note, target, state.notes[file]);
    ops.push({ type: "write", path: target, text: rendered.text });
    result.conflicts.push({ id: note.id, title: note.title, path: target });
  };

  // 3. Notes suivies.
  for (const [file, known] of Object.entries({ ...state.notes })) {
    if (!state.notes[file]) continue;
    const note = known.noteId ? notes.notes.get(known.noteId) : null;
    const present = entries.has(file);
    const gone = !note || note.notebookId !== notebookId || note.trashedAt || !canWrite(note);
    if (!present) {
      if (note && !gone && changedInNoyau(note)) { await pushNote(note, null, known); continue; }
      if (note && !gone) { await notes.trash(profileId, note.id); result.trashed += 1; }
      delete state.notes[file];
      continue;
    }
    const info = parsed.get(file);
    const notApplied = known.pending && info && known.prev && info.hash === known.prev;
    if (notApplied) { if (note && !gone) await pushNote(note, file, { ...known, hash: known.prev }); continue; }
    if (info && info.hash === known.hash) { state.notes[file] = { ...known, mtime: entries.get(file).mtime, size: entries.get(file).size, pending: undefined, prev: undefined, refs: refsOf(info.body, dirOf(file)) }; }
    const fromVault = info && vaultChanged(file) || (info && (known.refs || []).some((ref) => dirtyFiles.has(ref)) && !changedInNoyau(note || {}));
    if (gone) {
      if (fromVault && note && note.trashedAt && note.notebookId === notebookId && canWrite(note)) {
        await notes.restore(profileId, note.id);
        pulled.push({ file, info, noteId: note.id });
        continue;
      }
      if (!fromVault) { ops.push({ type: "trash", path: file }); result.trashed += 1; taken.delete(lower(file)); index.remove(file); delete state.notes[file]; continue; }
      delete state.notes[file];
      continue;
    }
    const noyau = changedInNoyau(note);
    if (known.renamedFrom && info) {
      // Renommé ou déplacé dans Obsidian : titre et dossier suivent ; une modification Noyau est ensuite réécrite.
      if (!noyau) { pulled.push({ file, info, noteId: note.id }); continue; }
      if (!vaultChanged(file)) { await notes.update(profileId, note.id, { title: stem(file).slice(0, 200), folder: cleanFolder(dirOf(file)) }); await pushNote(notes.notes.get(note.id), file, known); continue; }
    }
    if (fromVault && noyau && vaultChanged(file)) {
      conflictCopy(note, file);
      remember(file, info, note.id);
      await notes.update(profileId, note.id, {}, { source: { ...sourceFor(file), key: note.source?.key || sourceFor(file).key } });
      continue;
    }
    if (fromVault) { pulled.push({ file, info, noteId: note.id }); continue; }
    if (noyau) { await pushNote(note, file, known); continue; }
    if (!state.notes[file]?.pending) result.unchanged += 1;
  }

  // 4. Nouveaux fichiers du coffre : rapprochés d'une note du carnet au même chemin, sinon nouvelles notes.
  const trackedIds = new Set(Object.values(state.notes).map((value) => value.noteId).filter(Boolean));
  const loose = new Map(live.filter((note) => !trackedIds.has(note.id)).map((note) => [lower(notePath(note)), note]));
  for (const [file, info] of parsed) {
    if (state.notes[file]) continue;
    const match = loose.get(lower(file));
    if (match) {
      loose.delete(lower(file));
      pathOf.set(match.id, file);
      if (info.body.trim() === String(match.body || "").trim()) { remember(file, info, match.id); await notes.update(profileId, match.id, {}, { source: sourceFor(file) }); result.unchanged += 1; }
      else { remember(file, info, match.id); await notes.update(profileId, match.id, {}, { source: sourceFor(file) }); conflictCopy(match, file); }
      continue;
    }
    try {
      const values = fields(file, info);
      const created = await notes.create(profileId, { notebookId, ...values, body: "" }, { source: { kind: "obsidian", key: `vault:${link.id}:${file}`, link: link.id, label: link.name }, createdAt: Date.parse(String(info.data.created || info.data.date || "")) || undefined });
      remember(file, info, created.id);
      pathOf.set(created.id, file);
      pulled.push({ file, info, noteId: created.id, created: true });
    } catch (error) {
      if (!error.statusCode) throw error;
      result.errors.push({ title: stem(file), path: file, error: error.message });
    }
  }

  // 5. Contenu des notes à importer, une fois tous les identifiants connus (liens [[…]] entre notes nouvelles).
  for (const entry of pulled) {
    try {
      const values = fields(entry.file, entry.info);
      const refs = refsOf(entry.info.body, dirOf(entry.file));
      await storeFiles(refs);
      const body = vaultToNoyau(values.body, { resolveNote: resolveNote(dirOf(entry.file)), resolveFile: resolveFile(dirOf(entry.file)) }).slice(0, MAX_BODY);
      const current = notes.notes.get(entry.noteId);
      await notes.update(profileId, entry.noteId, { title: values.title || current.title, body, tags: values.tags, folder: values.folder }, { source: { kind: "obsidian", key: current.source?.key || `vault:${link.id}:${entry.file}`, link: link.id, label: link.name } });
      remember(entry.file, entry.info, entry.noteId);
      if (entry.created) result.created += 1; else result.updated += 1;
    } catch (error) {
      if (!error.statusCode) throw error;
      result.errors.push({ title: stem(entry.file), path: entry.file, error: error.message });
    }
  }

  // 6. Notes du carnet jamais écrites dans le coffre.
  for (const note of loose.values()) {
    if (notes.notes.get(note.id)?.source?.link === link.id && pathOf.has(note.id)) continue;
    try { await pushNote(notes.notes.get(note.id), null, null); } catch (error) { if (!error.statusCode) throw error; result.errors.push({ title: note.title, error: error.message }); }
  }

  // Pièces jointes disparues du coffre : oubliées (les notes Noyau gardent leur copie).
  for (const file of Object.keys(state.files)) if (!entries.has(file) && !state.files[file].pending) delete state.files[file];
  for (const [file, value] of Object.entries(state.files)) { const entry = entries.get(file); if (entry && !value.pending && value.id && !dirtyFiles.has(file)) state.files[file] = { ...value, mtime: entry.mtime, size: entry.size }; }
  return { ops, state, result };
}

// Confirme les écritures appliquées : la date et la taille relevées après écriture évitent une relecture.
export function commitState(state, written = []) {
  const next = { notes: { ...state.notes }, files: { ...state.files } };
  for (const item of written) {
    const clean = vaultPath(item.path);
    if (!clean) continue;
    const bucket = isNote(clean) ? next.notes : next.files;
    if (!bucket[clean]?.pending) continue;
    bucket[clean] = { ...bucket[clean], mtime: Number(item.mtime) || 0, size: Number(item.size) || 0, pending: undefined, prev: undefined };
  }
  return next;
}

// --- Coffre sur le serveur ----------------------------------------------------------------------

const inside = (child, parent) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : `${parent}${path.sep}`);

export class LocalVault {
  constructor(root) { this.root = root; }

  async entries() {
    const out = [];
    const walk = async (dir, rel) => {
      for (const item of await fsp.readdir(dir, { withFileTypes: true })) {
        if (item.name.startsWith(".") || item.name === "node_modules") continue;
        const full = path.join(dir, item.name);
        const relative = rel ? `${rel}/${item.name}` : item.name;
        let stat;
        if (item.isSymbolicLink()) {
          // Lien symbolique : suivi seulement vers un fichier resté dans le coffre.
          const real = await fsp.realpath(full).catch(() => null);
          if (!real || !inside(real, this.root)) continue;
          stat = await fsp.stat(real).catch(() => null);
          if (!stat?.isFile()) continue;
        } else if (item.isDirectory()) { await walk(full, relative); continue; } else if (item.isFile()) stat = await fsp.stat(full);
        else continue;
        if (!tracked(relative)) continue;
        out.push({ path: relative, mtime: Math.round(stat.mtimeMs), size: stat.size });
        if (out.length > MAX_VAULT_FILES) throw fail("Coffre trop volumineux.", 413);
      }
    };
    await walk(this.root, "");
    return out;
  }

  async target(rel, { allowTrash = false } = {}) {
    const clean = allowTrash && rel.startsWith(".trash/") ? `.trash/${vaultPath(rel.slice(7))}` : vaultPath(rel);
    if (!clean || clean.endsWith("/null")) throw fail("Chemin de coffre refusé.");
    const parts = clean.split("/");
    const full = path.join(this.root, ...parts);
    // Dossier par dossier : aucun dossier créé à travers un lien symbolique qui sort du coffre.
    let current = this.root;
    for (const part of parts.slice(0, -1)) {
      current = path.join(current, part);
      const stat = await fsp.lstat(current).catch(() => null);
      if (!stat) { await fsp.mkdir(current).catch((error) => { if (error.code !== "EEXIST") throw error; }); continue; }
      if (stat.isSymbolicLink()) {
        const real = await fsp.realpath(current).catch(() => null);
        if (!real || !inside(real, this.root)) throw fail("Chemin hors du coffre refusé.", 403);
      } else if (!stat.isDirectory()) throw fail("Chemin de coffre refusé.");
    }
    const parent = await fsp.realpath(path.dirname(full));
    if (!inside(parent, this.root)) throw fail("Chemin hors du coffre refusé.", 403);
    const existing = await fsp.lstat(full).catch(() => null);
    if (existing?.isSymbolicLink()) throw fail("Écriture refusée sur un lien symbolique.", 403);
    return full;
  }

  async read(rel) {
    const full = await this.target(rel);
    return fsp.readFile(full);
  }

  async attachmentFolder() {
    const config = await fsp.readFile(path.join(this.root, ".obsidian", "app.json"), "utf8").catch(() => null);
    try { return config ? JSON.parse(config).attachmentFolderPath ?? "/" : "/"; } catch { return "/"; }
  }

  // Écriture atomique : fichier temporaire caché du même dossier, puis rename.
  async write(rel, data) {
    const full = await this.target(rel);
    const temporary = path.join(path.dirname(full), `.${path.basename(full)}.noyau-${crypto.randomBytes(4).toString("hex")}`);
    await fsp.writeFile(temporary, data, { mode: 0o644 });
    await fsp.rename(temporary, full);
    const stat = await fsp.stat(full);
    return { path: rel, mtime: Math.round(stat.mtimeMs), size: stat.size };
  }

  async rename(from, to) {
    const source = await this.target(from);
    const destination = await this.target(to);
    if (await fsp.lstat(destination).catch(() => null)) throw fail("Destination déjà présente dans le coffre.", 409);
    await fsp.rename(source, destination);
  }

  // Corbeille d'Obsidian : <coffre>/.trash, jamais de suppression définitive.
  async trash(rel) {
    const source = await this.target(rel);
    if (!(await fsp.lstat(source).catch(() => null))) return;
    const ext = path.posix.extname(rel);
    const base = path.posix.basename(rel, ext);
    let destination;
    for (let index = 1; ; index += 1) {
      destination = await this.target(`.trash/${base}${index > 1 ? ` ${index}` : ""}${ext}`, { allowTrash: true });
      if (!(await fsp.lstat(destination).catch(() => null))) break;
    }
    await fsp.rename(source, destination);
  }
}

// Applique les opérations sur un coffre local ; renvoie les fichiers écrits (pour commitState).
export async function applyOps(vault, ops, files) {
  const written = [];
  const errors = [];
  for (const op of ops) {
    try {
      if (op.type === "rename") await vault.rename(op.from, op.to);
      else if (op.type === "trash") await vault.trash(op.path);
      else if (op.type === "write") {
        const data = op.fileId ? await files?.raw(op.fileId) : Buffer.from(op.text, "utf8");
        if (!data) { errors.push({ path: op.path, error: "Pièce jointe introuvable dans Noyau." }); continue; }
        written.push(await vault.write(op.path, data));
      }
    } catch (error) {
      if (!error.statusCode && !error.code) throw error;
      errors.push({ path: op.path || op.to, error: error.statusCode ? error.message : `Écriture impossible (${error.code}).` });
    }
  }
  return { written, errors };
}

// --- Service : liaisons par profil, racines autorisées, surveillance --------------------------------

export class ObsidianSync {
  constructor({ dir, file, notes, files = null, isAdmin = () => false, dataDir = dir, appRoot = process.cwd(), home = os.homedir(), roots = process.env.NOYAU_OBSIDIAN_ROOTS, now = () => Date.now(), log = console, watch = true }) {
    this.store = new SessionStore(file || `${dir}/obsidian-sync.json`);
    this.notes = notes;
    this.files = files;
    this.isAdmin = isAdmin;
    this.protectedDirs = [dataDir, appRoot].filter(Boolean).map((item) => path.resolve(item));
    this.home = path.resolve(home);
    this.envRoots = String(roots || "").split(path.delimiter).map((item) => item.trim()).filter(Boolean);
    this.now = now;
    this.log = log;
    this.watchEnabled = watch;
    this.running = new Map();
    this.watchers = new Map();
    this.uploads = new Map();
    this.timer = null;
  }

  async load() { await this.store.load(); }

  start(everyMs = 60_000) {
    this.stop();
    for (const [profileId, state] of this.profiles()) for (const link of state.links || []) if (link.mode === "server" && link.auto && this.isAdmin(profileId)) this.watch(profileId, link);
    this.timer = setInterval(() => this.tick().catch((error) => this.log.error?.("[obsidian]", error.message)), everyMs);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const watcher of this.watchers.values()) { clearTimeout(watcher.timer); watcher.close(); }
    this.watchers.clear();
  }

  profiles() { return Object.entries(this.store.all()).filter(([key]) => key !== CONFIG_KEY); }
  state(profileId) { return this.store.get(profileId) || { links: [] }; }
  link(profileId, id) {
    const link = (this.state(profileId).links || []).find((item) => item.id === id);
    if (!link) throw fail("Liaison introuvable.", 404);
    return link;
  }

  async patchLink(profileId, id, patch) {
    const state = this.state(profileId);
    await this.store.set(profileId, { ...state, links: (state.links || []).map((link) => (link.id === id ? { ...link, ...patch } : link)) });
  }

  roots() { return this.store.get(CONFIG_KEY)?.roots ?? this.envRoots; }

  async setRoots(profileId, list) {
    if (!this.isAdmin(profileId)) throw fail("Réservé aux administrateurs.", 403);
    const roots = [];
    for (const raw of (Array.isArray(list) ? list : String(list || "").split("\n")).map((item) => String(item).trim()).filter(Boolean).slice(0, 20)) {
      if (!path.isAbsolute(raw)) throw fail(`Racine « ${raw} » : un chemin absolu est attendu.`);
      const real = await fsp.realpath(raw).catch(() => null);
      if (!real || !(await fsp.stat(real)).isDirectory()) throw fail(`Racine « ${raw} » introuvable sur le serveur.`);
      if (real === path.parse(real).root) throw fail("La racine du disque ne peut pas être autorisée.");
      roots.push(real);
    }
    await this.store.set(CONFIG_KEY, { ...(this.store.get(CONFIG_KEY) || {}), roots: [...new Set(roots)] });
    return this.status(profileId);
  }

  // Coffre sur le serveur : dans une racine autorisée, hors données et code de Noyau, ni la HOME entière, ni caché.
  async resolveVault(input) {
    const raw = String(input || "").trim();
    if (!raw || raw.includes("\0") || !path.isAbsolute(raw)) throw fail("Chemin absolu du coffre attendu.");
    const real = await fsp.realpath(raw).catch(() => null);
    if (!real) throw fail("Dossier du coffre introuvable sur le serveur.", 404);
    if (!(await fsp.stat(real)).isDirectory()) throw fail("Le chemin du coffre doit être un dossier.");
    const roots = [];
    for (const root of this.roots()) { const resolved = await fsp.realpath(root).catch(() => null); if (resolved) roots.push(resolved); }
    if (!roots.length) throw fail("Aucune racine autorisée : l'administrateur doit d'abord en déclarer une.", 409);
    if (!roots.some((root) => inside(real, root))) throw fail("Ce dossier n'est pas dans une racine autorisée.", 403);
    if (real.split(path.sep).some((part) => part.startsWith("."))) throw fail("Dossier caché refusé.", 403);
    const home = await fsp.realpath(this.home).catch(() => this.home);
    if (inside(home, real)) throw fail("Le dossier personnel entier (ou un parent) ne peut pas servir de coffre.", 403);
    for (const dir of this.protectedDirs) {
      const resolved = await fsp.realpath(dir).catch(() => dir);
      if (inside(real, resolved) || inside(resolved, real)) throw fail("Les dossiers de Noyau ne peuvent pas servir de coffre.", 403);
    }
    return real;
  }

  status(profileId) {
    const admin = Boolean(this.isAdmin(profileId));
    return {
      admin, roots: admin ? this.roots() : undefined,
      links: (this.state(profileId).links || []).map((link) => ({ id: link.id, mode: link.mode, name: link.name, path: link.mode === "server" ? link.path : undefined, notebookId: link.notebookId, auto: Boolean(link.auto), createdAt: link.createdAt, lastSync: link.lastSync || null, lastResult: link.lastResult || null, lastError: link.lastError || null, noteCount: Object.keys(link.state?.notes || {}).length, running: this.running.has(link.id) })),
    };
  }

  async addLink(profileId, input = {}) {
    const state = this.state(profileId);
    if ((state.links || []).length >= MAX_LINKS) throw fail("Trop de coffres reliés.");
    const mode = input.mode === "server" ? "server" : "browser";
    const notebook = input.notebookId ? this.notes.requireNotebook(String(input.notebookId), profileId, "write") : await this.notes.ensurePersonal(profileId);
    if ((state.links || []).some((link) => link.notebookId === notebook.id)) throw fail("Ce carnet est déjà relié à un coffre.", 409);
    let vaultDir = null;
    if (mode === "server") {
      if (!this.isAdmin(profileId)) throw fail("Le coffre sur le serveur est réservé aux administrateurs.", 403);
      vaultDir = await this.resolveVault(input.path);
      for (const [, other] of this.profiles()) if ((other.links || []).some((link) => link.mode === "server" && link.path === vaultDir)) throw fail("Ce coffre est déjà relié.", 409);
    }
    const name = String(input.name || (vaultDir ? path.basename(vaultDir) : "") || "Obsidian").replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, 80);
    const link = { id: `ob-${crypto.randomBytes(6).toString("hex")}`, mode, name, path: vaultDir, notebookId: notebook.id, auto: input.auto !== false, createdAt: this.now(), lastSync: null, lastResult: null, lastError: null, state: { notes: {}, files: {} } };
    await this.store.set(profileId, { ...state, links: [...(state.links || []), link] });
    if (mode === "server" && link.auto) this.watch(profileId, link);
    return this.status(profileId).links.find((item) => item.id === link.id);
  }

  async updateLink(profileId, id, input = {}) {
    const link = this.link(profileId, id);
    if (input.auto !== undefined) {
      await this.patchLink(profileId, id, { auto: Boolean(input.auto) });
      if (link.mode === "server") { if (input.auto) this.watch(profileId, { ...link, auto: true }); else this.unwatch(id); }
    }
    return this.status(profileId);
  }

  // Délier ne touche ni aux notes ni au coffre.
  async removeLink(profileId, id) {
    this.link(profileId, id);
    this.unwatch(id);
    const state = this.state(profileId);
    await this.store.set(profileId, { ...state, links: state.links.filter((link) => link.id !== id) });
    return this.status(profileId);
  }

  exclusive(id, work) {
    if (this.running.has(id)) return this.running.get(id);
    const run = work().finally(() => this.running.delete(id));
    this.running.set(id, run);
    return run;
  }

  async finish(profileId, link, result, nextState, errors = []) {
    result.errors.push(...errors);
    const summary = { created: result.created, updated: result.updated, pushed: result.pushed, trashed: result.trashed, conflicts: result.conflicts.length, errors: result.errors.length };
    await this.patchLink(profileId, link.id, { state: nextState, lastSync: this.now(), lastResult: summary, lastError: result.errors[0]?.error || null });
    return result;
  }

  // Mode serveur : lecture, plan et écriture directement sur le disque.
  async sync(profileId, id) {
    const link = this.link(profileId, id);
    if (link.mode !== "server") throw fail("Ce coffre est sur un ordinateur : la synchro se lance depuis le navigateur qui l'a choisi.", 409);
    return this.exclusive(id, async () => {
      try {
        // Droit revérifié à chaque passage : un administrateur rétrogradé perd l'accès au disque du serveur.
        if (!this.isAdmin(profileId)) { this.unwatch(id); throw fail("Le coffre sur le serveur est réservé aux administrateurs.", 403); }
        const current = this.link(profileId, id);
        const root = await this.resolveVault(current.path);
        const vault = new LocalVault(root);
        const plan = await planVaultSync({ notes: this.notes, files: this.files, profileId, link: current, now: this.now(), vault: { entries: await vault.entries(), read: (file) => vault.read(file), attachmentFolder: await vault.attachmentFolder() } });
        const { written, errors } = await applyOps(vault, plan.ops, this.files);
        return await this.finish(profileId, current, plan.result, commitState(plan.state, written), errors);
      } catch (error) {
        await this.patchLink(profileId, id, { lastSync: this.now(), lastError: error.message });
        throw error;
      }
    });
  }

  // Mode navigateur : manifeste + contenus envoyés ; renvoie { need } ou { ops, result }. Les contenus reçus
  // sont gardés dix minutes pour ne pas être renvoyés au tour suivant.
  async plan(profileId, id, { entries = [], uploads = [], attachmentFolder = "/" } = {}) {
    const link = this.link(profileId, id);
    if (link.mode !== "browser") throw fail("Ce coffre est sur le serveur.", 409);
    return this.exclusive(id, async () => {
      const cache = this.uploads.get(id)?.at > this.now() - UPLOAD_TTL_MS ? this.uploads.get(id).files : new Map();
      const sizes = new Map(entries.map((entry) => [vaultPath(entry.path), entry]));
      for (const upload of uploads) { const clean = vaultPath(upload.path); if (clean && sizes.has(clean)) cache.set(clean, upload.data); }
      this.uploads.set(id, { at: this.now(), files: cache });
      try {
        const current = this.link(profileId, id);
        const plan = await planVaultSync({ notes: this.notes, files: this.files, profileId, link: current, now: this.now(), vault: { entries, read: (file) => { const data = cache.get(file); return data && data.length === sizes.get(file)?.size ? data : null; }, attachmentFolder } });
        if (plan.need) return { need: plan.need };
        this.uploads.delete(id);
        await this.patchLink(profileId, id, { state: plan.state });
        return { ops: plan.ops, result: plan.result };
      } catch (error) {
        await this.patchLink(profileId, id, { lastSync: this.now(), lastError: error.message });
        throw error;
      }
    });
  }

  async commit(profileId, id, { written = [], result = null, errors = [] } = {}) {
    const link = this.link(profileId, id);
    const summary = { created: 0, updated: 0, unchanged: 0, pushed: 0, trashed: 0, conflicts: [], errors: [], ...(result || {}) };
    summary.conflicts = Array.isArray(summary.conflicts) ? summary.conflicts.slice(0, 200) : [];
    summary.errors = Array.isArray(summary.errors) ? summary.errors.slice(0, 200) : [];
    const failures = (Array.isArray(errors) ? errors : []).slice(0, 200).map((item) => ({ path: String(item.path || "").slice(0, 300), error: String(item.error || "").slice(0, 300) }));
    await this.finish(profileId, link, summary, commitState(link.state || { notes: {}, files: {} }, Array.isArray(written) ? written.slice(0, MAX_VAULT_FILES) : []), failures);
    return this.status(profileId);
  }

  watch(profileId, link) {
    if (!this.watchEnabled || this.watchers.has(link.id) || !link.path || !this.isAdmin(profileId)) return;
    try {
      const watcher = fs.watch(link.path, { recursive: true, persistent: false }, (_event, name) => {
        // Changements de .obsidian, .trash et de nos fichiers temporaires : ignorés.
        if (name && String(name).split(/[\\/]/).some((part) => part.startsWith("."))) return;
        if (!this.isAdmin(profileId)) { this.unwatch(link.id); return; }
        clearTimeout(watcher.timer);
        watcher.timer = setTimeout(() => this.sync(profileId, link.id).catch((error) => this.log.warn?.(`[obsidian] ${error.message}`)), WATCH_DELAY_MS);
        watcher.timer.unref?.();
      });
      watcher.on("error", () => this.unwatch(link.id));
      this.watchers.set(link.id, watcher);
    } catch (error) {
      this.log.warn?.(`[obsidian] surveillance impossible : ${error.message}`);
    }
  }

  unwatch(id) {
    const watcher = this.watchers.get(id);
    if (!watcher) return;
    clearTimeout(watcher.timer);
    watcher.close();
    this.watchers.delete(id);
  }

  // Passage de secours (événements perdus, changements faits dans Noyau) : coffres serveur automatiques.
  async tick() {
    let count = 0;
    for (const [profileId, state] of this.profiles()) {
      for (const link of state.links || []) {
        if (link.mode !== "server" || !link.auto || !this.isAdmin(profileId) || this.running.has(link.id) || (link.lastSync && this.now() - link.lastSync < AUTO_EVERY_MS)) continue;
        await this.sync(profileId, link.id).then(() => { count += 1; }).catch((error) => this.log.error?.("[obsidian]", error.message));
      }
    }
    return count;
  }

  async removeProfile(profileId) {
    for (const link of this.state(profileId).links || []) this.unwatch(link.id);
    await this.store.remove(profileId);
  }
}
