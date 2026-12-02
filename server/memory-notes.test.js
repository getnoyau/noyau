// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { activeNotes, joinNotes, removeActiveNote } from "./memory-notes.js";

test("legacy notes are losslessly split and get stable, honestly undated IDs", () => {
  const text = "Premier paragraphe\nligne suite\n\n\nSecond\n\nTroisième";
  const records = activeNotes({ notes: text });
  assert.equal(records.length, 3);
  assert.equal(joinNotes(records), text);
  assert.deepEqual(activeNotes({ notes: text }).map((x) => x.id), records.map((x) => x.id));
  assert.ok(records.every((x) => x.inferred && x.createdAt === null));
  assert.equal(joinNotes(removeActiveNote(records, 1).records), "Premier paragraphe\nligne suite\n\n\nTroisième");
  assert.equal(joinNotes(removeActiveNote(records, 2).records), "Premier paragraphe\nligne suite\n\n\nSecond");
});
