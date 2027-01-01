// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { buttonName, isAppleDevice, keyMessage, modifiersOf, placeOn, scrollMessage } from "./screen-input.js";

const key = (name, held = {}) => ({ key: name, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...held });

test("Control of a PC and Command of a Mac both reach the computer as Command", () => {
  assert.deepEqual(keyMessage(key("c", { ctrlKey: true }), false), { t: "key", combo: "Meta+c" });
  assert.deepEqual(keyMessage(key("c", { metaKey: true }), true), { t: "key", combo: "Meta+c" });
  assert.deepEqual(keyMessage(key("Z", { metaKey: true, shiftKey: true }), true), { t: "key", combo: "Meta+Shift+z" });
  assert.deepEqual(modifiersOf(key("a", { ctrlKey: true }), true), ["Control"]);
  assert.deepEqual(modifiersOf(key("a", { metaKey: true }), false), ["Control"]);
  assert.equal(isAppleDevice("iPhone"), true);
  assert.equal(isAppleDevice("Win32"), false);
});

test("named keys are sent as keys; characters, accents and a modifier alone are left to the text field", () => {
  assert.deepEqual(keyMessage(key("Enter"), false), { t: "key", combo: "Enter" });
  assert.deepEqual(keyMessage(key("ArrowLeft", { altKey: true }), true), { t: "key", combo: "Alt+ArrowLeft" });
  assert.deepEqual(keyMessage(key(" ", { metaKey: true }), true), { t: "key", combo: "Meta+Space" });
  for (const event of [key("a"), key("é"), key(" "), key("A", { shiftKey: true }), key("Dead"), key("Control", { ctrlKey: true }), key("Shift", { shiftKey: true }),
    key("@", { ctrlKey: true, altKey: true, getModifierState: () => true })]) assert.equal(keyMessage(event, false), null, event.key);
});

test("a click falls on the same fraction of the picture, and scrolling turns round for a Mac", () => {
  assert.deepEqual(placeOn({ left: 10, top: 20, width: 100, height: 50 }, 60, 45), { x: 0.5, y: 0.5 });
  assert.deepEqual(placeOn({ left: 0, top: 0, width: 100, height: 50 }, 500, -3), { x: 1, y: 0 });
  assert.deepEqual(scrollMessage({ deltaX: 0, deltaY: 120, deltaMode: 0 }), { t: "scroll", dx: 0, dy: -120 });
  assert.deepEqual(scrollMessage({ deltaX: -1, deltaY: 3, deltaMode: 1 }), { t: "scroll", dx: 40, dy: -120 });
  assert.deepEqual([0, 1, 2, 3].map(buttonName), ["left", "middle", "right", null]);
});
