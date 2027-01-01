// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { missingLanguages } from "./release-notes.mjs";

const changelog = [{ from: "1.2.3", to: "1.2.3", en: { title: "Faster boards", items: ["Cards load at once."] } }];

test("an entry still in English only is not ready for a release", () => {
  assert.deepEqual(missingLanguages("1.2.3", changelog), ["fr", "es", "de"]);
  const text = changelog[0].en;
  assert.deepEqual(missingLanguages("1.2.3", [{ ...changelog[0], fr: text, es: text, de: { title: "x", items: [] } }]), ["de"]);
});
