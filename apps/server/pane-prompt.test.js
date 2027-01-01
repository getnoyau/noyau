// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { parsePanePrompt } from "./pane-prompt.js";

const FORM = `     {
       "id": "10",
     … +138 lines (ctrl+o to expand)
────────────────────────────────
←  ☐ Comptes  ☐ Votes  ✔ Submit  →
│ Déban POOPSIE : aucun compte Gmail banni n'a l'adresse d'origine,
│ ils ont tous un + ou des points. Qui je remets ?

❯ 1. 1 par boîte Gmail (Recommandé)
     Pour chacune des 36 boîtes, je débloque le plus ancien compte
     et je le passe sur l'adresse d'origine.
  2. 1 par boîte + les 55
     Pareil, et je débloque aussi les 55 comptes.
  3. Règle à la lettre
     Seulement les comptes sans alias.
  4. Type something.
────────────────────────────────
  5. Chat about this
Enter to select · Tab/Arrow keys to navigate · ctrl+g to edit in VS Code · Esc to cancel
`;

test("reads a real Claude question form", () => {
  const prompt = parsePanePrompt(FORM);
  assert.equal(prompt.options.length, 5);
  assert.match(prompt.question, /^Déban POOPSIE .* Qui je remets \?$/);
  assert.equal(prompt.options[0].label, "1 par boîte Gmail (Recommandé)");
  assert.match(prompt.options[0].description, /36 boîtes.*adresse d'origine\.$/);
  assert.equal(prompt.options[3].freeText, true);
  assert.deepEqual(prompt.steps.map((step) => step.label), ["Comptes", "Votes", "Submit"]);
  assert.equal(prompt.multi, false);
});

test("reads a permission prompt and a Codex approval", () => {
  const claude = parsePanePrompt(`Bash command\n  rm x\nDo you want to proceed?\n❯ 1. Yes\n  2. Yes, and don't ask again\n  3. No\n\nEsc to cancel · Tab to amend\n`);
  assert.equal(claude.options.length, 3);
  assert.match(claude.question, /Do you want to proceed\?$/);
  const codex = parsePanePrompt(`Would you like to run the following command?\n\n› 1. Yes, proceed (y)\n  2. No, and tell Codex what to do differently (esc)\n\nPress enter to confirm or esc to cancel\n`);
  assert.equal(codex.options.length, 2);
});

test("a permission choice cut by a narrow terminal is read whole, a described choice is not touched", () => {
  const narrow = parsePanePrompt(`${"─".repeat(48)}\n Bash command\n\n   npm run migrate\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. Yes, and don't\n      ask again for npm run commands\n   3. No, and tell Claude what to do differently (\n      esc)\n\n Esc to cancel\n`);
  assert.deepEqual(narrow.options.map((option) => [option.label, option.description]), [["Yes", ""], ["Yes, and don't ask again for npm run commands", ""], ["No, and tell Claude what to do differently (esc)", ""]]);
  const wide = parsePanePrompt(`${"─".repeat(90)}\n Bash command\n\n   npm run migrate\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. Yes, and don't ask again for npm run commands\n   3. No, and tell Claude what to do differently (esc)\n\n Esc to cancel\n`);
  assert.equal(narrow.fingerprint, wide.fingerprint);
  // Cut by the terminal itself, the end starts at the left edge.
  const hard = parsePanePrompt(`${"─".repeat(50)}\nBash command\n  npm run migrate\nDo you want to proceed?\n❯ 1. Yes\n  2. No, and tell Claude what to do differently (\nesc)\n\nEsc to cancel`);
  assert.deepEqual(hard.options.map((option) => option.label), ["Yes", "No, and tell Claude what to do differently (esc)"]);
  const asked = parsePanePrompt("☐ Ship\n\nDo we ship today?\n\n❯ 1. Yes\n     The tests are green.\n  2. No\n     Wait for Monday.\n  3. Type something.\n\nEnter to select · Esc to cancel\n");
  assert.deepEqual(asked.options.map((option) => [option.label, option.description]), [["Yes", "The tests are green."], ["No", "Wait for Monday."], ["Type something.", ""]]);
});
