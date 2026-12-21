// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { cutBefore, rewindPrompt } from "./rewind.js";

const messages = [
  { direction: "in", kind: "founder", text: "Première", at: "2026-11-26T10:00:00Z" },
  { direction: "out", text: "Fait.", at: "2026-11-26T10:01:00Z" },
  { direction: "in", kind: "founder", text: "Refais le menu", at: "2026-11-26T10:02:00Z" },
  { direction: "out", text: "Menu refait.", at: "2026-11-26T10:03:00Z" },
  { direction: "in", kind: "founder", text: "Refais le menu", at: "2026-11-26T10:04:00Z" },
];

test("cuts at the designated request, by date then by text", () => {
  const cut = cutBefore(messages, { at: "2026-11-26T10:02:00Z", text: "Refais le menu" });
  assert.equal(cut.before.length, 2);
  assert.equal(cut.dropped, 2);
  assert.equal(cutBefore(messages, { at: "absent", text: "Refais le menu" }).before.length, 4);
  assert.equal(cutBefore(messages, { at: null, text: "Inconnue" }), null);
  assert.equal(cutBefore([{ direction: "in", kind: "agent", text: "x" }], { text: "x" }), null);
});

test("the prompt is hidden from the thread and carries the new request last", () => {
  const prompt = rewindPrompt({ before: messages.slice(0, 2), original: "Refais le menu", text: "Refais le menu en bleu", name: "Atlas", gitStatus: " M src/menu.jsx" });
  assert.match(prompt, /^\[noyau:resume\]/);
  assert.match(prompt, /1\. Première/);
  assert.match(prompt, /Fait\./);
  assert.match(prompt, /src\/menu\.jsx/);
  assert.ok(prompt.trimEnd().endsWith("Refais le menu en bleu"));
  assert.match(prompt, /Files were not restored/);
});
