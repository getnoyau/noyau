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

test("Ctrl+C without a selection on an agent is intercepted so it does not close", () => {
  assert.equal(shouldCopyTerminal({
    event: { key: "c", ctrlKey: true },
    targetInField: false,
    browserSelectionCollapsed: true,
    terminalSelection: "",
    assistant: "codex",
  }), true);
});

test("browser copy and input fields are not hijacked", () => {
  assert.equal(shouldCopyTerminal({
    event: { key: "c", metaKey: true },
    targetInField: true,
    browserSelectionCollapsed: true,
    terminalSelection: "texte choisi",
  }), false);
  assert.equal(shouldCopyTerminal({
    event: { key: "c", ctrlKey: true },
    targetInField: false,
    browserSelectionCollapsed: false,
    terminalSelection: "texte choisi",
  }), false);
});

test("Ctrl+C copies the conversation selection even when an agent is open", () => {
  assert.equal(shouldCopyTerminal({ event: { key: "c", ctrlKey: true }, targetInField: false, browserSelectionCollapsed: false, terminalSelection: "", assistant: "codex" }), false);
});
