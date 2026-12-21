// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyClaudeLiveModel, findClaudePickerRow, parseClaudeModelPicker } from "./claude-live-model.js";

function fixture({ blocked = false } = {}) {
  let screen = "prompt", row = 1, effort = "medium", commands = [];
  const levels = ["low", "medium", "high", "xhigh", "max"];
  const pane = () => screen === "picker" ? `Opus 5.5 with medium effort\nSelect model\n  ${row === 1 ? "❯" : " "} 1. Default (recommended)\n  ${row === 2 ? "❯" : " "} 2. Opus 5.5\n  ${row === 3 ? "❯" : " "} 3. Sonnet 5.5\n  ${effort} effort ←/→ to adjust\n  Enter to set as default · s to use this session only · Esc to cancel` : screen === "done" ? `❯ /model\nSet model to ${row === 3 ? "Sonnet 5.5" : "Opus 5.5"} for this session only` : "prompt";
  return { commands, tmux: { captureVisible: async () => pane(), sendKeys: async (_, keys) => {
    for (const key of keys) { commands.push(key.literal || key.key); if (key.key === "Enter") screen = "picker"; if (key.key === "Down") row++; if (key.key === "Up") row--; if (key.key === "Right" && !blocked) effort = levels[levels.indexOf(effort) + 1]; if (key.key === "Escape") screen = "prompt"; if (key.literal === "s") screen = "done"; }
  } } };
}

test("Claude picker uses its own effort, not stale terminal history", () => {
  const { tmux } = fixture();
  assert.equal(parseClaudeModelPicker("medium effort\nSelect model\n ❯ 1. Opus 5.5\n high effort\ns to use this session only").effort, "high");
  assert.equal(parseClaudeModelPicker("Select model\n ❯ 1. Opus 5.5"), null);
  assert.ok(tmux);
});

test("selects model and effort for this session only", async () => {
  const { tmux, commands } = fixture();
  await applyClaudeLiveModel({ tmux, id: "test", model: "sonnet", effort: "high", wait: async () => {} });
  assert.deepEqual(commands, ["/model", "Enter", "Down", "Down", "Right", "s"]);
});

test("cancels instead of applying unsupported effort", async () => {
  const { tmux, commands } = fixture({ blocked: true });
  await assert.rejects(applyClaudeLiveModel({ tmux, id: "test", model: "opus", effort: "high", wait: async () => {} }), /does not support effort selection/);
  assert.equal(commands.at(-1), "Escape");
  assert.ok(!commands.includes("s"));
});

test("full model ids select the row shown with its version", async () => {
  const { claudePickerLabel } = await import("./claude-live-model.js");
  assert.equal(claudePickerLabel("claude-fable-5-2"), "Fable 5.2");
  assert.equal(claudePickerLabel("opus"), "Opus");
  const { tmux, commands } = fixture();
  await applyClaudeLiveModel({ tmux, id: "test", model: "claude-sonnet-5-5", effort: null, wait: async () => {} });
  assert.deepEqual(commands, ["/model", "Enter", "Down", "Down", "s"]);
  const other = fixture();
  await assert.rejects(applyClaudeLiveModel({ tmux: other.tmux, id: "test", model: "claude-sonnet-5-6", effort: null, wait: async () => {} }), /not listed in the Claude picker/);
});

// Claude Code 2.1.354: alias column, then the versioned label, and a dialog when the conversation is cached.
const NEW_ROWS = [
  "Default (recommended)  Sonnet 5.6 · Efficient for routine tasks",
  "Fable                  Fable 5.2 · For your toughest challenges",
  "Haiku                  Haiku 5.5 · Fastest for quick answers",
  "Opus                   Opus 5.6 · For complex work",
  "Sonnet                 Sonnet 5.6 · Efficient for routine tasks",
  "Sonnet 5.5 ✔           Newer version available · select Sonnet for Sonnet 5.6",
];

function newFixture({ dialog = true, dialogModel = "" } = {}) {
  let screen = "prompt", row = 6;
  const commands = [];
  const model = () => NEW_ROWS[row - 1].match(/(?:Fable|Haiku|Opus|Sonnet) \d\.\d/)[0];
  const pane = () => ({
    prompt: "❯ ",
    picker: `Select model\n${NEW_ROWS.map((label, index) => `  ${row === index + 1 ? "❯" : " "} ${index + 1}. ${label}`).join("\n")}\n\n  ◐ Medium effort (default) ←/→ to adjust\n\n  ↑/↓ to navigate · s to use this session only · enter to save · esc to cancel`,
    dialog: `❯ /model\n  Switch model?\n  This conversation is cached for the current model. Switching to ${dialogModel || model()} means the full history gets re-read.\n\n  ❯ 1. Yes, switch to ${dialogModel || model()}\n    2. No, go back\n\n  enter to confirm · esc to cancel`,
    done: `❯ /model\n  ⎿  Set model to ${model()} for this session only`,
  })[screen];
  const sendKeys = async (_, keys) => {
    for (const key of keys) {
      commands.push(key.literal || key.key);
      if (key.key === "Enter") screen = screen === "dialog" ? "done" : "picker";
      if (key.key === "Down") row++;
      if (key.key === "Up") row--;
      if (key.key === "Escape") screen = "prompt";
      if (key.literal === "s") screen = dialog ? "dialog" : "done";
    }
  };
  return { commands, tmux: { captureVisible: async () => pane(), sendKeys } };
}

test("new picker: finds the versioned label after the alias column and confirms the dialog", async () => {
  const { tmux, commands } = newFixture();
  await applyClaudeLiveModel({ tmux, id: "test", model: "claude-opus-5-6", effort: null, wait: async () => {} });
  assert.deepEqual(commands, ["/model", "Enter", "Up", "Up", "s", "Enter"]);
});

test("new picker: works without the dialog", async () => {
  const { tmux, commands } = newFixture({ dialog: false });
  await applyClaudeLiveModel({ tmux, id: "test", model: "claude-opus-5-6", effort: null, wait: async () => {} });
  assert.deepEqual(commands, ["/model", "Enter", "Up", "Up", "s"]);
});

test("new picker: rows match on their own model, not on the default or an old row's description", () => {
  const rows = NEW_ROWS.map((label, index) => ({ index: index + 1, label }));
  const index = (label) => findClaudePickerRow(rows, label)?.index;
  assert.equal(index("Sonnet 5.6"), 5);
  assert.equal(index("Sonnet"), 5);
  assert.equal(index("Sonnet 5.5"), 6);
  assert.equal(index(null), 1);
  assert.equal(index("Opus 5.5"), undefined);
});

test("new picker: leaves a dialog that names another model", async () => {
  const { tmux, commands } = newFixture({ dialogModel: "Fable 5.2" });
  await assert.rejects(applyClaudeLiveModel({ tmux, id: "test", model: "claude-opus-5-6", effort: null, wait: async () => {} }), /another model/);
  assert.deepEqual(commands.slice(-2), ["s", "Escape"]);
});
