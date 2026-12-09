// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { clampSidebarWidth, readSidebarLayout, SIDEBAR_SIDE_KEY, SIDEBAR_WIDTH, SIDEBAR_WIDTH_KEY } from "./sidebar-layout.js";

const store = (values) => ({ getItem: (key) => values[key] ?? null });

test("clampSidebarWidth keeps the width between its bounds and leaves room for the page", () => {
  assert.equal(clampSidebarWidth(100, 1440), SIDEBAR_WIDTH.min);
  assert.equal(clampSidebarWidth(900, 1440), SIDEBAR_WIDTH.max);
  assert.equal(clampSidebarWidth(330.4, 1440), 330);
  assert.equal(clampSidebarWidth(400, 1000), 360);
  assert.equal(clampSidebarWidth("x", 1440), SIDEBAR_WIDTH.initial);
});

test("readSidebarLayout tolerates missing, corrupt and hostile values", () => {
  assert.deepEqual(readSidebarLayout(store({})), { width: SIDEBAR_WIDTH.initial, custom: false, side: "left" });
  assert.deepEqual(readSidebarLayout(store({ [SIDEBAR_WIDTH_KEY]: "abc", [SIDEBAR_SIDE_KEY]: "top" })), { width: SIDEBAR_WIDTH.initial, custom: false, side: "left" });
  assert.deepEqual(readSidebarLayout(store({ [SIDEBAR_WIDTH_KEY]: "320", [SIDEBAR_SIDE_KEY]: "right" })), { width: 320, custom: true, side: "right" });
  assert.deepEqual(readSidebarLayout({ getItem: () => { throw new Error("denied"); } }), { width: SIDEBAR_WIDTH.initial, custom: false, side: "left" });
});
