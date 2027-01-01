// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import test from "node:test";
import { promisify } from "node:util";
import { detectLanguage } from "../apps/web/src/i18n.js";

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

test("language: saved choice, then the first known browser language, then English", () => {
  assert.equal(detectLanguage("de", ["fr-FR"]), "de");
  assert.equal(detectLanguage(null, ["es-MX", "en-US"]), "es");
  assert.equal(detectLanguage("xx", ["pt-BR", "de-AT"]), "de");
  assert.equal(detectLanguage(null, ["pt-BR"]), "en");
  assert.equal(detectLanguage(null, []), "en");
});
