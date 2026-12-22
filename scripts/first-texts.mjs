// SPDX-License-Identifier: AGPL-3.0-only
// Texts the app needs before its first paint: those written in the modules main.jsx imports statically.
// The build puts them in a small language table and leaves the others in a second one, loaded right after.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const STATIC_IMPORT = /^\s*(?:import|export)\s+(?:[^"';]*?\sfrom\s+)?["'](\.[^"']+)["']/gm;
const KEY_PREFIX = /`([a-z]\w*\.(?:\w+\.)*)\$\{/g;
const LAZY_IMPORT = /\bimport\((["'])(\.[^"']+)\1\)/g;

function staticClosure(entry) {
  const sources = new Map();
  const visit = (file) => {
    if (sources.has(file) || !existsSync(file) || !/\.(jsx?|mjs|json)$/.test(file)) return;
    const source = readFileSync(file, "utf8");
    sources.set(file, source);
    for (const [, target] of source.matchAll(STATIC_IMPORT)) visit(path.resolve(path.dirname(file), target.split("?")[0]));
  };
  visit(entry);
  return [...sources.values()];
}

/** Keys and English texts of the catalog quoted in the first bundle, plus every key built from a prefix there (`a.b.${x}`). */
export function firstTexts(entry, english, keyOfText) {
  const keys = new Set();
  const texts = {};
  for (const source of staticClosure(entry)) {
    for (const [, prefix] of source.matchAll(KEY_PREFIX)) for (const key of Object.keys(english)) if (key.startsWith(prefix)) keys.add(key);
    for (const line of source.split("\n")) {
      for (const quote of ['"', "'", "`"]) {
        for (const part of line.split(quote).slice(1, -1)) {
          const text = part.split("|")[0];
          const key = Object.hasOwn(english, text) ? text : keyOfText.get(text);
          if (!key) continue;
          keys.add(key);
          if (key !== text) texts[text] = key;
        }
      }
    }
  }
  return { keys, texts };
}

/** A view loaded on demand calls tr() as it loads: its import waits for the second table. */
export function waitForTexts(code, i18nPath) {
  let isChanged = false;
  const gated = code.replace(LAZY_IMPORT, (call) => { isChanged = true; return `__allTexts().then(() => ${call})`; });
  return isChanged ? `${gated}\nimport { allTexts as __allTexts } from ${JSON.stringify(i18nPath)};\n` : null;
}
