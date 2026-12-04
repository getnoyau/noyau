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
