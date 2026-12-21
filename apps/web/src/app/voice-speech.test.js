// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";

const spoken = [];
let cancelled = 0;
globalThis.speechSynthesis = { cancel: () => { cancelled += 1; }, speak: (utterance) => spoken.push(utterance) };
globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
const store = new Map();
globalThis.localStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
const { speakAnswer, setSpeaking, speakingOn } = await import("./voice-speech.js");

test("an answer is read only when this device turned it on, and a new one replaces the one being read", () => {
  assert.equal(speakAnswer("Three tasks today."), false);
  assert.equal(spoken.length, 0);
  setSpeaking(true);
  assert.equal(speakingOn(), true);
  assert.equal(speakAnswer("Three tasks today."), true);
  assert.equal(spoken[0].text, "Three tasks today.");
  const before = cancelled;
  speakAnswer("Two reminders.");
  assert.equal(cancelled, before + 1);
  assert.equal(speakAnswer("   "), false);
});

test("turning it off stops what is being read", () => {
  const before = cancelled;
  setSpeaking(false);
  assert.equal(speakingOn(), false);
  assert.equal(cancelled, before + 1);
});
