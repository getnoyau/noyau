// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { answerKeys, parsePanePrompt } from "./pane-prompt.js";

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

test("keeps the tab title of a single question out of the question", () => {
  const prompt = parsePanePrompt(" ☐ Couleur\nQuelle couleur ?\n❯ 1. Rouge\n     chaude\n  2. Bleu\nEnter to select · ↑/↓ to navigate · Esc to cancel\n");
  assert.equal(prompt.question, "Quelle couleur ?");
});

test("ignores numbered lists outside an open menu", () => {
  assert.equal(parsePanePrompt("Voici:\n1. un\n2. deux\n❯ \n? for shortcuts\n"), null);
  assert.equal(parsePanePrompt("1. un\n2. deux\n❯ \nesc to interrupt\n"), null);
  assert.equal(parsePanePrompt("Le texte dit Esc to cancel\n1. un\n2. deux\n"), null);
  assert.equal(parsePanePrompt("❯ 1. un\n  2. deux\ntexte\nencore\nplus\nencore\nEsc to cancel en prose\nfin\nfin\nfin\nfin\n"), null);
  assert.equal(parsePanePrompt(""), null);
});

test("reads checkboxes and keeps the same fingerprint when one is ticked", () => {
  const open = parsePanePrompt("Quoi ?\n❯ 1. [ ] A\n  2. [ ] B\nEnter to select · Esc to cancel\n");
  const ticked = parsePanePrompt("Quoi ?\n❯ 1. [✔] A\n  2. [ ] B\nEnter to select · Esc to cancel\n");
  assert.equal(open.multi, true);
  assert.equal(open.options[0].label, "A");
  assert.equal(ticked.options[0].checked, true);
  assert.equal(open.fingerprint, ticked.fingerprint);
});

test("moves from the selected row and types only into the free field", () => {
  const prompt = parsePanePrompt(FORM);
  assert.deepEqual(answerKeys(prompt, 1), [{ key: "Enter" }]);
  assert.deepEqual(answerKeys(prompt, 3), [{ key: "Down" }, { key: "Down" }, { key: "Enter" }]);
  assert.equal(answerKeys(prompt, 4, "  "), null);
  assert.deepEqual(answerKeys(prompt, 4, "ligne\nsuite").slice(-2), [{ literal: "ligne suite" }, { key: "Enter" }]);
  assert.equal(answerKeys(prompt, 9), null);
  const lower = parsePanePrompt("Q\n  1. A\n❯ 2. B\nEsc to cancel\n");
  assert.deepEqual(answerKeys(lower, 1), [{ key: "Up" }, { key: "Enter" }]);
});

test("keeps the same fingerprint when the terminal changes width", () => {
  const menu = (rule, command, option) => `Bash command\n${rule}\n${command}\n${rule}\nDo you want to proceed?\n❯ 1. Yes\n${option}\n  3. No\n\nEsc to cancel · Tab to amend\n`;
  const wide = parsePanePrompt(menu("╌".repeat(200), " │ curl -s https://example.com/some/long/path -o result.txt", "  2. Yes, and don't ask again for curl commands in /home/project"));
  const narrow = parsePanePrompt(menu("╌".repeat(40), " │ curl -s https://example.com/some/lo\n │ ng/path -o result.txt", "  2. Yes, and don't ask again for curl\n     commands in /home/project"));
  assert.equal(wide.fingerprint, narrow.fingerprint);
  assert.doesNotMatch(wide.question, /╌/);
  const other = parsePanePrompt(menu("╌".repeat(200), " │ rm -rf build", "  2. Yes, and don't ask again for curl commands in /home/project"));
  assert.notEqual(wide.fingerprint, other.fingerprint);
});

test("ignores Claude rate-limit choice menu so auto-switch is not blocked as a question", async () => {
  const { agentStatus, paneAgentState } = await import("./agent-status.js");
  const limitScreen = [
    " ⎿ You've hit your weekly limit · resets Nov 29, 9pm (Europe/Paris)",
    "What do you want to do?",
    "❯ 1. Stop and wait for limit to reset",
    "  2. Wait here, then continue automatically at Nov 29, 9pm",
    "  3. Switch to usage credits",
    "  4. Upgrade your plan",
    "Enter to confirm · Esc to cancel",
  ].join("\n");
  assert.equal(parsePanePrompt(limitScreen), null);
  assert.equal(paneAgentState(limitScreen), "limited");
  assert.equal(agentStatus({ assistant: "claude" }, {}, false, Date.now(), limitScreen).state, "limited");
});

test("reads a Claude dialog whose options carry no numbers (autocompact announcement)", () => {
  const screen = [
    "╭─ Autocompact now defaults to 400k tokens ──────────────╮",
    "│                                                        │",
    "│ Auto will now compact near 400k tokens instead of 1M.  │",
    "│                                                        │",
    "│   Apply (all models)                                   │",
    "│   Apply (Opus 5.5 only)                                │",
    "│ ❯ Keep 200k                                            │",
    "│                                                        │",
    "│ ↑/↓ to choose · Esc to close · Closes in 18s           │",
    "╰────────────────────────────────────────────────────────╯",
  ].join("\n");
  const prompt = parsePanePrompt(screen);
  assert.deepEqual(prompt.options.map((option) => [option.label, option.selected]), [["Apply (all models)", false], ["Apply (Opus 5.5 only)", false], ["Keep 200k", true]]);
  assert.match(prompt.question, /compact near 400k/);
  assert.deepEqual(answerKeys(prompt, 1), [{ key: "Up" }, { key: "Up" }, { key: "Enter" }]);
  // Without box borders, and with "Enter to confirm" in the footer.
  const plain = parsePanePrompt(["Auto will now compact near 400k tokens.", "", "❯ Apply (all models)", "  Apply (Opus 5.5 only)", "  Keep 200k", "", "Enter to confirm · Esc to close"].join("\n"));
  assert.equal(plain.options.length, 3);
  assert.equal(plain.options[0].selected, true);
});

test("a typed prompt line with a footer is not a bare-option menu", () => {
  assert.equal(parsePanePrompt(["Some answer text", "", "❯ fix the build", "", "Esc to cancel"].join("\n")), null);
});
