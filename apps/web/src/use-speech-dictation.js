// SPDX-License-Identifier: AGPL-3.0-only
import { useRef, useState } from "react";
import { dictationLocale } from "./dictation-language.js";

export const speechRecognition = () => (typeof window !== "undefined" ? window.SpeechRecognition || window.webkitSpeechRecognition : null);

// One browser dictation at a time: each recognized phrase is handed to onText, onEnd runs when the mic closes.
export function useSpeechDictation(onText, { onEnd } = {}) {
  const [dictating, setDictating] = useState(false);
  const recognizer = useRef(null);
  const supported = Boolean(speechRecognition());
  function start() {
    const SR = speechRecognition();
    if (!SR || dictating) return false;
    const rec = new SR();
    rec.lang = dictationLocale();
    rec.interimResults = false;
    rec.onresult = (result) => { const said = result.results?.[0]?.[0]?.transcript || ""; if (said) onText(said); };
    rec.onerror = () => setDictating(false);
    rec.onend = () => { setDictating(false); recognizer.current = null; onEnd?.(); };
    recognizer.current = rec;
    setDictating(true);
    rec.start();
    return true;
  }
  const stop = () => recognizer.current?.stop();
  return { supported, dictating, start, stop };
}
