// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { spokenLanguages } from "./dictation-language.js";

test("dictation listens in the chosen language, then the browser's, then the interface's", () => {
  assert.deepEqual(spokenLanguages({ preferred: ["fr-FR", "fr", "en-US"], ui: "en" }), ["fr", "en"]);
  assert.deepEqual(spokenLanguages({ chosen: "de", preferred: ["en-GB"], ui: "fr" }), ["de", "en", "fr"]);
  assert.deepEqual(spokenLanguages({ preferred: ["it-IT", undefined], ui: "es" }), ["es"]);
  assert.deepEqual(spokenLanguages(), ["en"]);
});
