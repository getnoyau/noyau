// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { pasteDecision, pasteFileName, pasteSummary } from "./paste-attachment.js";

test("short paste inline, long one as an attachment", () => {
  assert.equal(pasteDecision("abc"), "inline");
  assert.equal(pasteDecision("x".repeat(8000)), "attach");
  assert.equal(pasteDecision("x".repeat(8000), { inline: true }), "inline");
});

test("a paste that no longer fits becomes an attachment, even when forced inline", () => {
  assert.equal(pasteDecision("x".repeat(500), { draftLength: 16000, inline: true }), "attach");
  assert.equal(pasteDecision("x".repeat(500), { draftLength: 16000, selectionLength: 400 }), "inline");
});

test("file name and guessed extension", () => {
  const date = new Date(2026, 10, 26, 9, 5, 7);
  assert.equal(pasteFileName('{"a": 1}', date), "collage-20261126-090507.json");
  assert.equal(pasteFileName("<!DOCTYPE html><p>", date), "collage-20261126-090507.html");
  assert.equal(pasteFileName("hello", date, "paste"), "paste-20261126-090507.txt");
  assert.equal(pasteFileName("hello", date, "eingefügt ../"), "eingefugt-20261126-090507.txt");
  assert.equal(pasteFileName(Array.from({ length: 6 }, (_, i) => `2026-11-26 10:0${i} INFO ok`).join("\n"), date), "collage-20261126-090507.log");
  assert.equal(pasteFileName("diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@", date), "collage-20261126-090507.diff");
  assert.equal(pasteFileName("{pas du json", date), "collage-20261126-090507.txt");
});

test("summary", () => {
  assert.deepEqual(pasteSummary("a\nb\nc"), { lines: 3, characters: 5 });
});
