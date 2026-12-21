// SPDX-License-Identifier: AGPL-3.0-only
import { useRef, useState } from "react";
import { dictationLocale } from "./dictation-language.js";
import { createSpeechMerger } from "./speech-merge.js";

export const speechRecognition = () => (typeof window !== "undefined" ? window.SpeechRecognition || window.webkitSpeechRecognition : null);

// Errors after which listening again is pointless: the microphone is refused or there is no recogniser.
const FATAL_ERRORS = new Set(["not-allowed", "service-not-allowed", "language-not-supported", "audio-capture"]);

// One browser dictation at a time: each recognized phrase is handed to onText, onEnd runs when the mic closes.
// It listens until the person stops it: the browser closes a session at each long pause or after about a minute,
// and a new one starts at once, so nothing said in between is lost.
export function useSpeechDictation(onText, { onEnd } = {}) {
  const [dictating, setDictating] = useState(false);
  const recognizer = useRef(null);
  const wanted = useRef(false);
  const handler = useRef(onText);
  handler.current = onText;
  const supported = Boolean(speechRecognition());
  function start() {
    const SR = speechRecognition();
    if (!SR || dictating) return false;
    const merger = createSpeechMerger();
    const say = (texts) => { for (const text of texts) handler.current(text); };
    // The language the person set or speaks, pinned: never left to the browser's guess, which may translate into another one.
    const lang = dictationLocale();
    const listen = () => {
      const rec = new SR();
      rec.lang = lang;
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (event) => say(merger.result(event.results, event.resultIndex));
      rec.onerror = (event) => { if (FATAL_ERRORS.has(event?.error)) wanted.current = false; };
      rec.onend = () => {
        say(merger.flush());
        if (wanted.current && recognizer.current === rec) {
          merger.restart();
          try { listen(); return; } catch { /* cannot restart: the dictation ends */ }
        }
        wanted.current = false;
        recognizer.current = null;
        setDictating(false);
        onEnd?.();
      };
      recognizer.current = rec;
      rec.start();
    };
    wanted.current = true;
    setDictating(true);
    try { listen(); } catch { wanted.current = false; setDictating(false); return false; }
    return true;
  }
  const stop = () => { wanted.current = false; recognizer.current?.stop(); };
  return { supported, dictating, start, stop };
}
