// SPDX-License-Identifier: AGPL-3.0-only
// Import de notes (Markdown, Obsidian, Notion, Evernote, OneNote) et export Markdown en zip.
// Ré-importer la même source met la note à jour au lieu de la dupliquer ; une note modifiée dans Noyau
// depuis le dernier import n'est jamais écrasée (comptée en conflit).
import { MAX_IMPORT_FILES, enexItems, exportFiles, hash, markdownItems, readZip, writeZip } from "./note-formats.js";
import { MAX_NOTE_FILE_BYTES, fileRefs, isAttachment } from "./note-files.js";

export const FORMATS = ["markdown", "obsidian", "notion", "enex"];
const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

const decode = (data) => Buffer.from(data).toString("utf8").replace(/^﻿/, "");

// Fichiers reçus (zip dépliés) -> éléments normalisés.
export function itemsFromFiles(format, files) {
  if (!FORMATS.includes(format)) throw fail("Format d'import inconnu.");
  const flat = [];
  for (const file of files) {
    if (/\.zip$/i.test(file.path)) flat.push(...readZip(file.data).map((entry) => ({ path: `${file.path.replace(/\.zip$/i, "")}/${entry.path}`, data: entry.data })));
    else flat.push(file);
    if (flat.length > MAX_IMPORT_FILES * 4) throw fail("Trop de fichiers dans cet import.", 413);
  }
  // Les exports Notion contiennent souvent un zip dans le zip.
  const nested = flat.filter((file) => /\.zip$/i.test(file.path));
  for (const file of nested) flat.push(...readZip(file.data).map((entry) => ({ path: `${file.path.replace(/\.zip$/i, "")}/${entry.path}`, data: entry.data })));
  if (format === "enex") return flat.filter((file) => /\.enex$/i.test(file.path)).flatMap((file) => enexItems(decode(file.data), file.path));
  const attachments = flat.filter((file) => isAttachment(file.path) && file.data?.length && file.data.length <= MAX_NOTE_FILE_BYTES);
  const items = markdownItems(flat.filter((file) => /\.(md|markdown|txt)$/i.test(file.path)).map((file) => ({ path: file.path, text: decode(file.data) })), format, attachments);
  if (items.length > MAX_IMPORT_FILES) throw fail(`Import limité à ${MAX_IMPORT_FILES} notes à la fois.`, 413);
  return items;
}

// files : stockage des pièces jointes (NoteFiles) ; enregistrées juste avant la note qui les cite.
export async function importItems(notes, profileId, items, { notebookId, kind, label = null, dryRun = false, files = null } = {}) {
  const store = async (item) => { if (files && !dryRun) for (const file of item.files || []) await files.put(file.data, profileId); };
  const result = { created: 0, updated: 0, unchanged: 0, conflicts: [], errors: [] };
  if (!items.length) return result;
  const notebook = notebookId ? notes.requireNotebook(notebookId, profileId, "write") : await notes.ensurePersonal(profileId);
  for (const item of items) {
    const digest = hash(`${item.title}\n${item.body}\n${(item.tags || []).join(",")}\n${item.folder || ""}`);
    const source = { kind, key: item.key, hash: digest, ...(label ? { label } : {}), ...(item.remote ? { remote: item.remote } : {}) };
    try {
      const existing = notes.findBySource(profileId, kind, item.key);
      if (existing && !existing.trashedAt) {
        if (existing.source.hash === digest) { result.unchanged += 1; continue; }
        if (existing.updatedAt > existing.source.syncedAt) { result.conflicts.push({ id: existing.id, title: existing.title }); continue; }
        await store(item);
        if (!dryRun) await notes.update(profileId, existing.id, { title: item.title, body: item.body, tags: item.tags, folder: item.folder }, { source });
        result.updated += 1;
        continue;
      }
      if (existing?.trashedAt) { result.unchanged += 1; continue; }
      await store(item);
      if (!dryRun) await notes.create(profileId, { notebookId: notebook.id, title: item.title, body: item.body, tags: item.tags, folder: item.folder }, { source, createdAt: item.createdAt || undefined });
      result.created += 1;
    } catch (error) {
      if (!error.statusCode) throw error;
      result.errors.push({ title: item.title, error: error.message });
      if (error.statusCode === 400 && /Trop de notes/.test(error.message)) break;
    }
  }
  return result;
}

export async function exportZip(notes, profileId, notebookId = null, files = null) {
  if (notebookId) notes.requireNotebook(notebookId, profileId, "read");
  const list = notes.exportable(profileId, notebookId);
  const name = (id) => notes.notebooks.get(id)?.name || "Notes";
  const attachments = new Map();
  if (files) for (const note of list) for (const ref of fileRefs(note.body)) if (!attachments.has(ref.id)) { const data = await files.raw(ref.id); if (data) attachments.set(ref.id, data); }
  return { count: list.length, files: attachments.size, zip: writeZip(exportFiles(list, name, attachments)) };
}
