// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { terminalSubmitPayload, literalKeyCommands } from "./tmux-commands.js";

test("Codex and Antigravity multiline submissions are one bracketed paste, other inputs unchanged", () => {
  const text = "Première ligne\nSeconde ligne ;\nTroisième ligne";
  const wrapped = `\x1b[200~${text}\x1b[201~`;
  assert.equal(terminalSubmitPayload("codex", text), wrapped);
  assert.equal(terminalSubmitPayload("claude", text), text);
  assert.equal(terminalSubmitPayload("antigravity", text), wrapped);
  assert.equal(terminalSubmitPayload("codex", "une ligne"), "une ligne");
  assert.equal(literalKeyCommands("test", wrapped)[0].at(-1), wrapped);
  assert.throws(() => terminalSubmitPayload("codex", "a\n\x1b[201~b"), /terminal control sequence/);
});
