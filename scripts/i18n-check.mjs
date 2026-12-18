// SPDX-License-Identifier: AGPL-3.0-only
// Checks the keyed translations: node scripts/i18n-check.mjs [--release]
// en.json is the reference; fr, es and de carry only its keys, with no invented placeholder (a missing one falls back to English).
// --release also requires every English key in fr, es and de: translations are done once per main release, not per commit.
// and every literal key passed to tr(), trKey(), trCount() or trPlural() in apps/web/src/ and packages/shared/ exists,
// as does every string that reaches them through a variable or a label table (scripts/i18n-indirect.mjs).
import fs from "node:fs";
import path from "node:path";
import { createMessageKey, englishKeys } from "../packages/shared/message-keys.js";
import { findIndirectTexts } from "./i18n-indirect.mjs";
import { isUntranslated } from "./untranslated-words.mjs";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const LANGS = ["fr", "es", "de"];
const release = process.argv.includes("--release");
const read = (name) => JSON.parse(fs.readFileSync(path.join(root, `apps/web/src/locales/${name}.json`), "utf8"));
const en = read("en");
const tables = Object.fromEntries(LANGS.map((lang) => [lang, read(lang)]));
const problems = new Set();
const KEY = /^[a-z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9]+)+$/;
const placeholders = (text) => new Set(text.match(/\{\w+\}/g) || []);

for (const [key, value] of Object.entries(en)) {
  if (!KEY.test(key)) problems.add(`en.json: ${key} is not a namespaced key`);
  if (typeof value !== "string" || !value) problems.add(`en.json: ${key} has no text`);
}
for (const lang of LANGS) {
  for (const [key, value] of Object.entries(tables[lang])) {
    if (!Object.hasOwn(en, key)) { problems.add(`${lang}.json: ${key} missing from en.json`); continue; }
    if (typeof value !== "string" || !value) { problems.add(`${lang}.json: ${key} has no text`); continue; }
    const known = placeholders(en[key]);
    for (const placeholder of placeholders(value)) if (!known.has(placeholder)) problems.add(`${lang}.json: ${key} invents ${placeholder}`);
  }
  if (release) for (const key of Object.keys(en)) if (!Object.hasOwn(tables[lang], key)) problems.add(`${lang}.json: ${key} missing`);
}

const QUOTED = String.raw`"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'`;
const SINGLE = new RegExp(String.raw`\b(?:tr|trKey)\(\s*(${QUOTED})`, "g");
const PAIR = new RegExp(String.raw`\btr(?:Count|Plural)\((?:[^"'()]|\((?:[^()]|\([^()]*\))*\))*?,\s*(${QUOTED})\s*,\s*(${QUOTED})`, "g");
const unquote = (raw) => JSON.parse(raw[0] === '"' ? raw : `"${raw.slice(1, -1).replace(/\\'/g, "'").replace(/"/g, '\\"')}"`);
const files = ["apps/web/src", "packages/shared"].flatMap((dir) => fs.readdirSync(path.join(root, dir), { recursive: true })
  .filter((file) => /\.(jsx?|mjs)$/.test(file) && !/\.test\./.test(file) && !file.startsWith("locales")).map((file) => path.join(dir, file)));
const english = englishKeys(en);
const messageKey = createMessageKey(en);
// tr() also takes the English text itself, or a sentence matching a catalog template.
const isCatalogText = (text) => Object.hasOwn(en, text) || english.has(text) || Boolean(messageKey(text)) || isUntranslated(text);
for (const file of files) {
  const source = fs.readFileSync(path.join(root, file), "utf8");
  if (!file.startsWith(path.join("apps/web/src/demo"))) for (const line of findIndirectTexts(source, file, isCatalogText)) problems.add(line);
  const keys = [...source.matchAll(SINGLE)].map((match) => match[1]).concat([...source.matchAll(PAIR)].flatMap((match) => [match[1], match[2]]));
  for (const raw of keys) {
    const key = unquote(raw);
    if (!Object.hasOwn(en, key)) problems.add(`${file}: ${key} missing from en.json`);
  }
}
if (fs.existsSync(path.join(root, "apps/web/src/locales/legacy-french.json"))) problems.add("apps/web/src/locales/legacy-french.json must not come back: send keys instead");

for (const line of problems) console.log(line);
process.exitCode = problems.size ? 1 : 0;
