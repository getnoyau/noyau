// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { keyboardMetrics, KEYBOARD_THRESHOLD } from "./viewport.js";

test("iOS : visualViewport réduit, innerHeight inchangé → clavier ouvert, retrait = hauteur du clavier", () => {
  const m = keyboardMetrics({ baseline: 844, layoutHeight: 844, visualHeight: 508, offsetTop: 0, focused: true });
  assert.equal(m.open, true);
  assert.equal(m.height, 508);
  assert.equal(m.inset, 336);
});

test("Android adjustResize : innerHeight réduit aussi → la référence clavier fermé reste 844", () => {
  const m = keyboardMetrics({ baseline: 844, layoutHeight: 520, visualHeight: 520, focused: true });
  assert.equal(m.open, true);
  assert.equal(m.baseline, 844);
});

test("sans champ actif, la barre d'adresse qui se replie ne compte pas comme un clavier", () => {
  const m = keyboardMetrics({ baseline: 844, layoutHeight: 700, visualHeight: 700, focused: false });
  assert.equal(m.open, false);
  assert.equal(m.inset, 0);
  assert.equal(m.baseline, 700);
});

test("petite variation sous le seuil : pas de clavier", () => {
  const m = keyboardMetrics({ baseline: 844, layoutHeight: 844, visualHeight: 844 - KEYBOARD_THRESHOLD + 10, focused: true });
  assert.equal(m.open, false);
});

test("défilement iOS de la page sous le clavier : offsetTop exposé, retrait corrigé", () => {
  const m = keyboardMetrics({ baseline: 844, layoutHeight: 844, visualHeight: 500, offsetTop: 40, focused: true });
  assert.equal(m.top, 40);
  assert.equal(m.inset, 304);
});
