// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyClaudeLiveModel, parseClaudeModelPicker } from "./claude-live-model.js";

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
