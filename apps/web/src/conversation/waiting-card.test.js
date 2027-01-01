// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { scrollTopForCard } from "./waiting-card.js";

const feed = { top: 100, height: 600, scrollTop: 1000 };

test("a card out of view comes to the middle, a card taller than the thread shows its top, one in view stays", () => {
  assert.equal(scrollTopForCard(feed, { top: 200, height: 300 }), null);
  assert.equal(scrollTopForCard(feed, { top: -700, height: 200 }), 0);
  assert.equal(scrollTopForCard(feed, { top: 50, height: 900 }), 934);
  assert.equal(scrollTopForCard(feed, { top: 116, height: 900 }), null);
});
