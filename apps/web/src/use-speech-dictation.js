// SPDX-License-Identifier: AGPL-3.0-only
import { useRef, useState } from "react";
import { LOCALE } from "./i18n.js";

export const speechRecognition = () => (typeof window !== "undefined" ? window.SpeechRecognition || window.webkitSpeechRecognition : null);
const SPEECH_LANG = { en: "en-US", es: "es-ES", de: "de-DE", fr: "fr-FR" };

// One browser dictation at a time: each recognized phrase is handed to onText, onEnd runs when the mic closes.
export function useSpeechDictation(onText, { onEnd } = {}) {
  const [dictating, setDictating] = useState(false);
  const recognizer = useRef(null);
  const supported = Boolean(speechRecognition());
  function start() {
    const SR = speechRecognition();
    if (!SR || dictating) return false;
    const rec = new SR();
    rec.lang = SPEECH_LANG[LOCALE] || "fr-FR";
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
