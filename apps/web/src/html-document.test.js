// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { htmlDisplay, pickedElement } from "./html-document.js";

test("native apps run the HTML only when the binary says frames are cut off from native code", () => {
  assert.deepEqual(htmlDisplay({ native: true, framesIsolated: true, live: true }), { runs: true, canRun: true });
  assert.deepEqual(htmlDisplay({ native: true, framesIsolated: true, live: false }), { runs: false, canRun: true });
  for (const framesIsolated of [undefined, null, false, "true", 1]) assert.deepEqual(htmlDisplay({ native: true, framesIsolated, live: true }), { runs: false, canRun: false });
  assert.deepEqual(htmlDisplay({ native: false, framesIsolated: false, live: true }), { runs: true, canRun: true });
  assert.deepEqual(htmlDisplay({ native: true, live: true }), { runs: false, canRun: false });
  assert.deepEqual(htmlDisplay({ native: true, live: false }), { runs: false, canRun: false });
  assert.deepEqual(htmlDisplay({ native: false, live: true }), { runs: true, canRun: true });
  assert.deepEqual(htmlDisplay({ native: false, live: false }), { runs: false, canRun: true });
});

test("picked element: hostile values from the frame become short strings and numbers", () => {
  const picked = pickedElement({ selector: { toString: () => "x".repeat(1000) }, text: null, styles: { color: ["red"] }, width: {}, height: "12" });
  assert.equal(picked.selector.length, 300);
  assert.deepEqual({ ...picked, selector: "" }, { selector: "", text: "", styles: { color: "red" }, width: 0, height: 12 });
});
