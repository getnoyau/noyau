// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { createBackStack } from "./back-stack.js";

const fakeHistory = () => { const calls = []; return { calls, state: null, pushState(state) { calls.push(state); } }; };

test("back closes the most recent layer and re-arms history if layers remain", () => {
  const history = fakeHistory();
  const stack = createBackStack({ history });
  const closed = [];
  stack.push(() => closed.push("liste"));
  stack.push(() => closed.push("feuille"));
  assert.equal(history.calls.length, 1, "une seule sentinelle pour deux couches");
  assert.equal(stack.back(), true);
  assert.deepEqual(closed, ["feuille"]);
  assert.equal(history.calls.length, 2, "sentinelle remise : il reste la liste");
  stack.back();
  assert.deepEqual(closed, ["feuille", "liste"]);
  assert.equal(history.calls.length, 2);
});

test("a layer that closed itself is no longer called", () => {
  const stack = createBackStack({ history: fakeHistory() });
  let closed = 0;
  stack.push(() => { closed += 1; })();
  assert.equal(stack.size, 0);
  assert.equal(stack.back(), false);
  assert.equal(closed, 0);
});

test("native: no history, fallback called when the stack is empty", () => {
  const history = fakeHistory();
  const stack = createBackStack({ history, native: true });
  let fallback = 0;
  stack.setFallback(() => { fallback += 1; return true; });
  stack.push(() => {});
  assert.equal(history.calls.length, 0);
  stack.back();
  assert.equal(stack.back(), true);
  assert.equal(fallback, 1);
});
