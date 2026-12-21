// SPDX-License-Identifier: AGPL-3.0-only
// Sync engine shared by both modes: compares the vault with the linked notebook, updates the Noyau notes
// and lists the vault operations left to apply (write, rename, trash), then confirmed by commitState.
import path from "node:path";
import { MAX_NOTE_FILE_BYTES, fileId, fileName } from "./note-files.js";
import { MAX_BODY, cleanFolder, cleanTags } from "./notes.js";
import { MAX_VAULT_FILES } from "./obsidian-local-vault.js";
import { httpError as fail } from "./http-error.js";
import {
  attachmentDir,
  attachmentTargets,
  digest,
  dirOf,
  isNote,
  isTracked,
  joinNote,
  lower,
  mergeFront,
  notePath,
  noyauToVault,
  safeSegment,
  splitNote,
  stem,
  uniquePath,
  vaultPath,
  vaultToNoyau,
} from "./obsidian-markdown.js";
import { VaultIndex } from "./obsidian-vault-index.js";

const MAX_VAULT_NOTES = 5_000;
const MAX_TITLE_LENGTH = 200;
const CONFLICT_NAME = / \(conflit Noyau \d{4}-\d{2}-\d{2}\)(?: \d+)?\.md$/i;
const RANK = { read: 1, write: 2, owner: 3 };

function dayOf(time) {
  return new Date(time).toISOString().slice(0, 10);
}

// The vault file is as last seen: same date and size, and no write of ours still unconfirmed.
function isUnchanged(known, entry) {
  return known && !known.pending && known.mtime === entry.mtime && known.size === entry.size;
}

function aliasesOf(data) {
  return [].concat(data.aliases || data.alias || []);
}

function tagsOf(data) {
  const tags = Array.isArray(data.tags) ? data.tags : data.tags ? String(data.tags).split(/[,\s]+/) : [];
  const tag = Array.isArray(data.tag) ? data.tag : [];
  return cleanTags([...tags, ...tag]);
}

// Only errors with a status (bad input, limits) are reported per note; anything else aborts the sync.
function reportOrThrow(error, errors, entry) {
  if (!error.statusCode) throw error;
  errors.push({ ...entry, error: error.message });
}

class VaultSyncPlan {
  constructor({ notes, files, profileId, link, vault, now }) {
    this.notes = notes;
    this.files = files;
    this.profileId = profileId;
    this.link = link;
    this.vault = vault;
    this.now = now;
    this.state = { notes: { ...(link.state?.notes || {}) }, files: { ...(link.state?.files || {}) } };
    this.result = { created: 0, updated: 0, unchanged: 0, pushed: 0, trashed: 0, conflicts: [], errors: [] };
    this.entries = new Map();
    this.need = new Set();
    this.contents = new Map();
    this.fileFor = new Map();
    this.parsed = new Map();
    this.ops = [];
    this.pulled = [];
  }

  async run() {
    this.collectEntries();
    await this.readChanged();
    if (this.need.size) return { need: [...this.need] };
    this.prepareNotebook();
    this.detectRenames();
    this.collectAliases();
    await this.syncTracked();
    await this.matchNewFiles();
    await this.importPulled();
    await this.pushUnwritten();
    this.settleFiles();
    return { ops: this.ops, state: this.state, result: this.result };
  }

  collectEntries() {
    for (const entry of this.vault.entries || []) {
      const clean = vaultPath(entry.path);
      if (!clean || !isTracked(clean) || this.entries.has(clean)) continue;
      this.entries.set(clean, { path: clean, mtime: Number(entry.mtime) || 0, size: Number(entry.size) || 0 });
    }
    const noteCount = [...this.entries.keys()].filter(isNote).length;
    if (noteCount > MAX_VAULT_NOTES || this.entries.size > MAX_VAULT_FILES) {
      throw fail(`Vault too large. The limits are ${MAX_VAULT_NOTES} notes and ${MAX_VAULT_FILES} files.`, 413);
    }
  }

  // Content of a vault file; null (and listed in `need`) when the browser has not sent it yet.
  async load(file) {
    if (this.contents.has(file)) return this.contents.get(file);
    const data = await this.vault.read(file);
    if (data === null || data === undefined) {
      this.need.add(file);
      return null;
    }
    this.contents.set(file, Buffer.from(data));
    return this.contents.get(file);
  }

  isNoteToRead(entry) {
    if (!isNote(entry.path) || CONFLICT_NAME.test(entry.path)) return false;
    const known = this.state.notes[entry.path];
    return !isUnchanged(known, entry) || (known?.refs || []).some((ref) => this.dirtyFiles.has(ref));
  }

