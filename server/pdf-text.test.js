// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileId, fileMarkdown, NoteFiles } from "./note-files.js";
import { NotesService } from "./notes.js";
import { extractPdfText, isPdf } from "./pdf-text.js";

// PDF minimal à une page (police standard, WinAnsi : les accents passent).
function makePdf(lines) {
  const content = lines.map((line, index) => `BT /F1 12 Tf 50 ${750 - index * 20} Td (${line.replace(/[()\\]/g, "\\$&")}) Tj ET`).join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets = [];
  objects.forEach((object, index) => { offsets.push(Buffer.byteLength(out, "latin1")); out += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

const devis = makePdf(["Devis Orbit numéro 4521", "Montant total : 1 200 euros", "Échéance au 15 janvier"]);

test("extractPdfText reads text in a worker, and gives up quietly", async () => {
  assert.equal(isPdf(devis), true);
  assert.equal(isPdf(Buffer.from("bonjour")), false);
  const text = await extractPdfText(devis);
  assert.match(text, /Devis Orbit numéro 4521/);
  assert.match(text, /Montant total : 1 200 euros\nÉchéance au 15 janvier/);
  assert.equal(await extractPdfText(Buffer.from("pas un pdf")), "");
  assert.equal(await extractPdfText(Buffer.from("%PDF-1.4 cassé")), "");
  assert.equal(await extractPdfText(devis, { timeoutMs: 1 }), "");
});

async function setup(dir, extract) {
  const notes = new NotesService({ dir });
  await notes.load();
  const files = new NoteFiles({ dir, notes, ...(extract ? { extract } : {}) });
  await files.load();
  notes.attachmentTexts = (body) => files.attachmentTexts(body);
  return { notes, files };
}

test("note search finds words inside attached PDFs, with an excerpt from the file", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-pdf-text-"));
  try {
    const { notes, files } = await setup(dir);
    const id = await files.put(devis);
    await files.indexing;
    const note = await notes.create("alex", { title: "Projet Orbit", body: `Pièce reçue :\n\n${fileMarkdown(id, "devis orbit.pdf")}` });
    await notes.create("alex", { title: "Courses", body: "Lait, pain" });
    await notes.create("sam", { title: "Autre profil", body: `Copie : ${fileMarkdown(id, "devis.pdf")}` });

    const found = notes.list("alex", { q: "echeance" });
    assert.deepEqual(found.notes.map((item) => item.id), [note.id]);
    assert.equal(found.notes[0].matchFile, "devis orbit.pdf");
    assert.match(found.notes[0].snippet, /Échéance au 15 janvier/);

    // Terme dans le corps : extrait du corps, sans mention de fichier.
    const inBody = notes.list("alex", { q: "reçue" }).notes[0];
    assert.equal(inBody.matchFile, null);
    assert.match(inBody.snippet, /Pièce reçue/);
    // Tous les termes doivent se trouver quelque part ; l'exclusion vaut aussi pour le PDF.
    assert.equal(notes.list("alex", { q: "orbit 4521" }).total, 1);
    assert.equal(notes.list("alex", { q: "4521 introuvable" }).total, 0);
    assert.equal(notes.list("alex", { q: "orbit -montant" }).total, 0);
    // Le texte ne remonte qu'à travers les notes lisibles par le profil.
    assert.equal(notes.list("léa", { q: "4521" }).total, 0);

    // Cache sur disque : rechargé sans nouvelle extraction.
    assert.match(await fs.readFile(path.join(dir, "note-files", `${id}.txt`), "utf8"), /4521/);
    let calls = 0;
    const reloaded = await setup(dir, async () => { calls += 1; return ""; });
    await reloaded.files.backfill();
    assert.equal(calls, 0);
    assert.equal(reloaded.notes.list("alex", { q: "4521" }).total, 1);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("existing PDFs are indexed once, one at a time, and the text goes with the file", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-pdf-text-"));
  try {
    let now = Date.now();
    const notes = new NotesService({ dir });
    await notes.load();
    let running = 0;
    let peak = 0;
    const seen = [];
    const extract = async (data) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      seen.push(data.toString("latin1").slice(9));
      return `texte ${data.toString("latin1").slice(9)}`;
    };
    // Fichiers déposés avant l'indexation : écrits directement, sans passer par put().
    const files = new NoteFiles({ dir, notes, now: () => now, extract });
    await files.load();
    const first = Buffer.from("%PDF-1.4 alpha");
    const second = Buffer.from("%PDF-1.4 beta");
    const ids = [];
    for (const data of [first, second, Buffer.from("PNG pas un pdf")]) {
      const id = fileId(data);
      await fs.writeFile(path.join(dir, "note-files", id), data);
      ids.push(id);
    }
    await notes.create("alex", { title: "Archives", body: ids.map((id, index) => fileMarkdown(id, `f${index}.pdf`)).join("\n") });
    notes.attachmentTexts = (body) => files.attachmentTexts(body);
    await files.backfill();
    await files.backfill();
    assert.deepEqual(seen.sort(), ["alpha", "beta"]);
    assert.equal(peak, 1);
    assert.equal(notes.list("alex", { q: "beta" }).notes[0].matchFile, "f1.pdf");

    // Plus aucune note ne cite les fichiers : le ménage retire le PDF et son texte.
    for (const stored of Object.values(notes.notes.all())) stored.body = "vide";
    now += 2 * 60 * 60 * 1000;
    await files.sweep();
    assert.equal(files.texts.has(ids[0]), false);
    await assert.rejects(fs.stat(path.join(dir, "note-files", `${ids[0]}.txt`)));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
