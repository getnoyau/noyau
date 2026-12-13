// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { matchModel } from "./engine-catalog.js";

const claude = [{ id: "claude-opus-5-5", family: "opus", label: "Opus 5.5", efforts: ["low", "high"] }];
const antigravity = [{ id: "gemini-4-argon", label: "Gemini 4 Argon", efforts: ["low", "high"], composed: true }];

test("matchModel keeps real models and refuses invented ones", () => {
  assert.equal(matchModel("claude", claude, "claude-opus-5-5"), "claude-opus-5-5");
  assert.equal(matchModel("claude", claude, "claude-opus-5-5[1m]"), "claude-opus-5-5[1m]");
  assert.equal(matchModel("claude", claude, "Opus 5.5"), "claude-opus-5-5");
  assert.equal(matchModel("claude", claude, "sonnet"), "sonnet", "Claude Code resolves its own aliases");
  assert.equal(matchModel("claude", claude, "claude-opus-4-7"), null);
  assert.equal(matchModel("antigravity", antigravity, "gemini-4-argon-high"), "gemini-4-argon-high");
  assert.equal(matchModel("antigravity", antigravity, "gemini-4-argon-max"), null, "an effort the model lacks");
  assert.equal(matchModel("codex", [], "gpt-6.3-astra"), null);
});
