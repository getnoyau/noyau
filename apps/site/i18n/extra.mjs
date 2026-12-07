// SPDX-License-Identifier: AGPL-3.0-only
// Page copy of the languages added after EN/FR/ES/DE: <lang>.pages.mjs (audiences, reel, plugins, contact,
// social cards) and <lang>.seo.mjs (comparisons, use cases), merged into each page module's copy table.
const EXTRA_LANGS = ["it", "pt", "nl", "pl", "ja", "ko", "zh"];
const load = (suffix) => Promise.all(EXTRA_LANGS.map(async (lang) => [lang, (await import(`./${lang}.${suffix}.mjs`)).default]));
const PAGES = Object.fromEntries(await load("pages"));
export const EXTRA_SEO = Object.fromEntries(await load("seo"));
export const extraPages = (part) => Object.fromEntries(EXTRA_LANGS.map((lang) => [lang, PAGES[lang][part]]));
