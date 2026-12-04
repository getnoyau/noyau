// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { createBackStack } from "../apps/web/src/mobile/back-stack.js";

function fakeHistory() {
  const entries = [{}];
  let index = 0;
  let pending = 0;
  return {
    get state() { return entries[index]; },
    get length() { return entries.length; },
    pushState(state) { entries.splice(index + 1); entries.push(state); index += 1; },
    back() { index -= 1; pending += 1; },
    get pending() { return pending; },
  };
}

test("one sentinel entry for all layers, the most recent closes first", () => {
  const hist = fakeHistory();
  const stack = createBackStack({ history: hist });
  const closed = [];
  stack.push(() => closed.push("vue"));
  stack.push(() => closed.push("éditeur"));
  assert.equal(hist.length, 2);
  hist.back(); // the browser goes back, then emits popstate
  assert.equal(stack.back(), true);
  assert.deepEqual(closed, ["éditeur"]);
  assert.equal(hist.length, 2, "the sentinel is put back while a layer remains");
});

test("request consumes the sentinel on web instead of growing the history", () => {
  const hist = fakeHistory();
  const stack = createBackStack({ history: hist });
  const closed = [];
  stack.push(() => closed.push("liste"));
  assert.equal(stack.request(), true);
  assert.equal(hist.pending, 1);
  assert.deepEqual(closed, [], "the layer closes on the following popstate");
  stack.back();
  assert.deepEqual(closed, ["liste"]);
});

test("request on native closes the layer directly", () => {
  const stack = createBackStack({ history: fakeHistory(), native: true });
  let closed = false;
  stack.push(() => { closed = true; });
  assert.equal(stack.request(), true);
  assert.equal(closed, true);
});

test("a removed layer no longer closes on back", () => {
  const stack = createBackStack({ history: fakeHistory() });
  let closed = 0;
  stack.push(() => { closed += 1; });
  const remove = stack.push(() => { closed += 10; });
  remove();
  stack.back();
  assert.equal(closed, 1);
});
