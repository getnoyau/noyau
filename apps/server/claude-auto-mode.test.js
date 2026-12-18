// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { createAutoModeDetector, helpListsAutoMode } from "./claude-auto-mode.js";

const option = (choices) => `  --model <model>   Model, "auto" picks one\n  --permission-mode <mode>   Permission mode to use\n      (choices: ${choices})\n  --plugin-dir <path>   auto-loaded plugins\n`;

test("auto mode is read from the --permission-mode choices only", () => {
  assert.equal(helpListsAutoMode(option('"acceptEdits", "auto",\n      "bypassPermissions", "plan"')), true);
  assert.equal(helpListsAutoMode(option('"acceptEdits", "bypassPermissions", "plan"')), false);
  assert.equal(helpListsAutoMode(""), false);
});

test("the CLI is asked once", async () => {
  let calls = 0;
  const detect = createAutoModeDetector({ help: async () => { calls += 1; return option('"auto"'); } });
  assert.deepEqual(await Promise.all([detect(), detect()]), [true, true]);
  assert.equal(await detect(), true);
  assert.equal(calls, 1);
});

test("an unreadable CLI has no auto mode, until it answers", async () => {
  const answers = ["", option('"auto"')];
  const detect = createAutoModeDetector({ help: async () => answers.shift() });
  assert.equal(await detect(), false);
  assert.equal(await detect(), true);
  assert.equal(await createAutoModeDetector({ help: async () => { throw new Error("missing"); } })(), false);
  assert.equal(await createAutoModeDetector({ binary: "/nonexistent/claude" })(), false);
});
