// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { inboxItem } from "./inbox.js";
import { parsePanePrompt } from "./pane-prompt.js";

const menu = (command) => ["Bash command", `  ${command}`, "Do you want to proceed?", "❯ 1. Yes", "  2. No, and tell Claude what to do differently (esc)", "", "Esc to cancel"];
const waitingFor = (lines, calls = []) => inboxItem({ state: "waiting", panePrompt: parsePanePrompt(lines.join("\n")), calls }).text;
const running = (command) => ({ id: command, kind: "command", name: "Bash", status: "running", title: command, command, detail: "Tidy up" });

test("an open permission is said by its exact command, whatever older menu is still on the screen", () => {
  const command = "rm *_old.log > /dev/null # `x`";
  assert.equal(waitingFor([...menu(command), ...menu(command)], [running(command), running("npm test")]), command);
  // The transcript does not know it: the terminal's own text, as on the card.
  assert.equal(waitingFor([...menu("npm run wipe"), ...menu("npm run wipe")], [running("npm test")]), "Bash command npm run wipe");
});
