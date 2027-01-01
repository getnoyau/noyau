// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { readZip, writeZip } from "./note-formats.js";
import { importItems, itemsFromFiles } from "./note-import.js";
import { NotesService } from "./notes.js";

const file = (filePath, text) => ({ path: filePath, data: Buffer.from(text, "utf8") });

test("the size limit of an archive counts what is unpacked, not what it declares", () => {
  const big = Buffer.alloc(19 * 1024 * 1024);
  const zip = writeZip(Array.from({ length: 11 }, (_, index) => ({ path: `${index}.md`, data: big })));
  for (let at = zip.indexOf("PK\u0001\u0002"); at >= 0; at = zip.indexOf("PK\u0001\u0002", at + 4)) zip.writeUInt32LE(1, at + 24);
  assert.throws(() => readZip(zip), (error) => error.statusCode === 413);
});

async function service() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-note-import-"));
  let clock = Date.UTC(2026, 10, 26, 9);
  const notes = new NotesService({ dir, now: () => (clock += 1000) });
  await notes.load();
  return notes;
}

test("re-import updates instead of duplicating and never overwrites local edits", async () => {
  const notes = await service();
  const zip = writeZip([{ path: "Coffre/Plan.md", data: Buffer.from("---\ntags: [atlas]\n---\nV1") }, { path: "Coffre/Idées.md", data: Buffer.from("Idée") }]);
  const items = itemsFromFiles("obsidian", [file("coffre.zip", "")].map(() => ({ path: "coffre.zip", data: zip })));
  const first = await importItems(notes, "p-alex", items, { kind: "obsidian" });
  assert.deepEqual([first.created, first.updated, first.unchanged], [2, 0, 0]);
  const again = await importItems(notes, "p-alex", items, { kind: "obsidian" });
  assert.deepEqual([again.created, again.updated, again.unchanged], [0, 0, 2]);

  const v2 = items.map((item) => ({ ...item, body: `${item.body} (v2)` }));
  const plan = notes.list("p-alex").notes.find((note) => note.title === "Plan");
  assert.equal(plan.origin, "obsidian");
  await notes.update("p-alex", plan.id, { body: "Modifiée dans Noyau" });
  const third = await importItems(notes, "p-alex", v2, { kind: "obsidian" });
  assert.equal(third.updated, 1);
  assert.deepEqual(third.conflicts.map((entry) => entry.title), ["Plan"]);
  assert.equal(notes.get("p-alex", plan.id).body, "Modifiée dans Noyau");
  assert.equal(notes.list("p-alex").total, 2);

  assert.equal((await importItems(notes, "p-sam", items, { kind: "obsidian" })).created, 2, "chaque profil a ses propres notes importées");
  await assert.rejects(importItems(notes, "p-sam", items, { kind: "obsidian", notebookId: plan.notebookId }), (error) => error.statusCode === 404);
});
