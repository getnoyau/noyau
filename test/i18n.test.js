// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import test from "node:test";
import { promisify } from "node:util";
import { LANGUAGES, detectLanguage, isSingular } from "../src/i18n.js";

const table = async (lang) => JSON.parse(await fs.readFile(new URL(`../src/locales/${lang}.json`, import.meta.url), "utf8"));

test("every tr() text has an English, Spanish and German translation", async () => {
  const { stdout } = await promisify(execFile)(process.execPath, ["scripts/i18n-check.mjs"]).catch((error) => error);
  assert.equal(stdout.trim(), "");
});

test("translations never invent placeholders", async () => {
  for (const lang of ["en", "es", "de"]) {
    for (const [key, value] of Object.entries(await table(lang))) {
      for (const placeholder of value.match(/\{\d+\}/g) || []) assert.ok(key.includes(placeholder), `${lang}: ${key} -> ${value}`);
    }
  }
});

test("Spanish and German tables cover exactly the English keys", async () => {
  const en = Object.keys(await table("en")).sort();
  for (const lang of ["es", "de"]) assert.deepEqual(Object.keys(await table(lang)).sort(), en, lang);
});

test("four languages under their native names", () => {
  assert.deepEqual(LANGUAGES.map(({ id, label, locale }) => [id, label, locale]), [["fr", "Français", "fr-FR"], ["en", "English", "en-US"], ["es", "Español", "es-ES"], ["de", "Deutsch", "de-DE"]]);
});

test("language: saved choice, then the first known browser language, then English", () => {
  assert.equal(detectLanguage("de", ["fr-FR"]), "de");
  assert.equal(detectLanguage(null, ["es-MX", "en-US"]), "es");
  assert.equal(detectLanguage("xx", ["pt-BR", "de-AT"]), "de");
  assert.equal(detectLanguage(null, ["pt-BR"]), "en");
  assert.equal(detectLanguage(null, []), "en");
});

test("language: the site's ?lang= wins, and the public demo defaults to English over the browser", () => {
  assert.equal(detectLanguage("fr", ["fr-FR"], { asked: "de" }), "de");
  assert.equal(detectLanguage(null, ["fr-FR"], { fallback: "en" }), "en");
  assert.equal(detectLanguage("es", ["fr-FR"], { fallback: "en" }), "es");
  assert.equal(detectLanguage(null, ["fr-FR"], { asked: "xx", fallback: "en" }), "en");
});

test("plural: French keeps the singular for 0 and 1, the others only for 1", () => {
  assert.equal(isSingular(0, "fr"), true);
  assert.equal(isSingular(1, "fr"), true);
  assert.equal(isSingular(2, "fr"), false);
  for (const lang of ["en", "es", "de"]) {
    assert.equal(isSingular(0, lang), false, lang);
    assert.equal(isSingular(1, lang), true, lang);
    assert.equal(isSingular(2, lang), false, lang);
  }
});
