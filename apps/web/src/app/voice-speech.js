// SPDX-License-Identifier: AGPL-3.0-only
import { LOCALE } from "../i18n.js";

// Answers read aloud by the browser's own speech synthesis: a choice of this device, off by default, nothing leaves it.
const KEY = "noyau:voice-speak-answers";

// Told when reading starts and ends, so the microphone can pause (apps/web/src/app/hooks/use-voice.js).
let listener = () => {};
export const onSpeakingChange = (next) => { listener = next || (() => {}); };

export const canSpeak = () => typeof speechSynthesis !== "undefined" && typeof SpeechSynthesisUtterance !== "undefined";
export const speakingOn = () => { try { return localStorage.getItem(KEY) === "1"; } catch { return false; } };
export function setSpeaking(on) {
  try { localStorage.setItem(KEY, on ? "1" : "0"); } catch { /* private mode: stays off */ }
  if (!on) stopSpeaking();
}

export function stopSpeaking() {
  if (canSpeak()) speechSynthesis.cancel();
  listener(false);
}

// Reads the text when this device turned it on; a new answer replaces the one being read.
export function speakAnswer(text) {
  if (!canSpeak() || !speakingOn() || !String(text || "").trim()) return false;
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(String(text));
  utterance.lang = LOCALE;
  utterance.onstart = () => listener(true);
  utterance.onend = () => listener(false);
  utterance.onerror = () => listener(false);
  speechSynthesis.speak(utterance);
  return true;
}
