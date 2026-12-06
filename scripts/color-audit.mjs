// SPDX-License-Identifier: AGPL-3.0-only
// Checks that no new hardcoded hex colors are introduced outside design tokens and theme files.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// +14 in css-split: theme-scoped rules moved from exempt theme files into apps/web/src/views/*.css, no new color.
const MAX_HEX_COLORS = 1066;

const isThemeOrToken = (rel) =>
  rel === "apps/web/src/design/tokens.css" ||
  rel === "apps/web/src/design/themes.css" ||
  /^apps\/web\/src\/(?:design\/)?theme-/.test(rel);

const files = fs
  .globSync("apps/web/src/**/*.css", { cwd: root })
  .map((f) => f.split(path.sep).join("/"))
  .sort()
  .filter((rel) => !isThemeOrToken(rel));

let total = 0;
const byFile = [];
for (const rel of files) {
  const raw = fs
    .readFileSync(path.join(root, rel), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/url\([^)]*\)/g, "");
  const count = (raw.match(/#[0-9a-fA-F]{3,8}\b/g) || []).length;
  if (count > 0) {
    total += count;
    byFile.push([count, rel]);
  }
}

if (total > MAX_HEX_COLORS) {
  byFile.sort((a, b) => b[0] - a[0]);
  console.error(`color-audit: ${total} hardcoded hex colors exceed threshold ${MAX_HEX_COLORS}.`);
  for (const [n, rel] of byFile.slice(0, 10)) console.error(`  ${String(n).padStart(4)} ${rel}`);
  process.exit(1);
}

console.log(`color-audit: OK (${total} <= ${MAX_HEX_COLORS})`);
