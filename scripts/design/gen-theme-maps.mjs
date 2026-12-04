#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Generates the remaps of the legacy --c-* colors (styles.css) for the docs/design-brief.md charter:
//  - apps/web/src/design/theme-neutral.css: dark Noyau theme, neutrals without a green tint, pure black canvas;
//  - apps/web/src/design/theme-light.css:   light theme (data-theme="light"), inverted luminance, darkened accents.
// Rerun after any --c-* addition: node scripts/design/gen-theme-maps.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const css = readFileSync(join(root, "apps/web/src/styles.css"), "utf8");
const block = css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {")));
const entries = [...block.matchAll(/--(c-[0-9a-f]{6}(?:-[0-9a-f]{2})?):\s*#([0-9a-f]{6})([0-9a-f]{2})?;/gi)]
  .map(([, name, hex, alpha]) => ({ name, rgb: [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)), alpha: alpha || "" }));

const hex = (rgb, alpha = "") => `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}${alpha}`;
const gray = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const chroma = (rgb) => Math.max(...rgb) - Math.min(...rgb);

function toHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function fromHsl([h, s, l]) {
  const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  return [0, 8, 4].map((n) => 255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
}

// Neutral = low chroma: the legacy greenish grays (#101412, #78817b...).
const NEUTRAL = 22;

function darkNeutral(rgb) {
  if (chroma(rgb) > NEUTRAL) return rgb;
  const v = gray(rgb);
  // Very dark backgrounds pushed toward pure black, surfaces kept at +3-8% white.
  const out = v < 12 ? 0 : v < 40 ? (v - 12) * 1.15 + 4 : v;
  return [out, out, out];
}

function light(rgb) {
  if (chroma(rgb) <= NEUTRAL) {
    const v = gray(rgb);
    // Dark backgrounds -> near-white canvas, light text -> dark zinc.
    // Dark grays (40-75, borders and surfaces) -> light hairlines; mid grays (secondary text) -> at least 4.5:1 on white.
    const out = v < 40 ? 250 - (v - 8) * 0.55 : v > 190 ? 24 + (255 - v) * 0.9 : v < 75 ? 226 - (v - 40) * 1.1 : Math.min(112, 255 - v);
    return [out, out, out];
  }
  const [h, s, l] = toHsl(rgb);
  // Dark tinted backgrounds -> pale tints; vivid accents -> darkened to stay readable on white.
  return fromHsl(l < 0.3 ? [h, Math.min(s, 0.55), 0.94 - l * 0.4] : [h, Math.min(s, 0.75), Math.min(l, 0.4)]);
}

const header = "/* Généré par scripts/design/gen-theme-maps.mjs, ne pas modifier à la main. */\n";
const decls = (fn) => entries.map(({ name, rgb, alpha }) => `  --${name}: ${hex(fn(rgb), alpha)};`).join("\n");

writeFileSync(join(root, "apps/web/src/design/theme-neutral.css"), `${header}:root[data-theme="noyau"] {\n${decls(darkNeutral)}\n}\n`);
writeFileSync(join(root, "apps/web/src/design/theme-light.css"), `${header}:root[data-theme="light"] {\n${decls(light)}\n}\n`);
console.log(`${entries.length} colors remapped`);
