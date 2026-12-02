// SPDX-License-Identifier: AGPL-3.0-only
// Liste les textes tr("..."), trKey("...") et trCount(n, "...", "...") sans traduction en anglais, espagnol ou allemand,
// puis les écarts entre les tables (clé absente ou en trop, placeholder inventé) : node scripts/i18n-check.mjs
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const LANGS = ["en", "es", "de"];
const tables = Object.fromEntries(LANGS.map((lang) => [lang, JSON.parse(fs.readFileSync(path.join(root, `src/locales/${lang}.json`), "utf8"))]));
const problems = new Set();
const check = (file, key) => {
  const absent = LANGS.filter((lang) => !(key in tables[lang]));
  if (absent.length) problems.add(`${file}: ${key} [${absent.join(", ")}]`);
};
// Tous les sous-dossiers de src (shell, guide, threads…), sauf les traductions et les tests.
// shared/ aussi : certains modules (git-feedback) y sont traduits par le client.
const files = ["src", "shared"].flatMap((dir) => fs.readdirSync(path.join(root, dir), { recursive: true })
  .filter((file) => /\.(jsx?|mjs)$/.test(file) && !/\.test\./.test(file) && !file.startsWith("locales")).map((file) => path.join(dir, file)));
for (const file of files) {
  const source = fs.readFileSync(path.join(root, file), "utf8");
  for (const match of source.matchAll(/\b(?:tr|trKey)\(("(?:[^"\\]|\\.)*")/g)) check(file, JSON.parse(match[1]));
  // trCount(n, "singulier", "pluriel", …) et trPlural : les deux formes.
  const quoted = '"(?:[^"\\\\]|\\\\.)*"';
  for (const match of source.matchAll(new RegExp(`\\btr(?:Count|Plural)\\((?:[^"()]|\\([^()]*\\))*?,\\s*(${quoted})\\s*,\\s*(${quoted})`, "g"))) {
    for (const raw of [match[1], match[2]]) check(file, JSON.parse(raw));
  }
}
// L'anglais sert de référence : espagnol et allemand ont exactement ses clés, et aucune traduction n'invente de placeholder.
for (const lang of LANGS) {
  for (const [key, value] of Object.entries(tables[lang])) {
    if (typeof value !== "string") problems.add(`${lang}.json: ${key} n'est pas un texte`);
    else for (const placeholder of value.match(/\{\d+\}/g) || []) if (!key.includes(placeholder)) problems.add(`${lang}.json: ${key} invente ${placeholder}`);
    if (lang !== "en" && !(key in tables.en)) problems.add(`${lang}.json: ${key} absent de en.json`);
  }
  if (lang !== "en") for (const key of Object.keys(tables.en)) if (!(key in tables[lang])) problems.add(`${lang}.json: ${key} manquant`);
}
for (const line of problems) console.log(line);
process.exitCode = problems.size ? 1 : 0;
