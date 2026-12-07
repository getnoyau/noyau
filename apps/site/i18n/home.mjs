// SPDX-License-Identifier: AGPL-3.0-only
// Homepage and scene copy of every language but English: <lang>.home.mjs holds { home, scenes }.
const LANGS = ["fr", "es", "de", "it", "pt", "nl", "pl", "ja", "ko", "zh"];
const loaded = await Promise.all(LANGS.map(async (lang) => [lang, (await import(`./${lang}.home.mjs`)).default]));
export const homeI18n = (part) => Object.fromEntries(loaded.map(([lang, copy]) => [lang, copy[part]]));
