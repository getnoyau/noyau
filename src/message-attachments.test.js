// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { attachmentName, splitAttachments, uploadPreview } from "./message-attachments.js";

const P = "/home/u/noyau/.data/uploads/noyau-agent-m1a2b3c4-d5e6-mwzgj4qe-b18f57-token.txt";

test("la ligne Fichier joint devient une pièce jointe", () => {
  assert.deepEqual(splitAttachments(`Regarde\n\nFichier joint : ${P}`), { text: "Regarde", files: [P] });
});

test("un chemin d'upload brut en tête de message est retiré du texte", () => {
  assert.deepEqual(splitAttachments(`${P}  tiens voici le jeton`), { text: "tiens voici le jeton", files: [P] });
});

test("la ligne de pièce jointe est reconnue dans chaque langue", () => {
  for (const label of ["Fichier joint :", "Attached file:", "Archivo adjunto:", "Angehängte Datei:"]) assert.deepEqual(splitAttachments(`Ok\n\n${label} ${P}`), { text: "Ok", files: [P] });
});

test("un message sans pièce jointe reste intact", () => {
  assert.deepEqual(splitAttachments("Voir /etc/hosts  et  la suite"), { text: "Voir /etc/hosts  et  la suite", files: [] });
});

test("le nom lisible retire le préfixe du serveur", () => {
  assert.equal(attachmentName(P), "token.txt");
  assert.equal(attachmentName("/x/.data/uploads/noyau-agent-m1a2b3c4-d5e6-mwyyzcr7-72f15a.png"), "fichier.png");
  assert.equal(attachmentName("/x/rapport.pdf"), "rapport.pdf");
});

test("own uploads open in the preview, other profiles' do not", () => {
  const file = "/home/u/projects/alice/.data/uploads/profiles/alice/noyau-agent-m1a2b3c4-d5e6-mx2anitu-e2e364.png";
  assert.deepEqual(uploadPreview(file, "alice"), { name: "fichier.png", extension: ".png", src: "/api/uploads/files/noyau-agent-m1a2b3c4-d5e6-mx2anitu-e2e364.png" });
  assert.equal(uploadPreview(file, "bob"), null);
  assert.equal(uploadPreview(file, ""), null);
  assert.ok(uploadPreview(file), "a file still in the composer needs no owner check");
  assert.equal(uploadPreview("/tmp/x.png", "alice"), null);
});
