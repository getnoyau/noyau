// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { test } from "node:test";
import { keepReason } from "./agent-windows.js";

const PAGE = "https://example.com/a";
const entry = (extra) => ({ id: "e1", agentId: "a1", kind: "page", url: PAGE, title: "A", hasTyped: false, isKept: false, usedAt: 0, ...extra });
const seen = (extra) => ({ url: PAGE, title: "A", fields: [], hasGap: false, ...extra });

test("a page Noyau did not open, or one to keep, asked about, held or typed in, stays", () => {
  assert.equal(keepReason(undefined, seen()), "unknown");
  assert.equal(keepReason(entry({ isKept: true }), seen()), "kept");
  assert.equal(keepReason(entry({ isAsked: true }), seen()), "asked");
  assert.equal(keepReason(entry({ isHeldByPage: true }), seen()), "leavePage");
  assert.equal(keepReason(entry({ hasTyped: true }), seen()), "typed");
});

test("a filled or unknown field, or a page read in part, keeps the page", () => {
  assert.equal(keepReason(entry(), seen({ fields: [{ label: "Reply", isFilled: true }] })), "filled");
  assert.equal(keepReason(entry(), seen({ fields: [{ label: "Reply", isFilled: null }] })), "filled");
  assert.equal(keepReason(entry(), seen({ hasGap: true })), "unread");
  assert.equal(keepReason(entry(), seen({ fields: undefined })), "unread");
  assert.equal(keepReason(entry(), null), "unread");
  // A driver that gaps every page for sending still says what it really missed.
  assert.equal(keepReason(entry(), seen({ hasGap: true, isReadGapped: false })), null);
  assert.equal(keepReason(entry(), seen({ hasGap: true, isReadGapped: true })), "unread");
});
