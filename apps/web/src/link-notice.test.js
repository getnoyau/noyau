// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { createLinkNotice } from "./link-notice.js";

function cut() {
  let nowMs = 1_000_000; let hidden = false; let said = "";
  const link = createLinkNotice({ downSinceMs: nowMs, now: () => nowMs, isHidden: () => hidden });
  return {
    last(seconds) { for (let i = 0; i < seconds * 2; i += 1) { nowMs += 500; said = link.tick(); } return said; },
    freeze(seconds) { nowMs += seconds * 1000; said = link.tick(); return said; },
    hide(value) { hidden = value; },
  };
}

test("a cut of 6 s says nothing, 15 s is calm, a long one alarms", () => {
  const link = cut();
  assert.equal(link.last(6), "");
  assert.equal(link.last(9), "waiting");
  assert.equal(link.last(20), "lost");
});

test("coming back to a page left for an hour does not alarm: the link has its 10 s to return", () => {
  const frozen = cut();
  assert.equal(frozen.freeze(3600), "");
  assert.equal(frozen.last(6), "");
  const hidden = cut();
  hidden.hide(true); hidden.last(60); hidden.hide(false);
  assert.equal(hidden.last(6), "");
  assert.equal(hidden.last(9), "waiting");
});
