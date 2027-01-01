// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { detectsTrustQuestion, resolveTrustPrompt } from "./trust-prompt.js";

test("numbered menu: the positive answer is chosen wherever it is", () => {
  const claude = [
    "Do you trust the files in this folder?",
    "",
    "  1. No, exit",
    "❯ 2. Yes, proceed",
  ].join("\n");
  assert.deepEqual(resolveTrustPrompt(claude).keys, [{ literal: "2" }]);

  const codex = [
    "Do you trust this folder?",
    "  1) Yes, allow Codex to work here",
    "  2) No, quit",
  ].join("\n");
  assert.deepEqual(resolveTrustPrompt(codex).keys, [{ literal: "1" }]);
});

test("an ordinary screen is never auto-confirmed", () => {
  assert.equal(detectsTrustQuestion("Voulez-vous supprimer ce fichier ? 1. Oui 2. Non"), false);
  assert.equal(resolveTrustPrompt("● Prêt. Que veux-tu faire ?"), null);
  assert.equal(resolveTrustPrompt("Do you trust this folder?\n  1. No, exit"), null);
});
