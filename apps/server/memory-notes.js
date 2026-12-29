// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";

export const noteId = () => `note-${crypto.randomBytes(8).toString("hex")}`;
export const joinNotes = (items) => items.map((item) => `${item.text}${item.after || ""}`).join("");

// Old memory is a single string. Infer paragraph boundaries without changing a byte;
// dates are unknown, and inferred boundaries must not be presented as historical facts.
export function activeNotes(state) {
  if (Array.isArray(state.noteRecords) && joinNotes(state.noteRecords) === state.notes) return state.noteRecords.map((item) => ({ ...item }));
  const text = String(state.notes || "");
  if (!text) return [];
  const pieces = text.split(/(\n{2,})/); const records = [];
  for (let i = 0; i < pieces.length; i += 2) {
    const part = pieces[i] || ""; const after = pieces[i + 1] || "";
    if (!part && !after) continue;
    const hash = crypto.createHash("sha256").update(`${i}\0${part}\0${after}`).digest("hex").slice(0, 16);
    records.push({ id: `legacy-${hash}`, text: part, after, createdAt: null, author: null, inferred: true });
  }
  return records;
}

export function removeActiveNote(records, index) {
  const next = records.map((record) => ({ ...record }));
  const [removed] = next.splice(index, 1);
  if (index === next.length && next.length) next[next.length - 1].after = "";
  return { records: next, removed };
}

/** Moves notes to the archive, where the search still finds them. position: where an undo puts them back. */
export function archiveNotes(state, ids, reason, at = new Date().toISOString()) {
  const records = activeNotes(state);
  const moved = new Set(ids);
  const noteRecords = records.filter((record) => !moved.has(record.id));
  if (noteRecords.length && moved.has(records.at(-1).id)) noteRecords[noteRecords.length - 1].after = "";
  const archived = records.flatMap((record, position) => (moved.has(record.id) ? [{ ...record, archivedAt: at, reason, position }] : []));
  return { notes: joinNotes(noteRecords), noteRecords, archivedNotes: [...(state.archivedNotes || []), ...archived] };
}

/** Puts archived notes back where they were. A person asked for it: they stay from now on. */
export function unarchiveNotes(state, ids) {
  const back = new Set(ids);
  const records = activeNotes(state);
  const restored = (state.archivedNotes || []).filter((record) => back.has(record.id)).sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity));
  for (const { archivedAt: _archivedAt, reason: _reason, position, ...record } of restored) records.splice(position ?? records.length, 0, { ...record, isKept: true });
  const noteRecords = records.map((record, index) => ({ ...record, after: index < records.length - 1 ? record.after || "\n\n" : "" }));
  return { notes: joinNotes(noteRecords), noteRecords, archivedNotes: (state.archivedNotes || []).filter((record) => !back.has(record.id)) };
}

/** Notes read again from an edited text: an unchanged one keeps its author, date and pin; the others take `added`. */
export function sameNotes(pieces, known, added = {}) {
  const left = [...known].sort((a, b) => b.text.length - a.text.length);
  const records = [];
  for (let start = 0; start < pieces.length;) {
    let text = "";
    let match = null;
    // A note of several paragraphs was read as several pieces.
    for (let end = start; end < pieces.length; end += 1) {
      text += pieces[end].text;
      const index = left.findIndex((record) => record.text === text);
      if (index >= 0) match = { index, end };
      text += pieces[end].after || "";
    }
    if (match) records.push({ ...left.splice(match.index, 1)[0], after: pieces[match.end].after });
    else records.push({ ...pieces[start], ...added });
    start = (match?.end ?? start) + 1;
  }
  return records;
}
