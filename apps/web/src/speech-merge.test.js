// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { createSpeechMerger } from "./speech-merge.js";

const phrase = (transcript, isFinal) => Object.assign([{ transcript }], { isFinal });

test("every final phrase of a long dictation is kept once, in order", () => {
  const merger = createSpeechMerger();
  const said = [];
  // Continuous recogniser: the list grows, resultIndex points at what changed (a recorded sequence).
  said.push(...merger.result([phrase("je voulais", false)], 0));
  said.push(...merger.result([phrase("je voulais juste vérifier le dashboard", true)], 0));
  said.push(...merger.result([phrase("je voulais juste vérifier le dashboard", true), phrase("avant le deploy", false)], 1));
  said.push(...merger.result([phrase("je voulais juste vérifier le dashboard", true), phrase("avant le deploy en production", true)], 1));
  // The same final sent again by the browser is not new text.
  said.push(...merger.result([phrase("je voulais juste vérifier le dashboard", true), phrase("avant le deploy en production", true)], 0));
  assert.deepEqual(said, ["je voulais juste vérifier le dashboard", "avant le deploy en production"]);
});

test("words still being heard when the recogniser ends are handed over, not lost", () => {
  const merger = createSpeechMerger();
  merger.result([phrase("première phrase", true), phrase("et la suite que je disais encore", false)], 0);
  assert.deepEqual(merger.flush(), ["et la suite que je disais encore"]);
  assert.deepEqual(merger.flush(), []);
});

test("a restarted recognition starts its list from zero without losing the new phrases", () => {
  const merger = createSpeechMerger();
  assert.deepEqual(merger.result([phrase("avant le redémarrage", true)], 0), ["avant le redémarrage"]);
  merger.restart();
  assert.deepEqual(merger.result([phrase("après le redémarrage", true)], 0), ["après le redémarrage"]);
});
