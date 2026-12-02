// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { countHits, fileTree, languageFromPath, loadSettings, pairChanges, parsePatch, repoRelative, reviewText, saveSettings, segmentLine, splitRows, tokenize, viewedStore, wordChange } from "./git-utils.js";

const memory = () => { const map = new Map(); return { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)) }; };
const PATCH = "diff --git a/a.js b/a.js\nindex 1..2 100644\n--- a/a.js\n+++ b/a.js\n@@ -1,3 +1,3 @@ function x\n const a = 1;\n-const b = 2;\n+const b = 3;\n const c = 4;\n";

test("lecture d'un patch et numéros de ligne", () => {
  const rows = parsePatch(PATCH);
  assert.deepEqual(rows.map((row) => row.kind), ["hunk", "ctx", "del", "add", "ctx"]);
  assert.equal(rows[0].context, "function x");
  assert.equal(rows[2].oldNo, 2);
  assert.equal(rows[3].newNo, 2);
  assert.equal(rows[4].newNo, 3);
  const split = splitRows(rows);
  assert.equal(split[2].kind, "change");
  assert.equal(split[2].left.text, "const b = 2;");
  assert.equal(split[2].right.text, "const b = 3;");
});

test("surlignage des mots changés", () => {
  assert.deepEqual(wordChange("const b = 2;", "const b = 3;"), { old: [10, 11], new: [10, 11] });
  assert.equal(wordChange("abc", "xyz"), null);
  const pairs = pairChanges(parsePatch(PATCH));
  assert.deepEqual(pairs.get(2), [10, 11]);
});

test("coloration et segments", () => {
  assert.equal(languageFromPath("src/a.tsx"), "js");
  assert.equal(languageFromPath("Dockerfile"), "sh");
  const tokens = tokenize("const s = \"x\"; // note", "js");
  assert.deepEqual(tokens.map((token) => token[2]), ["kw", "st", "cm"]);
  const segments = segmentLine("const b = 3;", { tokens: tokenize("const b = 3;", "js"), change: [10, 11], query: "b" });
  assert.equal(segments.map((segment) => segment.text).join(""), "const b = 3;");
  assert.ok(segments.find((segment) => segment.text === "3").cls.includes("word"));
  assert.ok(segments.find((segment) => segment.text === "b").cls.includes("hit"));
  assert.equal(countHits("aAa", "a"), 3);
});

test("arborescence compacte", () => {
  const tree = fileTree([{ path: "src/ui/a.js" }, { path: "src/ui/b.js" }, { path: "README.md" }]);
  assert.equal(tree.dirs[0].name, "src/ui");
  assert.equal(tree.dirs[0].files.length, 2);
  assert.equal(tree.files[0].path, "README.md");
});

test("texte de revue pour le composeur", () => {
  const text = reviewText([{ file: "a.js", start: 4, end: 6, side: "new", text: "Renomme", code: "let x" }, { file: "a.js", start: 1, end: 1, side: "old", text: "Pourquoi ?" }], { note: "Merci" });
  assert.match(text, /- `a\.js:1 \(ancienne version\)` : Pourquoi \?\n- `a\.js:4-6` : Renomme\n  > let x\nMerci$/);
});

test("réglages et fichiers vus", () => {
  const storage = memory();
  assert.equal(loadSettings(storage).layout, "unified");
  saveSettings({ ...loadSettings(storage), layout: "split" }, storage);
  assert.equal(loadSettings(storage).layout, "split");
  const viewed = viewedStore("s", storage);
  const file = { path: "a.js", patch: "x" };
  viewed.set(file, true);
  assert.equal(viewed.has(file), true);
  assert.equal(viewed.has({ path: "a.js", patch: "y" }), false);
  assert.equal(viewed.changed({ path: "a.js", patch: "y" }), true);
});

test("repoRelative ramène les chemins absolus des transcripts au dépôt", () => {
  assert.equal(repoRelative("/home/demo/atelier/src/cart.js", "/home/demo/atelier"), "src/cart.js");
  assert.equal(repoRelative("/home/demo/atelier/src/cart.js", "/home/demo/atelier/"), "src/cart.js");
  assert.equal(repoRelative("./src/cart.js", null), "src/cart.js");
  assert.equal(repoRelative("/home/demo/atelier2/x.js", "/home/demo/atelier"), null);
  assert.equal(repoRelative("/home/demo/atelier/x.js", null), null);
  assert.equal(repoRelative("C:\\Code\\App\\src\\a.js", "c:/code/app"), "src/a.js");
  assert.equal(repoRelative("", "/r"), null);
});
