// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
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

// A part of a language table as Vite serves it.
async function tablePart(command, language, part) {
  const { completeLanguageTables } = await import("../vite.config.js");
  const plugin = completeLanguageTables();
  plugin.configResolved({ command });
  const id = plugin.resolveId(`./locales/${language}.json?${part}`);
  const { code } = plugin.load.call({ addWatchFile() {} }, id);
  return JSON.parse(JSON.parse(code.slice("export default JSON.parse(".length, -2)));
}

test("each table holds the English text of its missing keys, and the keys of the English texts written in the code", async () => {
  const [en, de] = [await table("en"), await table("de")];
  const complete = await tablePart("serve", "de", "first");
  for (const key of Object.keys(en)) assert.equal(complete[key], de[key] ?? en[key], key);
  // English texts written in the code are translated before the English table arrives.
  const written = Object.entries(complete["@english"]);
  assert.ok(written.length > 0);
  for (const [text, key] of written.slice(0, 50)) assert.equal(en[key], text);
  assert.deepEqual(await tablePart("serve", "de", "rest"), {}, "dev loads whole tables: a test page can start from any module");
});

test("in dev, a language table that is not a file is not opened by the dependency scan", async () => {
  const { completeLanguageTables } = await import("../vite.config.js");
  const plugin = completeLanguageTables();
  plugin.configResolved({ command: "serve" });
  // Vite opens every module whose id ends like a script.
  assert.doesNotMatch(plugin.resolveId("./locales/fr.json?first"), /\.(?:j|t)sx?$|\.mjs$/);
});

test("the build starts with the texts of the first bundle and leaves the others to a second table", async () => {
  const keys = (object) => Object.keys(object).filter((key) => key !== "@english");
  for (const language of ["fr", "en"]) {
    const [first, rest] = [await tablePart("build", language, "first"), await tablePart("build", language, "rest")];
    assert.deepEqual([...keys(first), ...keys(rest)].sort(), Object.keys(await table("en")).sort(), "every text is in one of the two");
    assert.ok(keys(first).length < keys(rest).length / 3);
    // Sign-in and start-up.
    for (const key of ["app.startingBoot", "app.newVersionReady"]) assert.ok(key in first, key);
    assert.ok(!("api.agentNotFound" in first));
  }
});

test("a key built from a prefix in the first bundle brings every key under it", async () => {
  const { firstTexts } = await import("../scripts/first-texts.mjs");
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-first-texts-"));
  try {
    await fs.writeFile(path.join(folder, "main.jsx"), "import \"./card.jsx\";\n");
    await fs.writeFile(path.join(folder, "card.jsx"), "export const title = (kind) => tr(`card.kind.${kind}`);\n");
    const { keys } = firstTexts(path.join(folder, "main.jsx"), { "card.kind.send": "Send", "card.kind.pay": "Pay", "card.other": "Other" }, new Map());
    assert.deepEqual([...keys].sort(), ["card.kind.pay", "card.kind.send"]);
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});

test("a view loaded on demand waits for the second language table", async () => {
  const { waitForTexts } = await import("../scripts/first-texts.mjs");
  const code = waitForTexts('const load = () => import("./view.jsx");\nimport("some-package");', "/src/i18n.js");
  assert.match(code, /__allTexts\(\)\.then\(\(\) => import\("\.\/view\.jsx"\)\)/);
  assert.match(code, /\nimport\("some-package"\)/);
  assert.match(code, /import \{ allTexts as __allTexts \} from "\/src\/i18n\.js"/);
  assert.equal(waitForTexts('import x from "./x.js";', "/src/i18n.js"), null);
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
