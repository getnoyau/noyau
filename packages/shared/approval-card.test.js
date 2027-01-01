// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { describePrompt } from "./approval-card.js";

const options = (...labels) => labels.map((label, index) => ({ index: index + 1, label, checked: null, freeText: false }));

test("Claude permission: the command is split from the question", () => {
  const card = describePrompt({ question: "Bash command rm -rf build Supprime le dossier Do you want to proceed?", options: options("Yes", "Yes, and don't ask again", "No") });
  assert.equal(card.kind, "approval");
  assert.equal(card.title, "Do you want to proceed?");
  assert.equal(card.context, "Bash command rm -rf build Supprime le dossier");
  assert.deepEqual(card.options.map((option) => option.tone), ["accept", "always", "reject"]);
});
