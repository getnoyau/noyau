// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { readStash, writeStash, stashPrompt, unstash } from "./prompt-stash.js";

const memory = () => { const data = {}; return { getItem: (key) => data[key] ?? null, setItem: (key, value) => { data[key] = value; } }; };

test("set aside then resume", () => {
  const storage = memory();
  const { list, entry } = stashPrompt([], { text: "Refais le menu", attachments: [{ name: "a.png", path: "/p/a.png" }], origin: "Atlas" }, { now: 5, id: "s1" });
  assert.equal(entry.id, "s1");
  writeStash(storage, list);
  assert.deepEqual(readStash(storage), list);
  assert.deepEqual(unstash(list, "s1"), []);
});
