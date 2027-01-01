// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { shouldCopyTerminal } from "../apps/web/src/terminal-shortcuts.js";

test("Ctrl+C copies the terminal selection instead of sending SIGINT", () => {
  assert.equal(shouldCopyTerminal({
    event: { key: "c", ctrlKey: true },
    targetInField: false,
    browserSelectionCollapsed: true,
    terminalSelection: "texte choisi",
  }), true);
});

test("Ctrl+C without a selection on a shell still interrupts the command", () => {
  assert.equal(shouldCopyTerminal({
    event: { key: "c", ctrlKey: true },
    targetInField: false,
    browserSelectionCollapsed: true,
    terminalSelection: "",
    assistant: "shell",
  }), false);
});
