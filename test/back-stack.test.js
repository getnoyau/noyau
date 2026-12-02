// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { createBackStack } from "../src/mobile/back-stack.js";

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

test("une entrée sentinelle pour toutes les couches, la plus récente se ferme d'abord", () => {
  const hist = fakeHistory();
  const stack = createBackStack({ history: hist });
  const closed = [];
  stack.push(() => closed.push("vue"));
  stack.push(() => closed.push("éditeur"));
  assert.equal(hist.length, 2);
  hist.back(); // le navigateur recule, puis émet popstate
  assert.equal(stack.back(), true);
  assert.deepEqual(closed, ["éditeur"]);
  assert.equal(hist.length, 2, "la sentinelle est remise tant qu'il reste une couche");
});

test("request consomme la sentinelle sur le web au lieu d'allonger l'historique", () => {
  const hist = fakeHistory();
  const stack = createBackStack({ history: hist });
  const closed = [];
  stack.push(() => closed.push("liste"));
  assert.equal(stack.request(), true);
  assert.equal(hist.pending, 1);
  assert.deepEqual(closed, [], "la couche se ferme au popstate qui suit");
  stack.back();
  assert.deepEqual(closed, ["liste"]);
});

test("request en natif ferme directement la couche", () => {
  const stack = createBackStack({ history: fakeHistory(), native: true });
  let closed = false;
  stack.push(() => { closed = true; });
  assert.equal(stack.request(), true);
  assert.equal(closed, true);
});

test("une couche retirée ne se ferme plus au retour", () => {
  const stack = createBackStack({ history: fakeHistory() });
  let closed = 0;
  stack.push(() => { closed += 1; });
  const remove = stack.push(() => { closed += 10; });
  remove();
  stack.back();
  assert.equal(closed, 1);
});
