// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { findPinnedMessage } from "./pinned-messages.js";

const message = (at, direction = "out", extra = {}) => ({ at, direction, text: `Message ${at}`, ...extra });

test("a pin saved with an index-based id resolves by date and side, the preview settling a tie", () => {
  const pin = { id: "msg-out-199-100", at: 100, direction: "out", preview: "Second answer" };
  const feed = [message(50), message(100, "in"), message(100, "out", { text: "First answer" }), message(100, "out", { text: "Second\n  answer, in full" })];
  assert.equal(findPinnedMessage(pin, feed), feed[3]);
  assert.equal(findPinnedMessage({ ...pin, preview: "Rewritten since" }, feed), feed[2], "the date alone is enough");
  assert.equal(findPinnedMessage({ ...pin, at: 101 }, feed), null);
  assert.equal(findPinnedMessage({ ...pin, at: new Date(100).toISOString() }, feed), feed[3]);
});