  // 1. Changed attachments, changed notes (or notes citing a changed attachment), then what they cite.
  async readChanged() {
    const values = [...this.entries.values()];
    const changedFiles = values.filter((entry) => !isNote(entry.path) && !isUnchanged(this.state.files[entry.path], entry));
    this.dirtyFiles = new Set(changedFiles.map((entry) => entry.path));
    const toRead = values.filter((entry) => this.isNoteToRead(entry)).map((entry) => entry.path);
    for (const file of toRead) await this.load(file);
    this.index = new VaultIndex(this.entries.keys());
    for (const file of toRead) {
      const data = this.contents.get(file);
      if (!data) continue;
      const split = splitNote(data.toString("utf8"));
      this.parsed.set(file, { ...split, hash: digest(data) });
      for (const ref of attachmentTargets(split.body)) await this.wantFile(ref.target, dirOf(file), ref.relative);
    }
  }

  findAttachment(target, fromDir, relative) {
    return (relative && this.index.relative(target, fromDir)) || this.index.resolve(target, fromDir, false);
  }

  // Attachment cited by a note: its Noyau file id, read from the vault only when new or changed.
  async wantFile(target, fromDir, relative) {
    const found = this.findAttachment(target, fromDir, relative);
    if (!found || isNote(found)) return null;
    if (this.fileFor.has(found)) return this.fileFor.get(found);
    const name = fileName(path.posix.basename(found));
    const known = this.state.files[found];
    if (known?.id && !this.dirtyFiles.has(found)) {
      this.fileFor.set(found, { id: known.id, name, path: found });
      return this.fileFor.get(found);
    }
    const entry = this.entries.get(found);
    if (!entry || entry.size > MAX_NOTE_FILE_BYTES) return null;
    const data = await this.load(found);
    if (!data) return null;
    this.fileFor.set(found, { id: fileId(data), name, path: found, data });
    return this.fileFor.get(found);
  }

  // 2. Notes of the linked notebook (and tracked notes, even moved to the trash or elsewhere).
  prepareNotebook() {
    this.notebookId = this.link.notebookId;
    if (!this.notes.notebooks.get(this.notebookId)) throw fail("The linked Noyau notebook was deleted.", 409);
    this.live = this.notes.exportable(this.profileId, this.notebookId).filter((note) => this.canWrite(note));
    const trackedPaths = Object.entries(this.state.notes).filter(([, value]) => value.noteId);
    this.pathOf = new Map(trackedPaths.map(([file, value]) => [value.noteId, file]));
    this.taken = new Set([...this.entries.keys()].map(lower));
  }

  canWrite(note) {
    return RANK[this.notes.noteLevel(note, this.profileId)] >= RANK.write;
  }

  isSynced(note) {
    return note.source?.kind === "obsidian" && note.source.link === this.link.id;
  }

  isChangedInNoyau(note) {
    return !this.isSynced(note) || note.updatedAt > (note.source.syncedAt || 0);
  }

  isVaultChanged(file) {
    return this.parsed.has(file) && this.parsed.get(file).hash !== this.state.notes[file]?.hash;
  }

  source(key) {
    return { kind: "obsidian", key, link: this.link.id, label: this.link.name };
  }

  vaultKey(file) {
    return `vault:${this.link.id}:${file}`;
  }

  sourceFor(file) {
    return this.source(this.vaultKey(this.pathOf.get(this.state.notes[file]?.noteId) || file));
  }

  // Rename on the vault side: a tracked file disappeared and a new file with identical content.
  detectRenames() {
    for (const [file, known] of Object.entries(this.state.notes)) {
      if (this.entries.has(file)) continue;
      const twin = [...this.parsed.entries()].find(([other, info]) => {
        if (this.state.notes[other]) return false;
        return info.hash === known.hash || (known.prev && info.hash === known.prev);
      });
      if (!twin) continue;
      const entry = this.entries.get(twin[0]);
      this.state.notes[twin[0]] = { ...known, mtime: entry.mtime, size: entry.size, renamedFrom: file };
      delete this.state.notes[file];
      if (known.noteId) this.pathOf.set(known.noteId, twin[0]);
    }
  }

  // Front matter aliases: [[Alias]] resolves to its note. Fresh aliases win over remembered ones.
  collectAliases() {
    this.aliases = new Map();
    for (const [file, value] of Object.entries(this.state.notes)) {
      for (const alias of value.aliases || []) {
        if (!this.aliases.has(lower(alias))) this.aliases.set(lower(alias), file);
      }
    }
    for (const [file, info] of this.parsed) {
      for (const alias of aliasesOf(info.data)) this.aliases.set(lower(alias), file);
    }
  }

