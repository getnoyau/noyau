// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { describePrompt, optionTone, splitQuestion } from "./approval-card.js";

const options = (...labels) => labels.map((label, index) => ({ index: index + 1, label, checked: null, freeText: false }));

test("option tone", () => {
  assert.equal(optionTone("Yes"), "accept");
  assert.equal(optionTone("Yes, and don't ask again for this command"), "always");
  assert.equal(optionTone("No, and tell Codex what to do differently (esc)"), "reject");
  assert.equal(optionTone("Rouge"), "");
});

test("Claude permission: the command is split from the question", () => {
  const card = describePrompt({ question: "Bash command rm -rf build Supprime le dossier Do you want to proceed?", options: options("Yes", "Yes, and don't ask again", "No") });
  assert.equal(card.kind, "approval");
  assert.equal(card.title, "Do you want to proceed?");
  assert.equal(card.context, "Bash command rm -rf build Supprime le dossier");
  assert.deepEqual(card.options.map((option) => option.tone), ["accept", "always", "reject"]);
});

test("Codex permission: command after the question", () => {
  assert.deepEqual(splitQuestion("Would you like to run the following command? $ npm test"), { title: "Would you like to run the following command?", context: "$ npm test" });
});

test("an ordinary question stays a question", () => {
  const card = describePrompt({ question: "Quelle couleur ?", options: options("Rouge", "Bleu") });
  assert.equal(card.kind, "question");
  assert.equal(card.title, "Quelle couleur ?");
});
