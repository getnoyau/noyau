// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from "react";
import { tr } from "../i18n.js";
import { stopSpeaking } from "./voice-speech.js";

// What the assistant is doing or said, shown as a card. Kept outside the views: going to another page by voice must not lose it.
let current = null;
let timer = null;
const listeners = new Set();
const emit = () => { for (const listener of listeners) listener(); };
// An answer stays long enough to read; a thinking state that never ends (lost event) goes away on its own.
const LIFE_MS = { thinking: 30_000, answer: 90_000 };

// What the card says and reads aloud. A page that did not follow, or a model without room, is told as it is.
export function answerText({ text = "", failed = false, busy = null, opened = null }) {
  if (busy) return busy.minutes ? tr("voice.busyMinutes", busy.minutes) : tr("voice.busy");
  if (failed) return tr("voice.couldNotDoThat");
  if (!opened || opened.confirmed) return text;
  const note = opened.showing ? tr("voice.openedOther", opened.in, opened.showing, opened.title) : tr("voice.openedUnconfirmed", opened.in, opened.title);
  return text ? `${text}\n${note}` : note;
}

export const voiceAnswer = () => current;
export function setVoiceAnswer(next) {
  clearTimeout(timer);
  current = next;
  if (next) timer = setTimeout(() => setVoiceAnswer(null), LIFE_MS[next.state] || 60_000);
  emit();
}
export const clearVoiceAnswer = (id) => { if (!id || current?.id === id) { if (current?.state === "answer") stopSpeaking(); setVoiceAnswer(null); } };
export const useVoiceAnswer = () => useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, voiceAnswer);
