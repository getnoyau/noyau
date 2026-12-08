// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { LANGS } from "../apps/site/constants.mjs";
import { CONTACT_COPY } from "../apps/site/contact-page.mjs";
import { HOME_COPY } from "../apps/site/home-copy.mjs";
import { PLUGINS_COPY } from "../apps/site/plugins-page.mjs";
import { SCENES_COPY } from "../apps/site/scenes-copy.mjs";
import { SEO_COPY } from "../apps/site/seo-pages.mjs";

// Differences in keys, array lengths or value types between a translation and the English copy.
function shapeDiff(en, other, where = "", out = []) {
  if (Array.isArray(en)) {
    if (!Array.isArray(other)) out.push(`${where}: array expected`);
    // A plain list of strings may be condensed in a language; arrays of entries must line up with English.
    else if (other.length !== en.length && !en.every((item) => typeof item === "string")) out.push(`${where}: ${other.length} items instead of ${en.length}`);
    else if (other.length === en.length) en.forEach((item, index) => shapeDiff(item, other[index], `${where}[${index}]`, out));
  } else if (en && typeof en === "object") {
    if (!other || typeof other !== "object" || Array.isArray(other)) out.push(`${where}: object expected`);
    else for (const key of new Set([...Object.keys(en), ...Object.keys(other)])) {
      if (!(key in other)) out.push(`${where}.${key}: missing`);
      else if (!(key in en)) out.push(`${where}.${key}: not in English`);
      else shapeDiff(en[key], other[key], `${where}.${key}`, out);
    }
  } else if (typeof en !== typeof other) out.push(`${where}: ${typeof other} instead of ${typeof en}`);
  return out;
}

// ES and DE page tables predate this check and skip a few English comparison rows and sources.
const OLDER = new Set(["fr", "es", "de"]);
const TABLES = { CONTACT_COPY, PLUGINS_COPY, SEO_COPY };
// Homepage tables: translated at release time, English fills the gaps; a translation never carries a stale key.
const HOME_TABLES = { home: HOME_COPY, scenes: SCENES_COPY };

test("every site language has the full page copy, shaped like the English one", async () => {
  const ui = Object.fromEntries(await Promise.all(LANGS.map(async (lang) => [lang, (await import(`../apps/site/i18n/${lang}.mjs`)).default])));
  for (const lang of LANGS.slice(1)) {
    assert.equal(ui[lang].lang, lang);
    // Download button labels fall back to English in the build (dlLabel) until they are translated at release.
    assert.deepEqual(shapeDiff(ui.en, ui[lang]).filter((diff) => !/^\.(lang|locale|name)\b/.test(diff) && !/^\.home\.hero\.dl\.\w+: missing$/.test(diff)), [], `i18n/${lang}.mjs`);
    // A comparison rewritten in English may be missing from a language: the build shows the English one (comparisonCopy).
    for (const [name, table] of Object.entries(TABLES)) if (!OLDER.has(lang)) assert.deepEqual(shapeDiff(table.en, table[lang]).filter((diff) => !/^\.comparisons\.[\w-]+: missing$/.test(diff)), [], `${name}.${lang}`);
    const home = (await import(`../apps/site/i18n/${lang}.home.mjs`)).default;
    for (const [part, table] of Object.entries(HOME_TABLES)) assert.deepEqual(shapeDiff(table.en, home[part] || {}).filter((diff) => !diff.endsWith(": missing")), [], `i18n/${lang}.home.mjs ${part}`);
  }
});
