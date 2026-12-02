// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loopSpec, souffleMarkSvg, springEasing, ORBIT_PERIOD } from "../src/noyau-souffle.js";
import { apply } from "../scripts/preboot-logo.mjs";

test("le pré-démarrage d'index.html joue la boucle actuelle du logo (node scripts/preboot-logo.mjs)", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.equal(apply(html), html);
});

test("boucle sans raccord : chaque animation revient à son image de départ ou finit invisible", () => {
  for (const l of loopSpec()) {
    const [first, last] = [l.keyframes[0], l.keyframes.at(-1)];
    const drawn = "strokeDashoffset" in first;
    if (drawn) assert.deepEqual([first.strokeDashoffset, last.strokeDashoffset], [101, -101], l.sel);
    else if ("opacity" in first && first.opacity === 0) assert.equal(last.opacity, 0, l.sel);
    else if (/rotate/.test(first.transform || "")) assert.ok(l.sel.includes("spin") || l.keyframes.length === 2, l.sel);
    else assert.deepEqual(last, Object.fromEntries(Object.entries(first).filter(([k]) => k !== "easing")), l.sel);
    assert.ok(l.duration === ORBIT_PERIOD || l.duration === ORBIT_PERIOD * 3, l.sel);
  }
});

test("sous 32 px : ni traînée ni halo ; mouvement réduit : seul le cœur pulse", () => {
  const small = loopSpec({ detail: false });
  assert.ok(small.every((l) => !/data-lag="/.test(l.sel) && !l.sel.includes("halo")));
  assert.ok(!souffleMarkSvg({ detail: false }).includes("data-lag"));
  assert.deepEqual(loopSpec({ reducedMotion: true }).map((l) => l.sel), ['[data-part="core"]']);
});

test("le ressort de la fin se pose exactement sur 1", () => {
  const easing = springEasing(.62);
  if (easing.startsWith("linear(")) assert.match(easing, /, 1\)$/);
});
