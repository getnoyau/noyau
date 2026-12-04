// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { rankFiles, fileReference, modelReference } from "./file-mention.js";

const files = ["src/main.jsx", "src/agent-conversation.jsx", "server/index.js", "docs/design-brief.md", "e2e/agent-conversation.spec.mjs", "src/a/b/c/main.css"];

test("exact name, then start of name, then path", () => {
  assert.deepEqual(rankFiles(files, "main").slice(0, 2), ["src/main.jsx", "src/a/b/c/main.css"]);
  assert.equal(rankFiles(files, "server/")[0], "server/index.js");
  assert.equal(rankFiles(files, "index.js")[0], "server/index.js");
});

test("spaced letters and accents ignored", () => {
  assert.equal(rankFiles(files, "agcv")[0], "src/agent-conversation.jsx");
  assert.deepEqual(rankFiles(files, "zzz"), []);
});

test("without a query: files near the root first", () => {
  assert.equal(rankFiles(files, "", 3).includes("src/a/b/c/main.css"), false);
});

test("inserted references", () => {
  assert.equal(fileReference("src/main.jsx"), "@src/main.jsx");
  assert.equal(modelReference({ id: "claude-opus-5-5", engineLabel: "Claude" }), "@claude-opus-5-5 (model Claude)");
});
