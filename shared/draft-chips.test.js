// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { draftChips, prReference, removeChip } from "./draft-chips.js";

test("puces relevées dans le brouillon", () => {
  const draft = "> **Agent** :\n> Build corrigé.\n\nDemande à @Codex (agent Noyau : abc-1) de voir *AB12 « Corriger le build » puis $deploy et /review.";
  const chips = draftChips(draft, { skillTokens: ["$deploy", "/review"] });
  assert.deepEqual(chips.map((chip) => [chip.kind, chip.label]), [["quote", "Agent"], ["agent", "@Codex"], ["todo", "*AB12"], ["skill", "$deploy"], ["skill", "$review"]]);
  assert.equal(chips[2].title, "Corriger le build");
});

test("retirer une puce", () => {
  const draft = "> cité\n\nVoir @Codex (agent Noyau : abc-1) vite";
  const [quote, agent] = draftChips(draft);
  assert.equal(removeChip(draft, agent), "> cité\n\nVoir vite");
  assert.equal(removeChip(draft, quote), "Voir @Codex (agent Noyau : abc-1) vite");
});

test("un jeton de compétence au milieu d'un mot n'est pas relevé", () => {
  assert.equal(draftChips("prix$deploy", { skillTokens: ["$deploy"] }).length, 0);
});

test("fichiers et modèles cités", () => {
  const text = "Relis @src/main.jsx et @README.md avec @claude-opus-5-5 (modèle Claude), pas a@b.example ni @Robert, mais @server/";
  const chips = draftChips(text);
  assert.deepEqual(chips.map((chip) => [chip.kind, chip.label]), [["file", "main.jsx"], ["file", "README.md"], ["model", "@claude-opus-5-5"], ["file", "server/"]]);
  assert.equal(chips[0].title, "src/main.jsx");
  assert.equal(draftChips("@Robert (agent Noyau : noyau-agent-abc.d)")[0].kind, "agent");
});

test("PR citée : la puce #42 garde le titre en infobulle", () => {
  const reference = prReference({ number: 42, title: "Corriger (vite) le build\nCI" });
  assert.equal(reference, "#42 (PR : Corriger vite le build CI)");
  const chips = draftChips(`Relis ${reference} stp`);
  assert.deepEqual(chips.map((chip) => [chip.kind, chip.label, chip.title]), [["pr", "#42", "Corriger vite le build CI"]]);
  assert.equal(removeChip(`Relis ${reference} stp`, chips[0]), "Relis stp");
});
