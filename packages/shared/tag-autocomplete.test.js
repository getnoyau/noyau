// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { tagAtCaret, tagMatches, replaceTag } from "./tag-autocomplete.js";

test("tags recognize caret context without matching emails or markdown emphasis", () => {
  assert.equal(tagAtCaret("mail@example.org", 16), null);
  assert.deepEqual(tagAtCaret("bonjour @vega.vote!stu fin", 22), { kind: "agent", query: "vega.vote!stu", start: 8, end: 22 });
  assert.deepEqual(tagAtCaret("lance $depl", 11), { kind: "skill", query: "depl", start: 6, end: 11 });
  assert.equal(tagAtCaret("coûte $12", 9), null);
  assert.deepEqual(tagAtCaret("voir *A12", 9), { kind: "todo", query: "A12", start: 5, end: 9 });
  assert.equal(tagMatches("Hélix!Studio", "helix!stu"), true);
  assert.equal(replaceTag("voir *A12 ensuite", tagAtCaret("voir *A12 ensuite", 9), "*AB12"), "voir *AB12  ensuite");
});

test("# opens the PR search, not in the middle of a word nor on a markdown heading", () => {
  assert.deepEqual(tagAtCaret("voir #4", 7), { kind: "pr", query: "4", start: 5, end: 7 });
  assert.equal(tagAtCaret("C#", 2), null);
  assert.equal(tagAtCaret("## Titre", 2), null);
});
