// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { PROMPT_STASH_LIMIT, readStash, writeStash, stashPrompt, unstash, stashTitle } from "./prompt-stash.js";

const memory = () => { const data = {}; return { getItem: (key) => data[key] ?? null, setItem: (key, value) => { data[key] = value; } }; };

test("mettre de côté puis reprendre", () => {
  const storage = memory();
  const { list, entry } = stashPrompt([], { text: "Refais le menu", attachments: [{ name: "a.png", path: "/p/a.png" }], origin: "Atlas" }, { now: 5, id: "s1" });
  assert.equal(entry.id, "s1");
  writeStash(storage, list);
  assert.deepEqual(readStash(storage), list);
  assert.deepEqual(unstash(list, "s1"), []);
});

test("vide refusé, doublon remonté en tête, plein refusé", () => {
  assert.equal(stashPrompt([], { text: "  " }).reason, "empty");
  const first = stashPrompt([], { text: "a" }, { now: 1, id: "a" }).list;
  const both = stashPrompt(first, { text: "b" }, { now: 2, id: "b" }).list;
  const again = stashPrompt(both, { text: "a" }, { now: 3 });
  assert.equal(again.reason, "duplicate");
  assert.deepEqual(again.list.map((entry) => entry.id), ["a", "b"]);
  const full = Array.from({ length: PROMPT_STASH_LIMIT }, (_, i) => ({ id: `s${i}`, text: `t${i}` }));
  assert.equal(stashPrompt(full, { text: "nouveau" }).reason, "full");
});

test("stockage abîmé et titre", () => {
  const storage = memory(); storage.setItem("noyau:prompt-stash", "{pas du json");
  assert.deepEqual(readStash(storage), []);
  assert.equal(stashTitle({ text: "\n\n  Première ligne\nsuite" }), "Première ligne");
  assert.equal(stashTitle({ text: "", attachments: [{ name: "x.log" }] }), "x.log");
});
