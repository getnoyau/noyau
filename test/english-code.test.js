// SPDX-License-Identifier: AGPL-3.0-only
// Code text is English: comments, test titles and CI step names. User-facing translations live in the i18n files.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const CODE = /\.(c?js|mjs|jsx|tsx?|css|sh|ya?ml|ps1|py|swift|kt|java|html|bat|nsh|toml)$/;
const TRANSLATIONS = ["apps/site/i18n/", "apps/web/src/i18n/", "apps/site/changelog.mjs", "apps/site/seo-pages.mjs", "docs/"];
const ACCENT = /[àâçéèêëîïôûùüœ]/i;
const WORDS = /\b(de|du|des|le|la|les|une|et|ou|par|pour|avec|sans|sur|dans|est|sont|pas|ne|que|qui|quand|puis|au|aux|cette|ces|il|elle|ils|ses|leur|mais|donc|comme|tout|tous|toute|toutes|plus|aussi|encore|seul|seule|chaque|après|avant|depuis|vers|entre|sous|lorsque|si|en)\b/gi;
// Lists of language codes ("fr, es and de") are not French prose.
const LANGS = /\b(?:en|fr|es|de)(?:\W+(?:and\s+)?(?:en|fr|es|de)\b)+/gi;
const TITLE = /\b(?:test|it|describe|suite)(?:\.\w+)?\(\s*(["'`])(.*?)\1/g;
const COMMENT = /(?:\/\/|\/\*|<!--|^\s*\*|^\s*#|^\s*rem\b|^\s*::)\s*(.*)/i;
const STEP = /^\s*-?\s*name:\s*(.*)/;
// Double-quoted and template strings are data (URLs, fixtures, demo text), not comments.
const STRINGS = /"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g;

// Quoted text may name a real French UI label; only the prose around it counts.
const isFrench = (text) => {
  const prose = text.replace(/(["'`«]).*?(["'`»])/g, "").replace(LANGS, "");
  return ACCENT.test(prose) || new Set((prose.match(WORDS) || []).map((word) => word.toLowerCase())).size >= 2;
};

function trackedFiles() {
  try { return execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" }).split("\n"); } catch { return []; }
}

test("comments, test titles and CI step names are written in English", (t) => {
  const files = trackedFiles().filter((f) => CODE.test(f) && !TRANSLATIONS.some((p) => f.startsWith(p)) && fs.existsSync(path.join(root, f)));
  if (!files.length) return t.skip("not a git checkout");
  const found = [];
  for (const file of files) {
    const lines = fs.readFileSync(path.join(root, file), "utf8").split("\n");
    lines.forEach((line, index) => {
      const titles = [...line.matchAll(TITLE)].map((m) => m[2]);
      const step = /\.ya?ml$/.test(file) ? line.match(STEP)?.[1] : null;
      const comment = line.replace(STRINGS, '""').match(COMMENT)?.[1];
      if ([...titles, step, comment].some((text) => text && isFrench(text))) found.push(`${file}:${index + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
  assert.deepEqual(found, []);
});
