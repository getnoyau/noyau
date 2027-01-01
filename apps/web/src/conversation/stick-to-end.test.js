// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { followsAfterScroll } from "./stick-to-end.js";

const box = (scrollTop, scrollHeight = 3000) => ({ scrollTop, scrollHeight, clientHeight: 600 });
const reader = { isFollowing: true, isByReader: true, lastTop: 2400, lastHeight: 3000 };
const away = { isFollowing: false, isByReader: true, lastTop: 2000, lastHeight: 3000 };

test("the reader who moves up is left alone, even close to the end", () => {
  assert.equal(followsAfterScroll(box(2340), reader), false);
  assert.equal(followsAfterScroll(box(500), reader), false);
  assert.equal(followsAfterScroll(box(700), { ...away, lastTop: 500 }), false);
});

test("the thread follows again once it is back near its end", () => {
  assert.equal(followsAfterScroll(box(2350), away), true);
  // The finger has left: the thread still glides.
  assert.equal(followsAfterScroll(box(2350), { ...away, isByReader: false }), true);
});

test("content that shrinks or grows is not a move of the reader", () => {
  assert.equal(followsAfterScroll(box(1400, 2000), reader), true);
  assert.equal(followsAfterScroll(box(2400, 3300), reader), true);
  assert.equal(followsAfterScroll(box(2400, 3300), { ...away, isByReader: false, lastTop: 2400 }), false);
  // The browser keeps the place of a reader 60 px from the end while the text above grows.
  assert.equal(followsAfterScroll(box(2440, 3100), { ...away, lastTop: 2340 }), false);
});
