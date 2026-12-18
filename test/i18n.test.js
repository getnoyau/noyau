// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { LANGUAGES, detectLanguage, isSingular, tr } from "../apps/web/src/i18n.js";

const table = async (lang) => JSON.parse(await fs.readFile(new URL(`../apps/web/src/locales/${lang}.json`, import.meta.url), "utf8"));

test("every tr() key exists in English, French, Spanish and German", async () => {
  const { stdout } = await promisify(execFile)(process.execPath, ["scripts/i18n-check.mjs"]).catch((error) => error);
  assert.equal(stdout.trim(), "");
});

test("translations use only the placeholders of the English text", async () => {
  const en = await table("en");
  for (const lang of ["fr", "es", "de"]) {
    for (const [key, value] of Object.entries(await table(lang))) {
      for (const placeholder of value.match(/\{\w+\}/g) || []) assert.ok(en[key].includes(placeholder), `${lang}: ${key} -> ${value}`);
    }
  }
});

test("French, Spanish and German tables carry only English keys (missing ones fall back to English until the release)", async () => {
  const en = await table("en");
  for (const lang of ["fr", "es", "de"]) for (const key of Object.keys(await table(lang))) assert.ok(Object.hasOwn(en, key), `${lang}: ${key}`);
});

test("tr: French table under Node, English text from the server, then the key itself", async () => {
  const [en, fr] = [await table("en"), await table("fr")];
  assert.equal(tr("app.startingBoot"), fr["app.startingBoot"]);
  assert.equal(tr(en["api.agentNotFound"]), fr["api.agentNotFound"]);
  assert.equal(tr("api.agentNotFound"), fr["api.agentNotFound"]);
  assert.equal(tr("Not a known key"), "Not a known key");
  assert.equal(tr("Missing {0}", "x"), "Missing x");
  assert.equal(tr("Hello {name}, {0}", { name: "Ada" }), "Hello Ada, {0}");
});

test("the build writes the English text of missing keys into each table, and leaves English alone", async () => {
  const { completeLanguageTables } = await import("../vite.config.js");
  const plugin = completeLanguageTables();
  const locale = (name) => fileURLToPath(new URL(`../apps/web/src/locales/${name}.json`, import.meta.url));
  const transform = (name, code) => plugin.transform.call({ addWatchFile() {} }, code, locale(name));
  const en = await table("en");
  const complete = JSON.parse(transform("fr", JSON.stringify({ "app.startingBoot": "Démarrage" })).code);
  assert.equal(complete["app.startingBoot"], "Démarrage");
  assert.equal(complete["api.agentNotFound"], en["api.agentNotFound"]);
  // English texts written in the code are translated before the English table arrives.
  const written = Object.entries(complete["@english"]);
  assert.ok(written.length > 0);
  for (const [text, key] of written.slice(0, 50)) assert.equal(en[key], text);
  assert.equal(transform("en", "{}"), null);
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
