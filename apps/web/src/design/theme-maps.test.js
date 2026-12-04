// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// Une couleur --c-* utilisée sans être déclarée dans styles.css échappe aux thèmes : elle garde sa valeur sombre en thème clair (texte illisible).
const src = path.resolve(import.meta.dirname, "..");
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? files(path.join(dir, entry.name)) : /\.(css|jsx?)$/.test(entry.name) ? [path.join(dir, entry.name)] : []);
const declared = (file) => new Set([...fs.readFileSync(path.join(src, file), "utf8").matchAll(/^\s*--(c-[0-9a-f]{6}(?:-[0-9a-f]{2})?):/gim)].map((match) => match[1]));

test("chaque couleur --c-* utilisée est déclarée et remappée dans les thèmes sombre et clair", () => {
  const used = new Set(files(src).flatMap((file) => [...fs.readFileSync(file, "utf8").matchAll(/var\(--(c-[0-9a-f]{6}(?:-[0-9a-f]{2})?)\b/gi)].map((match) => match[1])));
  for (const file of ["styles.css", "design/theme-light.css", "design/theme-neutral.css"]) {
    const missing = [...used].filter((name) => !declared(file).has(name));
    assert.deepEqual(missing, [], `${file} : à déclarer dans styles.css puis node scripts/design/gen-theme-maps.mjs`);
  }
});
