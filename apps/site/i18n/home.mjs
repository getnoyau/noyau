// SPDX-License-Identifier: AGPL-3.0-only
// Homepage and scene copy of every language but English: <lang>.home.mjs holds { home, scenes }.
// Translations land at release time only; until then any missing key falls back to English, key by key.
const LANGS = ["fr", "es", "de", "it", "pt", "nl", "pl", "ja", "ko", "zh"];
const loaded = await Promise.all(LANGS.map(async (lang) => [lang, (await import(`./${lang}.home.mjs`)).default]));
const isObject = (value) => value && typeof value === "object" && !Array.isArray(value);
// Arrays of entries only replace English when they line up with it.
const merge = (en, other) => {
  if (other === undefined) return en;
  if (isObject(en)) return isObject(other) ? Object.fromEntries(Object.keys(en).map((key) => [key, merge(en[key], other[key])])) : en;
  if (Array.isArray(en)) return Array.isArray(other) && other.length === en.length ? en.map((item, i) => merge(item, other[i])) : en;
  return typeof other === typeof en ? other : en;
};
export const homeI18n = (part, en) => Object.fromEntries(loaded.map(([lang, copy]) => [lang, merge(en, copy[part])]));