  resolveNote(fromDir) {
    return (target) => {
      const found = this.index.resolve(target, fromDir, true) || this.aliases.get(lower(target));
      return found ? this.state.notes[found]?.noteId || null : null;
    };
  }

  resolveFile(fromDir) {
    return (target, relative) => {
      const found = this.findAttachment(target, fromDir, relative);
      const file = found ? this.fileFor.get(found) : null;
      return file ? { id: file.id, name: file.name } : null;
    };
  }

  refsOf(body, fromDir) {
    const found = attachmentTargets(body).map((ref) => this.findAttachment(ref.target, fromDir, ref.relative));
    return [...new Set(found.filter((file) => file && !isNote(file)))];
  }

  async storeFiles(refs) {
    for (const ref of refs) {
      const file = this.fileFor.get(ref);
      if (file?.data && this.files) await this.files.put(file.data, this.profileId);
      if (!file) continue;
      const entry = this.entries.get(ref);
      this.state.files[ref] = { ...(this.state.files[ref] || {}), id: file.id, mtime: entry?.mtime || 0, size: entry?.size || 0, hash: file.id };
    }
  }

  fields(file, info) {
    return {
      title: stem(file).slice(0, MAX_TITLE_LENGTH),
      body: info.body.slice(0, MAX_BODY),
      tags: tagsOf(info.data),
      folder: cleanFolder(dirOf(file)),
    };
  }

  remember(file, info, noteId) {
    const entry = this.entries.get(file);
    this.state.notes[file] = {
      noteId,
      hash: info.hash,
      mtime: entry?.mtime || 0,
      size: entry?.size || 0,
      front: info.front,
      lead: info.lead,
      trail: info.trail,
      refs: this.refsOf(info.body, dirOf(file)),
      aliases: aliasesOf(info.data).map(String),
    };
  }

  // A Noyau file not yet in the vault: written next to the note (attachment folder setting).
  attachmentTarget(id, name, noteFile, byId) {
    let target = byId.get(id);
    if (target) return target;
    const folder = attachmentDir(this.vault.attachmentFolder, dirOf(noteFile));
    target = uniquePath([folder, safeSegment(name, "fichier")].filter(Boolean).join("/"), this.taken);
    this.ops.push({ type: "write", path: target, fileId: id, name });
    this.state.files[target] = { id, hash: id, mtime: 0, size: 0, pending: true };
    this.index.add(target);
    byId.set(id, target);
    return target;
  }

  // Noyau note as vault Markdown; the previous front matter and blank lines are kept.
  renderNote(note, file, previous) {
    const knownFiles = Object.entries(this.state.files).filter(([, value]) => value.id);
    const byId = new Map(knownFiles.map(([target, value]) => [value.id, target]));
    const body = noyauToVault(note.body || "", {
      noteTarget: (id) => {
        const target = this.pathOf.get(id);
        return target ? this.index.shortName(target) : null;
      },
      fileTarget: (id, name) => this.index.shortName(this.attachmentTarget(id, name, file, byId)),
    });
    const front = mergeFront(previous?.front ?? null, note.tags || []);
    const lead = previous?.lead ?? "\n";
    const trail = previous?.trail ?? "\n";
    return { text: joinNote({ front, lead, body, trail }), front, lead, trail };
  }

  // Path the note must have in the vault: a new unique one when its title or folder changed.
  moveTarget(note, file) {
    const wanted = notePath(note);
    const isInPlace = file && lower(dirOf(file)) === lower(dirOf(wanted)) && stem(file) === stem(wanted);
    if (isInPlace) return file;
    if (file) this.taken.delete(lower(file));
    const target = uniquePath(wanted, this.taken);
    if (file && this.entries.has(file)) this.ops.push({ type: "rename", from: file, to: target });
    if (file) {
      this.index.remove(file);
      delete this.state.notes[file];
    }
    this.index.add(target);
    this.pathOf.set(note.id, target);
    return target;
  }

  // Writing a Noyau note into the vault (creation, update, rename).
  async pushNote(note, file, previous) {
    const target = this.moveTarget(note, file);
    const rendered = this.renderNote(note, target, previous);
    const data = Buffer.from(rendered.text, "utf8");
    this.ops.push({ type: "write", path: target, text: rendered.text });
    this.state.notes[target] = {
      noteId: note.id,
      hash: digest(data),
      prev: previous?.hash || null,
      mtime: 0,
      size: data.length,
      pending: true,
      front: rendered.front,
      lead: rendered.lead,
      trail: rendered.trail,
      refs: [],
      aliases: previous?.aliases || [],
    };
    const key = note.source?.link === this.link.id ? note.source.key : this.vaultKey(target);
    await this.notes.update(this.profileId, note.id, {}, { source: this.source(key) });
    this.result.pushed += 1;
    return target;
  }

