// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { installEdgeSwipe, isEdgeBack } from "./edge-swipe.js";

test("edge swipe: depuis le bord gauche, assez long et horizontal", () => {
  assert.equal(isEdgeBack({ x: 8, y: 300 }, { x: 120, y: 320 }), true);
  assert.equal(isEdgeBack({ x: 60, y: 300 }, { x: 200, y: 300 }), false, "pas depuis le bord");
  assert.equal(isEdgeBack({ x: 8, y: 300 }, { x: 50, y: 300 }), false, "trop court");
  assert.equal(isEdgeBack({ x: 8, y: 300 }, { x: 100, y: 420 }), false, "trop vertical");
  assert.equal(isEdgeBack({ x: 8, y: 300 }, { x: -80, y: 300 }), false, "vers la gauche");
});

test("edge swipe: one back per gesture, nothing after cancel or with two fingers", () => {
  const handlers = {};
  const win = { addEventListener: (type, fn) => { handlers[type] = fn; }, removeEventListener: (type) => { delete handlers[type]; } };
  let backs = 0;
  const remove = installEdgeSwipe(() => { backs += 1; }, win);
  const touch = (x, y) => ({ clientX: x, clientY: y });
  handlers.touchstart({ touches: [touch(5, 300)] });
  handlers.touchend({ changedTouches: [touch(140, 305)], touches: [] });
  handlers.touchend({ changedTouches: [touch(160, 305)], touches: [] });
  assert.equal(backs, 1);
  handlers.touchstart({ touches: [touch(5, 300)] });
  handlers.touchcancel({});
  handlers.touchend({ changedTouches: [touch(140, 305)], touches: [] });
  handlers.touchstart({ touches: [touch(5, 300), touch(200, 300)] });
  handlers.touchend({ changedTouches: [touch(140, 305)], touches: [] });
  assert.equal(backs, 1);
  remove();
  assert.deepEqual(Object.keys(handlers), []);
});
