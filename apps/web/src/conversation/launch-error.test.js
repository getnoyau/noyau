// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { launchErrorReason } from "./launch-error.js";

test("the start error keeps its reason and drops the command to type", () => {
  assert.equal(launchErrorReason("Error: Missing optional dependency @openai/codex-linux-x64. Reinstall Codex: npm install -g @openai/codex@latest"), "Missing optional dependency @openai/codex-linux-x64");
  assert.equal(launchErrorReason("codex: command not found"), "codex: command not found");
  assert.equal(launchErrorReason(null), "");
});