  // Both sides changed: the Noyau version is written next to the vault note, nothing is overwritten.
  conflictCopy(note, file) {
    const folder = dirOf(file) ? `${dirOf(file)}/` : "";
    const target = uniquePath(`${folder}${stem(file)} (conflit Noyau ${dayOf(this.now)}).md`, this.taken);
    const rendered = this.renderNote(note, target, this.state.notes[file]);
    this.ops.push({ type: "write", path: target, text: rendered.text });
    this.result.conflicts.push({ id: note.id, title: note.title, path: target });
  }

  forgetVaultNote(file) {
    this.ops.push({ type: "trash", path: file });
    this.result.trashed += 1;
    this.taken.delete(lower(file));
    this.index.remove(file);
    delete this.state.notes[file];
  }

  // 3. Tracked notes.
  async syncTracked() {
    for (const [file, known] of Object.entries({ ...this.state.notes })) {
      if (!this.state.notes[file]) continue;
      const note = known.noteId ? this.notes.notes.get(known.noteId) : null;
      const isGone = !note || note.notebookId !== this.notebookId || note.trashedAt || !this.canWrite(note);
      if (!this.entries.has(file)) await this.syncMissingFile(file, known, note, isGone);
      else await this.syncPresentFile(file, known, note, isGone);
    }
  }

  // The vault file disappeared: rewritten when Noyau changed, otherwise the note goes to the trash.
  async syncMissingFile(file, known, note, isGone) {
    if (note && !isGone && this.isChangedInNoyau(note)) {
      await this.pushNote(note, null, known);
      return;
    }
    if (note && !isGone) {
      await this.notes.trash(this.profileId, note.id);
      this.result.trashed += 1;
    }
    delete this.state.notes[file];
  }

  async syncPresentFile(file, known, note, isGone) {
    const info = this.parsed.get(file);
    // Our last write never reached the vault: written again.
    const isNotApplied = known.pending && info && known.prev && info.hash === known.prev;
    if (isNotApplied) {
      if (note && !isGone) await this.pushNote(note, file, { ...known, hash: known.prev });
      return;
    }
    if (info && info.hash === known.hash) {
      const entry = this.entries.get(file);
      this.state.notes[file] = { ...known, mtime: entry.mtime, size: entry.size, pending: undefined, prev: undefined, refs: this.refsOf(info.body, dirOf(file)) };
    }
    const hasDirtyRef = info && (known.refs || []).some((ref) => this.dirtyFiles.has(ref)) && !this.isChangedInNoyau(note || {});
    const isFromVault = (info && this.isVaultChanged(file)) || hasDirtyRef;
    if (isGone) await this.syncGoneNote(file, info, note, isFromVault);
    else await this.syncLiveNote(file, known, info, note, isFromVault);
  }

  // The note left the notebook (trash, move, lost right): restored on a vault edit, otherwise trashed in the vault.
  async syncGoneNote(file, info, note, isFromVault) {
    const isRestorable = note && note.trashedAt && note.notebookId === this.notebookId && this.canWrite(note);
    if (isFromVault && isRestorable) {
      await this.notes.restore(this.profileId, note.id);
      this.pulled.push({ file, info, noteId: note.id });
      return;
    }
    if (!isFromVault) {
      this.forgetVaultNote(file);
      return;
    }
    delete this.state.notes[file];
  }

  async syncLiveNote(file, known, info, note, isFromVault) {
    const isNoyauChanged = this.isChangedInNoyau(note);
    if (known.renamedFrom && info) {
      // Renamed or moved in Obsidian: title and folder follow; a Noyau edit is then rewritten.
      if (!isNoyauChanged) {
        this.pulled.push({ file, info, noteId: note.id });
        return;
      }
      if (!this.isVaultChanged(file)) {
        await this.notes.update(this.profileId, note.id, { title: stem(file).slice(0, MAX_TITLE_LENGTH), folder: cleanFolder(dirOf(file)) });
        await this.pushNote(this.notes.notes.get(note.id), file, known);
        return;
      }
    }
    if (isFromVault && isNoyauChanged && this.isVaultChanged(file)) {
      this.conflictCopy(note, file);
      this.remember(file, info, note.id);
      const source = this.sourceFor(file);
      await this.notes.update(this.profileId, note.id, {}, { source: { ...source, key: note.source?.key || source.key } });
      return;
    }
    if (isFromVault) {
      this.pulled.push({ file, info, noteId: note.id });
      return;
    }
    if (isNoyauChanged) {
      await this.pushNote(note, file, known);
      return;
    }
    if (!this.state.notes[file]?.pending) this.result.unchanged += 1;
  }

