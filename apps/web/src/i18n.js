// SPDX-License-Identifier: AGPL-3.0-only
// Texts live under stable keys ("ns.camelKey"): apps/web/src/locales/en.json holds the English source, fr/es/de the same keys translated.
// A key missing from the current table falls back to English, then to the key itself. Vite writes these fallbacks into
// fr/es/de as it serves them, with the keys of the English texts written in the code (CODE_TEXTS): the app starts with
// the texts of its first bundle ("?first"), then loads the others ("?rest") before any view loaded on demand; English
// follows last (messages with values, older data).
import { CODE_TEXTS, createMessageKey, englishKeys } from "../../../packages/shared/message-keys.js";
const STORAGE_KEY = "noyau:lang";
// Native name of each language, like the getnoyau.com picker.
export const LANGUAGES = [
  { id: "fr", label: "Français", locale: "fr-FR" },
  { id: "en", label: "English", locale: "en-US" },
  { id: "es", label: "Español", locale: "es-ES" },
  { id: "de", label: "Deutsch", locale: "de-DE" },
];
const IDS = LANGUAGES.map((language) => language.id);
// Two chunks per language, cut by the build (vite.config.js). public/theme-boot.js preloads the first one from the HTML.
const TABLES = {
  en: { first: () => import("./locales/en.json?first"), rest: () => import("./locales/en.json?rest") },
  fr: { first: () => import("./locales/fr.json?first"), rest: () => import("./locales/fr.json?rest") },
  es: { first: () => import("./locales/es.json?first"), rest: () => import("./locales/es.json?rest") },
  de: { first: () => import("./locales/de.json?first"), rest: () => import("./locales/de.json?rest") },
};
// Node (unit tests) needs import attributes for JSON; the Vite dev server would pass them on to the browser, which then refuses its JS module.
const inNode = Boolean(globalThis.process?.versions?.node);
const loadPart = (language, part) => (inNode
  ? part === "first" ? import(/* @vite-ignore */ `./locales/${language}.json`, { with: { type: "json" } }) : Promise.resolve({ default: {} })
  : TABLES[language][part]()).then((module) => module.default);
const loadFirst = (language) => loadPart(language, "first").catch(() => ({}));
const joined = (first, rest) => ({ ...first, ...rest, [CODE_TEXTS]: { ...first[CODE_TEXTS], ...rest[CODE_TEXTS] } });

// Language from the address (?lang=, site link), else picked on this device, else the browser's first known
// language, else English. The public demo (data-default-lang) ignores the browser.
export function detectLanguage(stored, preferred = [], { asked = null, fallback = null } = {}) {
  if (IDS.includes(asked)) return asked;
  if (IDS.includes(stored)) return stored;
  if (IDS.includes(fallback)) return fallback;
  for (const tag of preferred) {
    const id = String(tag || "").toLowerCase().split("-")[0];
    if (IDS.includes(id)) return id;
  }
  return "en";
}

// ?lang=en-XA (never stored): English, with every catalog text accented, lengthened and bracketed so hardcoded text stands out.
const PSEUDO_LANGUAGE = "en-XA";
export const PSEUDO_LOCALE = typeof window !== "undefined" && new URLSearchParams(location.search).get("lang") === PSEUDO_LANGUAGE;
const PSEUDO_LENGTH_RATIO = 0.35;
const PSEUDO_PLAIN = "abcdefghijklnoprsuwyzABCDEGHIJKLNORSUWYZ";
const PSEUDO_ACCENTED = "àƀçđéƒĝĥîĵķĺñöþŕšûŵýžÀƁÇĐÉĜĤÎĴĶĹÑÖŔŠÛŴÝŽ";
const PSEUDO_ACCENTS = Object.fromEntries([...PSEUDO_PLAIN].map((char, index) => [char, [...PSEUDO_ACCENTED][index]]));

// Pseudo-localized template: letters accented outside {placeholders} and URLs, padded by about a third, between ⟦ ⟧.
export function pseudoLocalize(text) {
  if (!text) return text;
  const accented = text.split(/(\{\w+\}|https?:\/\/\S+)/).map((part, index) => (index % 2 ? part : part.replace(/[a-zA-Z]/g, (char) => PSEUDO_ACCENTS[char] || char))).join("");
  return `⟦${accented}${"~".repeat(Math.ceil(text.length * PSEUDO_LENGTH_RATIO))}⟧`;
}

export function currentLanguage() {
  if (typeof window === "undefined") return "fr";
  if (PSEUDO_LOCALE) return "en";
  let stored = null;
  try { stored = localStorage.getItem(STORAGE_KEY); } catch {}
  const asked = new URLSearchParams(location.search).get("lang");
  // A language picked on getnoyau.com sticks for the rest of the visit.
  if (IDS.includes(asked) && asked !== stored) try { localStorage.setItem(STORAGE_KEY, asked); } catch {}
  return detectLanguage(stored, navigator.languages?.length ? navigator.languages : [navigator.language], { asked, fallback: document.documentElement.dataset.defaultLang || null });
}

export const LANGUAGE = currentLanguage();
export const LOCALE = LANGUAGES.find((language) => language.id === LANGUAGE).locale;
if (typeof document !== "undefined") document.documentElement.lang = LANGUAGE;

