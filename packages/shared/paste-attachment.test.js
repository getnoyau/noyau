// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { pasteDecision } from "./paste-attachment.js";

test("a paste that no longer fits becomes an attachment, even when forced inline", () => {
  assert.equal(pasteDecision("x".repeat(500), { draftLength: 16000, inline: true }), "attach");
  assert.equal(pasteDecision("x".repeat(500), { draftLength: 16000, selectionLength: 400 }), "inline");
});
