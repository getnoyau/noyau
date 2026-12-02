// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { stripTerminalReplies } from "./terminal-replies.js";

test("réponses automatiques du terminal retirées, frappes gardées", () => {
  assert.equal(stripTerminalReplies("\x1b[?1;2c\x1b[>0;276;0c\x1b]10;rgb:d9d9/e0e0/dcdc\x1b\\\x1b]11;rgb:0808/0b0b/0a0a\x07"), "");
  assert.equal(stripTerminalReplies("\x1b[12;40R\x1b[I\x1b[O\x1b[?2026;2$y"), "");
  assert.equal(stripTerminalReplies("ls -la\r"), "ls -la\r");
  assert.equal(stripTerminalReplies("\x1b[A\x1b[D\x1b"), "\x1b[A\x1b[D\x1b");
});
