// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { stepLabel } from "./mission-browser-context.js";

test("step labels never show undefined, whatever the step leaves out", () => {
  const steps = [
    { action: "scroll" }, { action: "click" }, { action: "type" }, { action: "press" }, { action: "navigate" },
    { action: "ask" }, { action: "fill-secret" }, { action: "vault" }, { action: "annotate" }, { action: "upload" }, { action: "paste" }, {},
  ];
  for (const step of steps) assert.doesNotMatch(stepLabel(step), /undefined|null|NaN|""/, JSON.stringify(step));
  assert.equal(stepLabel({ action: "scroll" }), "scroll");
  assert.equal(stepLabel({ action: "scroll", deltaY: 320 }), "scroll 320 px");
  assert.equal(stepLabel({ action: "click", x: 12, y: 40 }), "click (12, 40)");
  assert.equal(stepLabel({ action: "type", text: "hello", selector: "#q" }), 'type "hello" in `#q`');
  assert.equal(stepLabel({ action: "paste" }), "paste");
});
