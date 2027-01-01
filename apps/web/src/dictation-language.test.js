// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { spokenLanguages } from "./dictation-language.js";

test("an interface language the person chose comes before the browser's, so French stays French", () => {
  assert.deepEqual(spokenLanguages({ explicitUi: "fr", preferred: ["en-US", "fr"], ui: "fr" }), ["fr", "en"]);
  assert.deepEqual(spokenLanguages({ chosen: "de", explicitUi: "fr", preferred: ["en-US"], ui: "fr" }), ["de", "fr", "en"]);
});
