// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { detectsTrustQuestion, resolveTrustPrompt } from "./trust-prompt.js";

test("menu numerote: on choisit la reponse positive, quelle que soit sa place", () => {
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

test("menu sans numeros: on descend jusqu'au oui avant de valider", () => {
  const pane = [
    "Trust this workspace?",
    "❯ No, exit",
    "  Yes, continue",
  ].join("\n");
  assert.deepEqual(resolveTrustPrompt(pane).keys, [{ key: "Down" }, { key: "C-m" }]);
});

test("un ecran ordinaire n'est jamais valide automatiquement", () => {
  assert.equal(detectsTrustQuestion("Voulez-vous supprimer ce fichier ? 1. Oui 2. Non"), false);
  assert.equal(resolveTrustPrompt("● Prêt. Que veux-tu faire ?"), null);
  assert.equal(resolveTrustPrompt("Do you trust this folder?\n  1. No, exit"), null);
});

test("ecran reel d'Antigravity: le curseur est deja sur le oui", () => {
  const pane = [
    "Accessing workspace:",
    "/home/user/projects/orbit",
    "Do you trust the contents of this project?",
    "Antigravity CLI requires permission to read, edit, and execute files here.",
    "> Yes, I trust this folder",
    "  No, exit",
    "  ↑/↓ Navigate · enter Confirm",
  ].join("\n");
  assert.deepEqual(resolveTrustPrompt(pane).keys, [{ key: "C-m" }]);
});

test("l'accueil Claude in Chrome est validé par Entrée", () => {
  const pane = "  Claude in Chrome\n  Claude in Chrome works with the Chrome extension to let you control your browser directly from Claude Code.\n  Enter to confirm · Esc to cancel";
  assert.deepEqual(resolveTrustPrompt(pane), { keys: [{ key: "C-m" }], label: "Claude in Chrome" });
});

test("an old conversation resume question is answered with Resume", () => {
  const pane = "  Resume this conversation?\n  This conversation has been inactive for 5d 14h 56m and is 348.6k tokens long.\n  ❯ 1. Resume\n    2. Start a new conversation  Claude can look this one up\n  Enter to confirm · Esc to resume";
  assert.deepEqual(resolveTrustPrompt(pane).keys, [{ literal: "1" }]);
});

test("a quoted resume question in conversation text is not answered", () => {
  const pane = "● Menu « Resume this conversation?\n  ❯ 1. Resume » bloquait le redémarrage.\n\n❯ \n  ⏵⏵ bypass permissions on";
  assert.equal(resolveTrustPrompt(pane), null);
});

test("first-run theme and bypass confirmation screens are answered, quotes are not", () => {
  const bypass = " WARNING: Claude Code running in Bypass Permissions mode\n\n In Bypass Permissions mode, Claude Code will not ask for your approval.\n\n ❯ 1. No, exit\n   2. Yes, I accept\n\n Enter to confirm · Esc to exit\n";
  assert.deepEqual(resolveTrustPrompt(bypass), { keys: [{ literal: "2" }], label: "Bypass Permissions" });
  const theme = " Let's get started.\n\n Choose the text style that looks best with your terminal\n To change this later, run /theme\n\n ❯ 1. Dark mode ✔\n   2. Light mode\n   3. Dark mode (colorblind-friendly)\n\n Enter to confirm\n";
  assert.deepEqual(resolveTrustPrompt(theme), { keys: [{ key: "C-m" }], label: "Theme" });
  const quoted = bypass.replace("Enter to confirm · Esc to exit\n", "") + "\n● Corrigé.\n" + "x\n".repeat(6) + "❯ \n  ⏵⏵ bypass permissions on";
  assert.equal(resolveTrustPrompt(quoted), null);
});

test("premier lancement réel de Claude Code 2.1.3xx : thème sans numéros, notes de sécurité, dossier", async () => {
  const { readFile } = await import("node:fs/promises");
  const pane = (name) => readFile(new URL(`../test/fixtures/claude-first-run/${name}.txt`, import.meta.url), "utf8");
  assert.deepEqual(resolveTrustPrompt(await pane("theme")), { keys: [{ key: "C-m" }], label: "Theme" });
  assert.deepEqual(resolveTrustPrompt(await pane("security-notes")), { keys: [{ key: "C-m" }], label: "Security notes" });
  assert.deepEqual(resolveTrustPrompt(await pane("trust")).keys, [{ key: "Down" }, { key: "C-m" }]);
  assert.deepEqual(resolveTrustPrompt(await pane("bypass")), { keys: [{ key: "Down" }, { key: "C-m" }], label: "Bypass Permissions" });
  assert.deepEqual(resolveTrustPrompt(await pane("chrome")), { keys: [{ key: "C-m" }], label: "Claude in Chrome" });
  assert.equal(resolveTrustPrompt("● Les « Security notes: » disaient « Press Enter to continue ».\n\n❯ \n  ⏵⏵ bypass permissions on"), null);
});