let EN = {};
let byEnglish = null;
let keyOfMessage = null;
const setEnglish = ({ [CODE_TEXTS]: _index, ...loaded }) => { EN = loaded; byEnglish = null; keyOfMessage = null; };
// Modules of the first bundle call tr() as they load: their texts are awaited here.
let table = LANGUAGE === "en" ? null : await loadFirst(LANGUAGE);
if (LANGUAGE === "en") setEnglish(await loadFirst("en"));
let restLoading = null;
// Every text of the current language, awaited by each view loaded on demand. Rejects when the download fails, like the
// view's own code, and the next call tries again.
export function allTexts() {
  restLoading ||= loadPart(LANGUAGE, "rest").then((rest) => {
    if (table) table = joined(table, rest);
    else setEnglish({ ...EN, ...rest });
    byEnglish = null;
  }, (error) => { restLoading = null; throw error; });
  return restLoading;
}
const textsSettled = allTexts().catch(() => {});
// Settles once English is there too, for the views that already show a server message.
export const englishReady = LANGUAGE === "en" ? textsSettled : (inNode || !Object.keys(table).length ? Promise.resolve() : textsSettled)
  .then(() => Promise.all([loadFirst("en"), loadPart("en", "rest").catch(() => ({}))]))
  .then(([first, rest]) => setEnglish({ ...first, ...rest }));
if (inNode || (table && !Object.keys(table).length)) await englishReady;
// English text the server still sends or stores (dynamic messages, older data) resolves to its key.
const englishKey = (text) => {
  byEnglish ||= new Map([...Object.entries(table?.[CODE_TEXTS] || {}), ...englishKeys(EN)]);
  // "Text|context" was the old disambiguated form: never show the context.
  return byEnglish.get(text) ?? (text.includes("|") ? byEnglish.get(text.split("|")[0]) ?? text.split("|")[0] : undefined);
};

const fill = (text, values) => {
  if (!values.length) return text;
  // tr(key, { name }) fills {name}; tr(key, a, b) fills {0}, {1}.
  const named = values.length === 1 && values[0] && typeof values[0] === "object" ? values[0] : null;
  return text.replace(/\{(\w+)\}/g, (match, name) => {
    const value = named ? named[name] : /^\d+$/.test(name) ? values[name] : undefined;
    if (value === undefined || value === null) return named || !/^\d+$/.test(name) ? match : "";
    return String(value);
  });
};

export function tr(key, ...values) {
  if (typeof key !== "string") return key;
  if (!Object.hasOwn(EN, key) && !(table && Object.hasOwn(table, key))) {
    const plain = englishKey(key);
    // English built in code (`Access ${host}`): match a catalog template and reuse its parameters.
    const found = plain === undefined && !values.length && /\s/.test(key) ? messageKeyOf(key) : null;
    if (found?.params) return tr(found.messageKey, found.params);
    key = plain ?? found?.messageKey ?? key;
  }
  const known = (table && Object.hasOwn(table, key)) || Object.hasOwn(EN, key);
  const text = table && Object.hasOwn(table, key) ? table[key] : Object.hasOwn(EN, key) ? EN[key] : key;
  // A sentence missing from the catalog stays plain: the pseudo-locale shows it as untranslated.
  return fill(PSEUDO_LOCALE && known ? pseudoLocalize(text) : text, values);
}

// Key and parameters of an English message (demo API errors, same matching as the server middleware).
export function messageKeyOf(message) {
  keyOfMessage ||= createMessageKey(EN);
  return keyOfMessage(message);
}

// English text of a key whatever the language: default translator of modules that take tr as a parameter.
export function trEnglish(key, ...values) {
  if (typeof key !== "string") return key;
  const known = Object.hasOwn(EN, key) ? EN : table || {};
  const text = Object.hasOwn(known, key) ? known[key] : key;
  return fill(PSEUDO_LOCALE && Object.hasOwn(known, key) ? pseudoLocalize(text) : text, values);
}

// Marks a key translated later through tr(variable) (label tables), so i18n-check sees it.
export const trKey = (key) => key;

// Plural rule per language: French keeps the singular for 0 and 1; English, Spanish and German only for 1.
export function isSingular(count, language = LANGUAGE) {
  return language === "fr" ? Math.abs(Number(count)) < 2 : Number(count) === 1;
}

export function trPlural(count, one, many) {
  return tr(isSingular(count) ? one : many);
}

// Same, with the count in {0} and the following values in {1}, {2}… (singular then plural keys).
export function trCount(count, one, many, ...values) {
  return tr(isSingular(count) ? one : many, count, ...values);
}

// Texts are evaluated as modules load: switching language reloads the app.
export function setLanguage(next) {
  if (!IDS.includes(next) || next === LANGUAGE) return;
  try { localStorage.setItem(STORAGE_KEY, next); } catch {}
  // A ?lang= left in the address would override the new choice on reload.
  const url = new URL(window.location.href);
  if (url.searchParams.has("lang")) { url.searchParams.delete("lang"); window.location.replace(url.href); return; }
  window.location.reload();
}