  // 4. New vault files: matched to a notebook note at the same path, otherwise new notes.
  async matchNewFiles() {
    const trackedIds = new Set(Object.values(this.state.notes).map((value) => value.noteId).filter(Boolean));
    const untracked = this.live.filter((note) => !trackedIds.has(note.id));
    this.loose = new Map(untracked.map((note) => [lower(notePath(note)), note]));
    for (const [file, info] of this.parsed) {
      if (this.state.notes[file]) continue;
      const match = this.loose.get(lower(file));
      if (match) await this.adoptNote(file, info, match);
      else await this.createNote(file, info);
    }
  }

  // A notebook note already at this path: linked; a conflict copy when the bodies differ.
  async adoptNote(file, info, match) {
    this.loose.delete(lower(file));
    this.pathOf.set(match.id, file);
    this.remember(file, info, match.id);
    await this.notes.update(this.profileId, match.id, {}, { source: this.sourceFor(file) });
    if (info.body.trim() === String(match.body || "").trim()) this.result.unchanged += 1;
    else this.conflictCopy(match, file);
  }

  // Created empty: the body is imported in step 5, once every new note has an id.
  async createNote(file, info) {
    try {
      const values = this.fields(file, info);
      const createdAt = Date.parse(String(info.data.created || info.data.date || "")) || undefined;
      const created = await this.notes.create(this.profileId, { notebookId: this.notebookId, ...values, body: "" }, { source: this.source(this.vaultKey(file)), createdAt });
      this.remember(file, info, created.id);
      this.pathOf.set(created.id, file);
      this.pulled.push({ file, info, noteId: created.id, created: true });
    } catch (error) {
      reportOrThrow(error, this.result.errors, { title: stem(file), path: file });
    }
  }

  // 5. Content of the notes to import, once all ids are known ([[…]] links between new notes).
  async importPulled() {
    for (const entry of this.pulled) {
      try {
        await this.importNote(entry);
      } catch (error) {
        reportOrThrow(error, this.result.errors, { title: stem(entry.file), path: entry.file });
      }
    }
  }

  async importNote({ file, info, noteId, created }) {
    const fromDir = dirOf(file);
    const values = this.fields(file, info);
    await this.storeFiles(this.refsOf(info.body, fromDir));
    const links = { resolveNote: this.resolveNote(fromDir), resolveFile: this.resolveFile(fromDir) };
    const body = vaultToNoyau(values.body, links).slice(0, MAX_BODY);
    const current = this.notes.notes.get(noteId);
    const patch = { title: values.title || current.title, body, tags: values.tags, folder: values.folder };
    await this.notes.update(this.profileId, noteId, patch, { source: this.source(current.source?.key || this.vaultKey(file)) });
    this.remember(file, info, noteId);
    if (created) this.result.created += 1;
    else this.result.updated += 1;
  }

  // 6. Notebook notes never written to the vault.
  async pushUnwritten() {
    for (const note of this.loose.values()) {
      if (this.notes.notes.get(note.id)?.source?.link === this.link.id && this.pathOf.has(note.id)) continue;
      try {
        await this.pushNote(this.notes.notes.get(note.id), null, null);
      } catch (error) {
        reportOrThrow(error, this.result.errors, { title: note.title });
      }
    }
  }

  // Attachments gone from the vault: forgotten (Noyau notes keep their copy); the others take the latest date and size.
  settleFiles() {
    for (const file of Object.keys(this.state.files)) {
      if (!this.entries.has(file) && !this.state.files[file].pending) delete this.state.files[file];
    }
    for (const [file, value] of Object.entries(this.state.files)) {
      const entry = this.entries.get(file);
      if (!entry || value.pending || !value.id || this.dirtyFiles.has(file)) continue;
      this.state.files[file] = { ...value, mtime: entry.mtime, size: entry.size };
    }
  }
}

/**
 * vault = { entries: [{ path, mtime, size }], read(path) -> Buffer | null (null: content to send), attachmentFolder }.
 * Returns { need } (missing contents, nothing was modified) or { ops, state, result }: the Noyau notes are already
 * up to date, the vault operations remain to be applied then confirmed (commitState).
 */
export async function planVaultSync({ notes, files, profileId, link, vault, now = Date.now() }) {
  return new VaultSyncPlan({ notes, files, profileId, link, vault, now }).run();
}

// Confirms the applied writes: the date and size read after writing avoid a re-read.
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
