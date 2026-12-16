// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { findPinnedMessage, isPastPin, markPinned, pinKey, pinPreview, withOlderWindow } from "./pinned-messages.js";
import { visibleMessages } from "./tool-feed.js";
import { foldTurns } from "./turn-fold.js";
import { splitInterAgent } from "./inter-agent-thread.js";

const message = (at, direction = "out", extra = {}) => ({ at, direction, text: `Message ${at}`, ...extra });

test("the pin key does not depend on the position in the list, only on the message", () => {
  assert.equal(pinKey({ id: "own", at: 1 }), "own");
  const key = pinKey(message(100));
  assert.equal(pinKey({ ...message(100), stableId: "msg-out-199-100" }), key);
  assert.equal(pinKey({ ...message(100), at: new Date(100).toISOString() }), key, "stored history writes dates as text");
  assert.notEqual(pinKey(message(100, "in")), key);
  assert.notEqual(pinKey({ ...message(100), text: "Other" }), key);
  assert.ok(pinKey({ ...message(1796574787840), text: "x".repeat(50_000) }).length <= 120, "fits the server's id limit");
});

test("a pin saved with an index-based id resolves by date and side, the preview settling a tie", () => {
  const pin = { id: "msg-out-199-100", at: 100, direction: "out", preview: "Second answer" };
  const feed = [message(50), message(100, "in"), message(100, "out", { text: "First answer" }), message(100, "out", { text: "Second\n  answer, in full" })];
  assert.equal(findPinnedMessage(pin, feed), feed[3]);
  assert.equal(findPinnedMessage({ ...pin, preview: "Rewritten since" }, feed), feed[2], "the date alone is enough");
  assert.equal(findPinnedMessage({ ...pin, at: 101 }, feed), null);
  assert.equal(findPinnedMessage({ ...pin, at: new Date(100).toISOString() }, feed), feed[3]);
});

test("a pin without a date falls back to its preview; one with nothing to go by matches nothing", () => {
  const feed = [message(null, "out", { text: "Hello there" }), message(null, "in", { text: "Hello there" })];
  assert.equal(findPinnedMessage({ id: "msg-out-3-", at: null, direction: "out", preview: "Hello" }, feed), feed[0]);
  assert.equal(findPinnedMessage({ id: "msg-out-3-", at: null, direction: "out", preview: "" }, feed), null);
});

test("a message still being sent is never taken for a pin", () => {
  assert.equal(findPinnedMessage({ id: "q", at: 100, direction: "in" }, [message(100, "in", { id: "q", queuedItem: true }), message(100, "in", { pending: true })]), null);
});

test("markPinned carries the saved id, so an old pin can be removed", () => {
  const feed = [message(1), message(2)];
  assert.deepEqual(markPinned(feed, [{ id: "msg-out-199-2", at: 2, direction: "out", preview: pinPreview("Message 2") }]).map((item) => item.pinId), [undefined, "msg-out-199-2"]);
  assert.equal(markPinned(feed, []), feed);
  assert.equal(markPinned(feed, [{ id: "gone", at: 9, direction: "out" }]), feed);
});

test("paging stops once the loaded messages reach back past the pin", () => {
  assert.equal(isPastPin({ at: 10 }, [message(null), message(20)]), false);
  assert.equal(isPastPin({ at: 10 }, [message(5), message(20)]), true);
  assert.equal(isPastPin({ at: 10 }, []), false);
});

test("messages read around an old pin come first, with the gap marked only when messages are missing", () => {
  const loaded = [message(50), message(60)];
  const apart = withOlderWindow([message(1), message(2)], loaded);
  assert.deepEqual(apart.messages.map((item) => item.at), [1, 2, 50, 60]);
  assert.equal(apart.gapAt, 2);
  assert.equal(apart.messages[2].afterGap, true);
  const touching = withOlderWindow([message(40), message(50)], loaded);
  assert.deepEqual(touching.messages.map((item) => item.at), [40, 50, 60]);
  assert.equal(touching.gapAt, null);
  assert.equal(withOlderWindow([message(50)], loaded).messages, loaded);
  assert.equal(withOlderWindow([], loaded).messages, loaded);
});

test("a pinned progress note stays visible in Zen, in a folded turn and in a reply to another agent", () => {
  const note = message(2, "out", { final: false, pinId: "p", stableId: "note" });
  const feed = [message(1, "in"), note, message(3, "out", { final: false }), message(4, "out", { final: false }), message(5, "out", { final: true }), message(6, "in"), message(7, "out", { final: true })];
  assert.ok(visibleMessages(feed, "zen").includes(note));
  assert.ok(!visibleMessages(feed, "zen").some((item) => item.at === 3));
  const folded = foldTurns(feed);
  assert.ok(folded.includes(note));
  assert.equal(folded.find((item) => item.turnFold).turnFold.notes, 2);
  const { main } = splitInterAgent([message(1, "in", { kind: "agent", from: "Other" }), note]);
  assert.ok(main.some((item) => item.stableId === "note"));
});

test("a gap ends the turn and the exchange before it", () => {
  const gap = { contextEvent: { kind: "gap" }, stableId: "gap", at: 3 };
  const feed = [message(1, "in"), message(2, "out", { final: false }), gap, message(50, "out", { final: false }), message(51), message(60, "in"), message(61)];
  const order = foldTurns(feed).map((item) => item.at);
  assert.ok(order.indexOf(2) < order.indexOf(3), "a note before the gap is not folded after it");
  const { main } = splitInterAgent([message(1, "in", { kind: "agent", from: "Other", stableId: "ask" }), message(50, "out", { final: false, afterGap: true })]);
  assert.ok(main.some((item) => item.at === 50));
});
