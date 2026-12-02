// SPDX-License-Identifier: AGPL-3.0-only
// Notes : carnets personnels, communs ou de projet, notes Markdown, recherche plein texte.
// Droits : modèle commun { ownerId, sharing } (access-control.js). Une note hérite du plus fort accès
// entre elle-même, son carnet et le projet du carnet. Aucun accès implicite d'un admin.
import crypto from "node:crypto";
import { accessLevel, normalizeSharing, strongestAccess } from "./access-control.js";
import { SessionStore } from "./session-store.js";

export const MAX_TITLE = 200;
export const MAX_BODY = 200_000;
const MAX_TAGS = 20;
const MAX_TAG = 40;
const MAX_FOLDER = 160;
const MAX_NOTES_PER_OWNER = 5_000;
const MAX_NOTEBOOKS_PER_OWNER = 200;
const TRASH_DAYS = 30;
const COLORS = ["slate", "blue", "green", "amber", "red", "violet"];
const RANK = { read: 1, write: 2, owner: 3 };

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const newId = (prefix) => `${prefix}-${crypto.randomBytes(9).toString("base64url").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12)}`;
const atLeast = (level, need) => Boolean(level && RANK[level] >= RANK[need]);
const cleanLine = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

// Minuscules, sans accents : « Été » trouve « ete ».
export const fold = (text) => String(text || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function cleanTags(value) {
  const list = Array.isArray(value) ? value : String(value || "").split(",");
  const seen = new Set();
  const tags = [];
  for (const raw of list) {
    const tag = cleanLine(raw, MAX_TAG).replace(/^#+/, "").replace(/[,]/g, "");
    if (!tag || seen.has(fold(tag))) continue;
    seen.add(fold(tag));
    tags.push(tag);
    if (tags.length >= MAX_TAGS) break;
  }
  return tags;
}

// #tags écrits dans le texte, comme Obsidian : après un blanc, au moins une lettre, hors code.
export function inlineTags(body) {
  const text = String(body || "").replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, "").replace(/`[^`\n]*`/g, "");
  const found = [];
  for (const match of text.matchAll(/(?:^|[\s(])#([\p{L}\p{N}_/-]*\p{L}[\p{L}\p{N}_/-]*)/gu)) found.push(match[1].replace(/[/-]+$/, ""));
  return cleanTags(found);
}
export const noteTags = (note) => cleanTags([...(note.tags || []), ...inlineTags(note.body)]);

// « Réunions / 2026 » -> « Réunions/2026 » ; pas de segment vide ni de « .. ».
export function cleanFolder(value) {
  return String(value || "").split("/").map((part) => cleanLine(part, 60)).filter((part) => part && part !== "." && part !== "..").join("/").slice(0, MAX_FOLDER);
}

// Liens internes Markdown : [texte](?session=ID), (?todo=ID), (?note=ID), aussi avec /? ou une origine.
export function extractLinks(body) {
  const links = { sessions: new Set(), todos: new Set(), notes: new Set() };
  const pattern = /\]\(\s*<?(?:[a-z]+:\/\/[^\s)?]*)?\/?\?([^\s)>]+)>?\s*\)/gi;
  for (const match of String(body || "").matchAll(pattern)) {
    const query = new URLSearchParams(match[1].split("#")[0]);
    for (const [key, target] of [["session", "sessions"], ["todo", "todos"], ["note", "notes"]]) {
      const value = query.get(key);
      if (value && /^[\w.:-]{1,120}$/.test(value)) links[target].add(value);
    }
  }
  return { sessions: [...links.sessions], todos: [...links.todos], notes: [...links.notes] };
}

export function noteTitle(title, body) {
  const given = cleanLine(title, MAX_TITLE);
  if (given) return given;
  const firstLine = String(body || "").split("\n").map((line) => line.replace(/^\s*(#{1,6}\s+|[-*+]\s+(\[[ xX]\]\s+)?|>\s*)/, "").trim()).find(Boolean);
  return cleanLine(firstLine || "", MAX_TITLE);
}

// Texte brut pour l'extrait : sans syntaxe Markdown ni URL de lien.
export function plainText(body) {
  return String(body || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(#{1,6}|>|[-*+]\s+\[[ xX]\]|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*_`~|]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// Termes : mots, « expression exacte », tag:x, -exclu.
export function parseQuery(text) {
  const terms = [];
  const excluded = [];
  const tags = [];
  for (const match of String(text || "").matchAll(/(-?)(?:"([^"]+)"|(\S+))/g)) {
    const raw = match[2] ?? match[3];
    if (!raw) continue;
    if (/^(tag|#)/i.test(raw) && !match[2]) {
      const tag = raw.replace(/^tag:|^#/i, "");
      if (tag) { tags.push(fold(tag)); continue; }
    }
    (match[1] ? excluded : terms).push(fold(raw));
  }
  return { terms, excluded, tags };
}

// files : texte des PDF joints ({ folded }), compté comme le corps de la note.
export function searchScore(note, query, files = []) {
  const title = fold(note.title);
  const text = fold(plainText(note.body));
  const tags = noteTags(note).map(fold);
  const inFiles = (term) => files.some((file) => file.folded.includes(term));
  if (query.tags.some((tag) => !tags.includes(tag))) return 0;
  if (query.excluded.some((term) => title.includes(term) || text.includes(term) || inFiles(term))) return 0;
  let score = query.tags.length ? 1 : 0;
  for (const term of query.terms) {
    const inTitle = title.includes(term);
    const inTags = tags.some((tag) => tag.includes(term));
    const inBody = text.includes(term) || inFiles(term);
    if (!inTitle && !inTags && !inBody) return 0;
    score += (inTitle ? 6 : 0) + (inTags ? 3 : 0) + (inBody ? 1 : 0) + (title.startsWith(term) ? 2 : 0);
  }
  return score;
}

// Extrait centré sur le premier terme trouvé ; les positions des termes servent au surlignage.
export function snippet(body, terms = [], size = 180) {
  return excerpt(plainText(body), terms, size);
}

// Terme absent du titre et du corps mais présent dans un PDF joint : l'extrait vient du PDF.
export function fileMatch(note, terms = [], files = [], size = 180) {
  if (!terms.length || !files.length) return null;
  const title = fold(note.title);
  const text = fold(plainText(note.body));
  if (terms.some((term) => title.includes(term) || text.includes(term))) return null;
  const file = files.find((entry) => terms.some((term) => entry.folded.includes(term)));
  return file ? { file: file.name, snippet: excerpt(file.text.replace(/\s+/g, " "), terms, size) } : null;
}

function excerpt(text, terms, size) {
  if (!text) return "";
  const folded = fold(text);
  let at = -1;
  for (const term of terms) {
    const index = folded.indexOf(term);
    if (index >= 0 && (at < 0 || index < at)) at = index;
  }
  if (at < 0 || text.length <= size) return text.slice(0, size) + (text.length > size ? "…" : "");
  const start = Math.max(0, at - Math.floor(size / 3));
  return `${start > 0 ? "…" : ""}${text.slice(start, start + size).trim()}${start + size < text.length ? "…" : ""}`;
}

export class NotesService {
  constructor({ dir, file, notebooksFile, projectAccess = () => null, projectInfo = () => null, knownProfile = () => true, remindAt = () => null, attachmentTexts = () => [], now = () => Date.now() }) {
    this.attachmentTexts = attachmentTexts;
    // citable(profileId, body, previousBody): set by NoteFiles; refuses references to files the author cannot read.
    this.citable = () => true;
    this.notes = new SessionStore(file || `${dir}/notes.json`);
    this.notebooks = new SessionStore(notebooksFile || `${dir}/notebooks.json`);
    this.projectAccess = projectAccess;
    this.projectInfo = projectInfo;
    this.knownProfile = knownProfile;
    this.remindAt = remindAt;
    this.now = now;
  }

  async load() {
    await Promise.all([this.notes.load(), this.notebooks.load()]);
    await this.purgeTrash();
  }

  async purgeTrash() {
    const limit = this.now() - TRASH_DAYS * 86_400_000;
    const expired = Object.values(this.notes.all()).filter((note) => note.trashedAt && note.trashedAt < limit);
    for (const note of expired) delete this.notes.data[note.id];
    if (expired.length) await this.notes.persist();
    return expired.length;
  }

  // ----- Droits -----

  notebookLevel(notebook, profileId) {
    if (!notebook) return null;
    const project = notebook.projectId ? this.projectAccess(profileId, notebook.projectId) : null;
    return strongestAccess(accessLevel(notebook, profileId), project);
  }

  noteLevel(note, profileId) {
    if (!note) return null;
    return strongestAccess(accessLevel(note, profileId), this.notebookLevel(this.notebooks.get(note.notebookId), profileId));
  }

  // agentOnly : un jeton d'API (agent, MCP) ne voit que les carnets de projet.
  visibleNotebook(notebook, profileId, { agentOnly = false } = {}) {
    if (!notebook) return false;
    if (agentOnly && !notebook.projectId) return false;
    return Boolean(this.notebookLevel(notebook, profileId));
  }

  readableNote(note, profileId, { agentOnly = false } = {}) {
    if (!note) return false;
    if (agentOnly && !this.notebooks.get(note.notebookId)?.projectId) return false;
    return Boolean(this.noteLevel(note, profileId));
  }

  // 404 sans lecture, 403 avec lecture sans le droit demandé.
  requireNote(id, profileId, need = "read", options = {}) {
    const note = this.notes.get(String(id || ""));
    if (!note || !this.readableNote(note, profileId, options)) throw fail("Note introuvable.", 404);
    if (!atLeast(this.noteLevel(note, profileId), need)) throw fail(need === "owner" ? "Seul le propriétaire peut faire cela." : "Note en lecture seule.", 403);
    return note;
  }

  requireNotebook(id, profileId, need = "read", options = {}) {
    const notebook = this.notebooks.get(String(id || ""));
    if (!notebook || !this.visibleNotebook(notebook, profileId, options)) throw fail("Carnet introuvable.", 404);
    if (!atLeast(this.notebookLevel(notebook, profileId), need)) throw fail(need === "owner" ? "Seul le propriétaire du carnet peut faire cela." : "Carnet en lecture seule.", 403);
    return notebook;
  }

  // ----- Carnets -----

  async ensurePersonal(profileId) {
    const existing = Object.values(this.notebooks.all()).find((notebook) => notebook.ownerId === profileId && notebook.personal);
    if (existing) return existing;
    const at = this.now();
    const notebook = { id: newId("nb"), name: "Mes notes", ownerId: profileId, personal: true, projectId: null, color: "slate", sharing: { mode: "private", users: [] }, createdAt: at, updatedAt: at };
    await this.notebooks.set(notebook.id, notebook);
    return notebook;
  }

  // Un seul carnet par projet ; son propriétaire est celui du projet.
  async ensureProjectNotebook(profileId, projectId) {
    const project = this.projectInfo(projectId);
    if (!project || !atLeast(this.projectAccess(profileId, projectId), "read")) throw fail("Projet introuvable.", 404);
    const existing = Object.values(this.notebooks.all()).find((notebook) => notebook.projectId === projectId);
    if (existing) return existing;
    const at = this.now();
    const notebook = { id: newId("nb"), name: project.name || "Projet", ownerId: project.ownerId || profileId, personal: false, projectId, color: "blue", sharing: { mode: "private", users: [] }, createdAt: at, updatedAt: at };
    await this.notebooks.set(notebook.id, notebook);
    return notebook;
  }

  listNotebooks(profileId, options = {}) {
    return Object.values(this.notebooks.all())
      .filter((notebook) => this.visibleNotebook(notebook, profileId, options))
      .map((notebook) => this.notebookView(notebook, profileId))
      .sort((a, b) => Number(b.personal) - Number(a.personal) || Number(Boolean(a.projectId)) - Number(Boolean(b.projectId)) || a.name.localeCompare(b.name, "fr"));
  }

  notebookView(notebook, profileId) {
    const notes = Object.values(this.notes.all()).filter((note) => note.notebookId === notebook.id && !note.trashedAt && this.readableNote(note, profileId));
    const project = notebook.projectId ? this.projectInfo(notebook.projectId) : null;
    return {
      id: notebook.id, name: project?.name || notebook.name, color: notebook.color, personal: Boolean(notebook.personal), projectId: notebook.projectId || null,
      ownerId: notebook.ownerId, sharing: notebook.ownerId === profileId ? notebook.sharing : { mode: notebook.sharing?.mode || "private" },
      access: this.notebookLevel(notebook, profileId), count: notes.length, updatedAt: notebook.updatedAt,
    };
  }

  async createNotebook(profileId, input = {}) {
    if (input.projectId) return this.notebookView(await this.ensureProjectNotebook(profileId, String(input.projectId)), profileId);
    const name = cleanLine(input.name, 80);
    if (!name) throw fail("Nom du carnet requis.");
    if (Object.values(this.notebooks.all()).filter((notebook) => notebook.ownerId === profileId).length >= MAX_NOTEBOOKS_PER_OWNER) throw fail("Trop de carnets.");
    const at = this.now();
    const notebook = {
      id: newId("nb"), name, ownerId: profileId, personal: false, projectId: null, color: COLORS.includes(input.color) ? input.color : "slate",
      sharing: normalizeSharing(input.sharing, { ownerId: profileId, knownProfile: this.knownProfile }), createdAt: at, updatedAt: at,
    };
    await this.notebooks.set(notebook.id, notebook);
    return this.notebookView(notebook, profileId);
  }

  async updateNotebook(profileId, id, input = {}) {
    const notebook = this.requireNotebook(id, profileId, "write");
    const next = { ...notebook };
    if (input.name !== undefined && !notebook.projectId) {
      next.name = cleanLine(input.name, 80);
      if (!next.name) throw fail("Nom du carnet requis.");
    }
    if (input.color !== undefined) next.color = COLORS.includes(input.color) ? input.color : notebook.color;
    if (input.sharing !== undefined) {
      if (notebook.ownerId !== profileId) throw fail("Seul le propriétaire du carnet peut le partager.", 403);
      if (notebook.personal || notebook.projectId) throw fail(notebook.personal ? "Le carnet « Mes notes » reste privé : partagez une note ou créez un carnet commun." : "Un carnet de projet suit les droits du projet.");
      next.sharing = normalizeSharing(input.sharing, { ownerId: profileId, knownProfile: this.knownProfile });
    }
    next.updatedAt = this.now();
    await this.notebooks.set(id, next);
    return this.notebookView(next, profileId);
  }

  // Les notes du carnet partent à la corbeille, dans « Mes notes » du propriétaire de chaque note.
  async removeNotebook(profileId, id) {
    const notebook = this.requireNotebook(id, profileId, "owner");
    if (notebook.personal) throw fail("Le carnet « Mes notes » ne se supprime pas.");
    const at = this.now();
    const moved = [];
    for (const note of Object.values(this.notes.all()).filter((item) => item.notebookId === id)) {
      const home = await this.ensurePersonal(note.ownerId);
      moved.push([note.id, { ...note, notebookId: home.id, trashedAt: note.trashedAt || at, updatedAt: at }]);
    }
    if (moved.length) await this.notes.setMany(moved);
    await this.notebooks.remove(id);
    return { removed: true, trashed: moved.length };
  }

  // ----- Notes -----

  summary(note, profileId, terms = []) {
    const notebook = this.notebooks.get(note.notebookId);
    const found = terms.length ? fileMatch(note, terms, this.attachmentTexts(note.body)) : null;
    return {
      id: note.id, title: note.title || "", notebookId: note.notebookId, projectId: notebook?.projectId || null, folder: note.folder || "", tags: note.tags || [],
      pinned: (note.pinnedBy || []).includes(profileId), snippet: found?.snippet || snippet(note.body, terms), matchFile: found?.file || null, ownerId: note.ownerId, updatedBy: note.updatedBy || note.ownerId, via: note.via || null,
      shared: note.sharing?.mode && note.sharing.mode !== "private", access: this.noteLevel(note, profileId),
      remindAt: this.remindAt(profileId, note.id), createdAt: note.createdAt, updatedAt: note.updatedAt, trashedAt: note.trashedAt || null, links: note.links,
      origin: note.source?.kind || null,
    };
  }

  view(note, profileId) {
    const backlinks = Object.values(this.notes.all())
      .filter((other) => other.id !== note.id && !other.trashedAt && other.links?.notes?.includes(note.id) && this.readableNote(other, profileId))
      .map((other) => ({ id: other.id, title: other.title }));
    return {
      ...this.summary(note, profileId), body: note.body || "", snippet: undefined, backlinks,
      sharing: note.ownerId === profileId ? note.sharing : { mode: note.sharing?.mode || "private" },
    };
  }

  // Filtres : q, notebook, project, tag, folder, pinned, link (id de fil, de tâche ou de note), trash.
  list(profileId, filters = {}, options = {}) {
    const query = parseQuery(filters.q);
    const searching = query.terms.length || query.tags.length || query.excluded.length;
    const folder = filters.folder ? cleanFolder(filters.folder) : "";
    const notebookFor = (note) => this.notebooks.get(note.notebookId);
    const all = Object.values(this.notes.all()).filter((note) => this.readableNote(note, profileId, options));
    const live = all.filter((note) => Boolean(note.trashedAt) === Boolean(filters.trash));
    const scoped = live.filter((note) => {
      if (filters.notebook && note.notebookId !== filters.notebook) return false;
      if (filters.project && notebookFor(note)?.projectId !== filters.project) return false;
      if (filters.tag && !noteTags(note).some((tag) => fold(tag) === fold(filters.tag))) return false;
      if (folder && note.folder !== folder && !String(note.folder || "").startsWith(`${folder}/`)) return false;
      if (filters.pinned && !(note.pinnedBy || []).includes(profileId)) return false;
      if (filters.link) {
        const links = note.links || {};
        if (![...(links.sessions || []), ...(links.todos || []), ...(links.notes || [])].includes(filters.link)) return false;
      }
      return true;
    });
    const scored = scoped.map((note) => ({ note, score: searching ? searchScore(note, query, this.attachmentTexts(note.body)) : 1 })).filter((entry) => entry.score > 0);
    scored.sort((a, b) => {
      if (!filters.trash) {
        const pinned = Number((b.note.pinnedBy || []).includes(profileId)) - Number((a.note.pinnedBy || []).includes(profileId));
        if (pinned) return pinned;
      }
      return (searching ? b.score - a.score : 0) || b.note.updatedAt - a.note.updatedAt;
    });
    const limit = Math.min(Math.max(Number(filters.limit) || 500, 1), 1000);
    // Étiquettes et dossiers du périmètre (hors filtre étiquette/dossier) pour la barre latérale.
    const facetBase = live.filter((note) => (!filters.notebook || note.notebookId === filters.notebook) && (!filters.project || notebookFor(note)?.projectId === filters.project));
    const tagCounts = new Map();
    const folders = new Set();
    for (const note of facetBase) {
      for (const tag of noteTags(note)) tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
      if (note.folder) { const parts = note.folder.split("/"); for (let i = 1; i <= parts.length; i += 1) folders.add(parts.slice(0, i).join("/")); }
    }
    return {
      notes: scored.slice(0, limit).map(({ note }) => this.summary(note, profileId, query.terms)),
      total: scored.length,
      tags: [...tagCounts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "fr")),
      folders: [...folders].sort((a, b) => a.localeCompare(b, "fr")),
      trashCount: all.filter((note) => note.trashedAt).length,
    };
  }

  // Note déjà importée depuis la même source (import récurrent, synchro OneNote).
  findBySource(profileId, kind, key) {
    return Object.values(this.notes.all()).find((note) => note.source?.kind === kind && note.source?.key === key && note.ownerId === profileId) || null;
  }

  // Export : notes lisibles, hors corbeille, éventuellement d'un seul carnet.
  exportable(profileId, notebookId = null) {
    return Object.values(this.notes.all()).filter((note) => !note.trashedAt && this.readableNote(note, profileId) && (!notebookId || note.notebookId === notebookId))
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  get(profileId, id, options = {}) {
    return this.view(this.requireNote(id, profileId, "read", options), profileId);
  }

  // Copie hors ligne : notes lisibles avec leur corps (sans rétroliens), modifiées après `since`.
  // `ids` liste toutes les notes encore lisibles pour que l'appareil oublie les autres.
  offlineBundle(profileId, { since = 0 } = {}, options = {}) {
    const until = this.now();
    const readable = Object.values(this.notes.all()).filter((note) => this.readableNote(note, profileId, options));
    const changed = readable.filter((note) => Math.max(note.updatedAt || 0, note.trashedAt || 0) > (Number(since) || 0));
    return {
      notes: changed.map((note) => ({ ...this.summary(note, profileId), body: note.body || "", snippet: undefined, sharing: { mode: note.sharing?.mode || "private" } })),
      ids: readable.map((note) => note.id),
      notebooks: this.listNotebooks(profileId, options),
      until,
    };
  }

  async create(profileId, input = {}, options = {}) {
    let notebook;
    if (input.projectId) notebook = await this.ensureProjectNotebook(profileId, String(input.projectId));
    else if (input.notebookId) notebook = this.requireNotebook(input.notebookId, profileId, "write", options);
    else if (options.agentOnly) throw fail("Un agent écrit dans le carnet d'un projet : précisez le projet.");
    else notebook = await this.ensurePersonal(profileId);
    if (options.agentOnly && !notebook.projectId) throw fail("Carnet introuvable.", 404);
    if (!atLeast(this.notebookLevel(notebook, profileId), "write")) throw fail("Carnet en lecture seule.", 403);
    if (Object.values(this.notes.all()).filter((note) => note.ownerId === profileId).length >= MAX_NOTES_PER_OWNER) throw fail("Trop de notes pour ce profil.");
    const body = String(input.body ?? "").slice(0, MAX_BODY);
    if (!this.citable(profileId, body, "")) throw fail("Pièce jointe introuvable.", 403);
    const at = this.now();
    const createdAt = Number.isFinite(options.createdAt) && options.createdAt < at ? options.createdAt : at;
    const note = {
      id: newId("note"), notebookId: notebook.id, ownerId: profileId, title: noteTitle(input.title, body), body, tags: cleanTags(input.tags), folder: cleanFolder(input.folder),
      sharing: normalizeSharing(input.sharing, { ownerId: profileId, knownProfile: this.knownProfile }), pinnedBy: input.pinned ? [profileId] : [],
      links: extractLinks(body), createdAt, updatedAt: at, createdBy: profileId, updatedBy: profileId, via: options.via || null, trashedAt: null,
      ...(options.source ? { source: { ...options.source, syncedAt: at } } : {}),
    };
    await this.notes.set(note.id, note);
    return this.view(note, profileId);
  }

  // baseUpdatedAt : refus (409) si la note a changé entre-temps, avec la version courante.
  async update(profileId, id, input = {}, options = {}) {
    const onlyPin = Object.keys(input).every((key) => key === "pinned");
    const note = this.requireNote(id, profileId, onlyPin ? "read" : "write", options);
    if (input.baseUpdatedAt !== undefined && Number(input.baseUpdatedAt) !== note.updatedAt && !onlyPin) {
      throw Object.assign(fail("Cette note a été modifiée ailleurs entre-temps.", 409), { current: this.view(note, profileId) });
    }
    const next = { ...note };
    let content = false;
    if (input.body !== undefined && !this.citable(profileId, String(input.body).slice(0, MAX_BODY), note.body)) throw fail("Pièce jointe introuvable.", 403);
    if (input.body !== undefined) { next.body = String(input.body).slice(0, MAX_BODY); next.links = extractLinks(next.body); content = true; }
    if (input.title !== undefined || input.body !== undefined) { next.title = noteTitle(input.title ?? note.title, next.body); content = true; }
    if (input.tags !== undefined) { next.tags = cleanTags(input.tags); content = true; }
    if (input.folder !== undefined) { next.folder = cleanFolder(input.folder); content = true; }
    if (input.notebookId !== undefined && input.notebookId !== note.notebookId) {
      const target = this.requireNotebook(input.notebookId, profileId, "write", options);
      if (!atLeast(this.noteLevel(note, profileId), "owner") && !atLeast(this.notebookLevel(this.notebooks.get(note.notebookId), profileId), "write")) throw fail("Déplacement refusé.", 403);
      next.notebookId = target.id;
      content = true;
    }
    if (input.sharing !== undefined) {
      if (note.ownerId !== profileId) throw fail("Seul l'auteur de la note peut la partager.", 403);
      next.sharing = normalizeSharing(input.sharing, { ownerId: profileId, knownProfile: this.knownProfile });
      content = true;
    }
    if (input.pinned !== undefined) {
      const pins = new Set(note.pinnedBy || []);
      if (input.pinned) pins.add(profileId); else pins.delete(profileId);
      next.pinnedBy = [...pins];
    }
    if (content) { next.updatedAt = Math.max(this.now(), note.updatedAt + 1); next.updatedBy = profileId; next.via = options.via || null; }
    if (options.source) next.source = { ...options.source, syncedAt: next.updatedAt };
    await this.notes.set(id, next);
    return this.view(next, profileId);
  }

  async trash(profileId, id, options = {}) {
    const note = this.requireNote(id, profileId, "write", options);
    const next = { ...note, trashedAt: this.now(), updatedAt: Math.max(this.now(), note.updatedAt + 1) };
    await this.notes.set(id, next);
    return { trashed: true, id };
  }

  async restore(profileId, id) {
    const note = this.requireNote(id, profileId, "write");
    let notebookId = note.notebookId;
    if (!this.notebooks.get(notebookId)) notebookId = (await this.ensurePersonal(note.ownerId)).id;
    const next = { ...note, notebookId, trashedAt: null, updatedAt: Math.max(this.now(), note.updatedAt + 1) };
    await this.notes.set(id, next);
    return this.view(next, profileId);
  }

  async purge(profileId, id) {
    // Trash is undoable, so write is enough; erasing for good is the owner's call.
    const note = this.requireNote(id, profileId, "owner");
    if (!note.trashedAt) throw fail("Mettez d'abord la note à la corbeille.");
    await this.notes.remove(id);
    return { removed: true };
  }

  // Suppression d'un profil : ses carnets et notes partent, son nom quitte les partages.
  async removeProfile(profileId) {
    const strip = (sharing) => (sharing?.mode === "users" ? normalizeSharing({ ...sharing, users: sharing.users.filter((user) => user.id !== profileId) }) : sharing);
    const owned = new Set(Object.values(this.notebooks.all()).filter((notebook) => notebook.ownerId === profileId && !notebook.projectId).map((notebook) => notebook.id));
    for (const note of Object.values(this.notes.all())) {
      if (note.ownerId === profileId || owned.has(note.notebookId)) delete this.notes.data[note.id];
      else this.notes.data[note.id] = { ...note, sharing: strip(note.sharing), pinnedBy: (note.pinnedBy || []).filter((id) => id !== profileId) };
    }
    for (const id of owned) delete this.notebooks.data[id];
    for (const notebook of Object.values(this.notebooks.all())) this.notebooks.data[notebook.id] = { ...notebook, sharing: strip(notebook.sharing) };
    await Promise.all([this.notes.persist(), this.notebooks.persist()]);
  }
}
