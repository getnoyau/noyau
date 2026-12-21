// SPDX-License-Identifier: AGPL-3.0-only
import { LANGUAGE, LANGUAGES } from "./i18n.js";

const STORAGE_KEY = "noyau:dictation-lang";
const IDS = LANGUAGES.map((language) => language.id);

export function chosenDictationLanguage() {
  try { const stored = localStorage.getItem(STORAGE_KEY); return IDS.includes(stored) ? stored : ""; } catch { return ""; }
}

export function chooseDictationLanguage(id) {
  try { if (IDS.includes(id)) localStorage.setItem(STORAGE_KEY, id); else localStorage.removeItem(STORAGE_KEY); } catch { /* storage blocked: automatic */ }
}

// Languages the person may be speaking, best first: their choice, then the browser's, then the interface's.
// The interface is often in English for people who speak another language, so it comes last.
// The interface language counts first when the person set it themselves (explicitUi): it is the one they think in.
export function spokenLanguages({ chosen = "", explicitUi = "", preferred = [], ui = "en" } = {}) {
  const tags = [chosen, explicitUi, ...preferred, ui].map((tag) => String(tag || "").toLowerCase().split("-")[0]);
  return [...new Set(tags.filter((id) => IDS.includes(id)))];
}

const explicitInterface = () => { try { return localStorage.getItem("noyau:lang") || ""; } catch { return ""; } };
const current = () => spokenLanguages({ chosen: chosenDictationLanguage(), explicitUi: explicitInterface(), preferred: navigator.languages?.length ? navigator.languages : [navigator.language], ui: LANGUAGE });

// Spoken commands only exist in French (apps/server/voice-commands.js), whatever language the person dictates in.
export const COMMAND_LANGUAGE = "fr";

// Sent to the server, which takes the first one it has a model for.
export const dictationLanguages = () => current().join(",");
export const dictationLocale = () => LANGUAGES.find((language) => language.id === current()[0]).locale;
