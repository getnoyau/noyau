// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { configRoutes } from "../../../server/routes/config.js";
import { setStopKeyName, stopKeyName } from "./stop-keys.js";

const locale = (lang) => JSON.parse(fs.readFileSync(new URL(`../locales/${lang}.json`, import.meta.url), "utf8"));

test("no screen control text names Alt for every computer: the key name comes from the computer", () => {
  for (const lang of ["en", "fr", "es", "de"]) {
    for (const [key, text] of Object.entries(locale(lang))) {
      if (/^(screenControl|comments\.check)/.test(key)) assert.doesNotMatch(text, /(Ctrl|Strg)\+Alt\+/, `${lang} ${key}`);
    }
    assert.match(locale(lang)["screenControl.stopHint"], /(Ctrl|Strg)\+\{0\}\+/, lang);
    // Changed in English since the last release: the other languages get it back at the next one.
    assert.doesNotMatch(locale(lang)["screenControl.warning"] ?? "", /signed-in Chrome|angemeldeten Chrome|propre Chrome|propio Chrome/, lang);
  }
  assert.match(locale("en")["screenControl.warning"], /signed-in browser/);
  setStopKeyName("Option");
  assert.equal(stopKeyName(), "Option");
  setStopKeyName(undefined);
  assert.equal(stopKeyName(), "Alt");
});

test("the server says what the key is called on the computer it runs on", () => {
  const reply = (platform) => {
    const router = configRoutes({ featureStore: { get: () => null }, profileModules: () => ({}), store: { all: () => ({}) }, workspaceRoot: "/w", platform });
    let body;
    router.stack.find((layer) => layer.route?.path === "/api/config" && layer.route.methods.get).route.stack.at(-1).handle({}, { json: (value) => { body = value; } });
    return body.stopKeyName;
  };
  assert.equal(reply("darwin"), "Option");
  assert.equal(reply("linux"), "Alt");
  assert.equal(reply("win32"), "Alt");
});
