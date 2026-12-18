// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { missingLanguages, releaseNotes } from "./release-notes.mjs";

const changelog = [{ from: "1.2.3", to: "1.2.3", en: { title: "Faster boards", items: ["Cards load at once."] } }];

test("release notes open with installer links before the changes", () => {
  const notes = releaseNotes("1.2.3", changelog);
  assert.ok(notes.startsWith("## Download"));
  assert.ok(notes.indexOf("## Download") < notes.indexOf("## Faster boards"));
  assert.match(notes, /releases\/download\/v1\.2\.3\/Noyau-1\.2\.3-setup-x64\.exe/);
  assert.match(notes, /Noyau-1\.2\.3-mac-arm64\.dmg/);
  assert.match(notes, /latest\*\.yml/);
  assert.equal(releaseNotes("9.9.9", changelog), null);
});

test("an entry still in English only is not ready for a release", () => {
  assert.deepEqual(missingLanguages("1.2.3", changelog), ["fr", "es", "de"]);
  const text = changelog[0].en;
  assert.deepEqual(missingLanguages("1.2.3", [{ ...changelog[0], fr: text, es: text, de: { title: "x", items: [] } }]), ["de"]);
});
