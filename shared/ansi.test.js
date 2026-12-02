// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { hasAnsi, parseAnsi, stripAnsi } from "./ansi.js";

test("parseAnsi garde le texte et les styles SGR", () => {
  const segments = parseAnsi("\x1b[32m✓ ok\x1b[0m puis \x1b[1;31mFAIL\x1b[22m rouge\x1b[39m fin");
  assert.deepEqual(segments.map((segment) => segment.text), ["✓ ok", " puis ", "FAIL", " rouge", " fin"]);
  assert.deepEqual(segments[0].style, { fg: { index: 2 } });
  assert.deepEqual(segments[1].style, {});
  assert.deepEqual(segments[2].style, { bold: true, fg: { index: 1 } });
  assert.deepEqual(segments[3].style, { fg: { index: 1 } });
  assert.deepEqual(segments[4].style, {});
});

test("parseAnsi gère 256 couleurs, couleurs vraies et couleurs vives", () => {
  assert.deepEqual(parseAnsi("\x1b[38;5;196mx")[0].style.fg, { rgb: [255, 0, 0] });
  assert.deepEqual(parseAnsi("\x1b[38;5;244mx")[0].style.fg, { rgb: [128, 128, 128] });
  assert.deepEqual(parseAnsi("\x1b[38;2;10;20;30;48;5;4mx")[0].style, { fg: { rgb: [10, 20, 30] }, bg: { index: 4 } });
  assert.deepEqual(parseAnsi("\x1b[93mx")[0].style.fg, { index: 11 });
});

test("stripAnsi retire curseur, titres OSC et réécritures \\r", () => {
  assert.equal(stripAnsi("\x1b]0;titre\x07\x1b[2K\x1b[1Gétape 1\rétape 2\rétape 3\nfin\r\n"), "étape 3\nfin\n");
  assert.equal(stripAnsi("a\x1b[?25lb\x1b[?25hc\x07"), "abc");
  assert.equal(hasAnsi("plain"), false);
  assert.equal(hasAnsi("\x1b[1mx"), true);
});
