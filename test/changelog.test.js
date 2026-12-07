// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { CHANGELOG } from "../apps/site/changelog.mjs";
import { releaseNotes } from "../scripts/release-notes.mjs";

const { version } = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const parts = (value) => value.split(".").map(Number);
const newer = (a, b) => { const [x, y] = [parts(a), parts(b)]; for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };

test("every release has its changelog entry: the newest one ends at package.json's version", () => {
  assert.equal(CHANGELOG[0]?.to, version, `Add an entry ending at ${version} at the top of apps/site/changelog.mjs (en, fr, es, de).`);
  assert.match(releaseNotes(version), /^## Download\n[\s\S]*\n## .+\n\n- /);
  assert.equal(releaseNotes("0.0.0"), null);
});

test("changelog entries are complete in every language and ordered newest first", () => {
  CHANGELOG.forEach((entry, index) => {
    assert.ok(!newer(entry.from, entry.to), `${entry.from} → ${entry.to}`);
    if (index) assert.ok(newer(CHANGELOG[index - 1].from, entry.to), `${CHANGELOG[index - 1].from} must follow ${entry.to}`);
    // Older entries predate the Spanish and German site (it falls back to English): new ones carry all four.
    for (const lang of index ? ["en", "fr", ...["es", "de"].filter((code) => entry[code])] : ["en", "fr", "es", "de"]) {
      assert.ok(entry[lang]?.title && entry[lang].items.length, `${entry.to} ${lang}`);
      assert.equal(entry[lang].items.length, entry.en.items.length, `${entry.to} ${lang} item count`);
    }
  });
});
