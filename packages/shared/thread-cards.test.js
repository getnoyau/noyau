// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { placeCards } from "./thread-cards.js";

const messages = [{ at: 1000 }, { at: "1970-01-01T00:00:02.000Z" }, { at: 3000 }];
const items = ["a", "b", "c"];

test("a dated card stays where it happened, and later messages push it up", () => {
  const cards = [{ atMs: 2500, card: "summary", isRecord: true }];
  assert.deepEqual(placeCards(items, messages, cards), ["a", "b", "summary", "c"]);
  assert.deepEqual(placeCards([...items, "d"], [...messages, { at: 4000 }], cards), ["a", "b", "summary", "c", "d"]);
  assert.deepEqual(placeCards(items, messages, [{ atMs: 3500, card: "summary", isRecord: true }]), ["a", "b", "c", "summary"]);
});

test("a card without a date waits at the end, after the dated ones", () => {
  assert.deepEqual(placeCards(items, messages, [{ atMs: 0, card: "setup" }, { atMs: 3500, card: "ask" }, { atMs: 1500, card: "old" }]), ["a", "old", "b", "c", "ask", "setup"]);
});

test("a summary older than the loaded messages waits for its page; a request never hides", () => {
  const summary = { atMs: 500, card: "summary", isRecord: true };
  assert.deepEqual(placeCards(items, messages, [summary], { hasOlder: true }), items);
  assert.deepEqual(placeCards(items, messages, [summary]), ["summary", ...items]);
  assert.deepEqual(placeCards(items, messages, [{ atMs: 500, card: "ask" }], { hasOlder: true }), ["ask", ...items]);
});

test("an empty conversation still shows its cards", () => {
  assert.deepEqual(placeCards([], [], [{ atMs: 500, card: "summary", isRecord: true }]), ["summary"]);
});
