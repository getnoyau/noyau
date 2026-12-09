#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Android launcher icons from apps/web/public/icon.svg: adaptive foreground and monochrome layers sized for the
// 66 dp safe zone, plus legacy square and round PNGs. Usage: node scripts/android-icons.mjs [--preview out.png]
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const BACKGROUND = "#0a0d0c";
// Logo extent in icon.svg units: orbit radius 148 plus half the 32 stroke, around the 256,256 centre.
const LOGO_RADIUS = 164;
// Logo diameter as a share of the 108 dp adaptive canvas: 0.6 keeps it inside the 66 dp safe circle (0.611).
const ADAPTIVE_SHARE = 0.6;
// Legacy icons (API < 26 never apply a mask): logo share of the drawn tile, tile inset 2 dp of 48 like keylines.
const LEGACY_SHARE = 0.62;
const LEGACY_INSET = 2 / 48;
export const DENSITIES = [["mdpi", 1], ["hdpi", 1.5], ["xhdpi", 2], ["xxhdpi", 3], ["xxxhdpi", 4]];

export function logoMarkup(iconSvg) {
  const body = iconSvg.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "").replace(/<rect[^>]*\/>/, "");
  if (!body.includes("<circle")) throw new Error("icon.svg: logo markup not found");
  return body;
}

function placed(logo, size, share, fill) {
  const scale = (share * size) / (2 * LOGO_RADIUS);
  const mark = fill ? logo.replace(/#b8ff5e/gi, fill) : logo;
  return `<g transform="translate(${size / 2} ${size / 2}) scale(${scale}) translate(-256 -256)">${mark}</g>`;
}

const svg = (size, inner) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">${inner}</svg>`);

export function foregroundSvg(logo, fill) { return svg(108, placed(logo, 108, ADAPTIVE_SHARE, fill)); }

export function legacySvg(logo, round) {
  const inset = 48 * LEGACY_INSET; const tile = 48 - 2 * inset;
  const shape = round ? `<circle cx="24" cy="24" r="${tile / 2}" fill="${BACKGROUND}"/>` : `<rect x="${inset}" y="${inset}" width="${tile}" height="${tile}" rx="${tile * 0.2}" fill="${BACKGROUND}"/>`;
  return svg(48, shape + `<g transform="translate(${inset} ${inset})">${placed(logo, tile, LEGACY_SHARE)}</g>`);
}

const render = (source, px) => sharp(source, { density: 72 * (px / 48) * 8 }).resize(px, px).png();

export async function generateAndroidIcons(root) {
  const logo = logoMarkup(await fs.readFile(path.join(root, "apps/web/public/icon.svg"), "utf8"));
  const res = path.join(root, "apps/mobile/android/app/src/main/res");
  for (const [density, factor] of DENSITIES) {
    const dir = path.join(res, `mipmap-${density}`);
    await render(foregroundSvg(logo), 108 * factor).toFile(path.join(dir, "ic_launcher_foreground.png"));
    // Themed icons (Android 13+): only the alpha channel counts, the launcher tints it.
    await render(foregroundSvg(logo, "#ffffff"), 108 * factor).toFile(path.join(dir, "ic_launcher_monochrome.png"));
    await render(legacySvg(logo, false), 48 * factor).toFile(path.join(dir, "ic_launcher.png"));
    await render(legacySvg(logo, true), 48 * factor).toFile(path.join(dir, "ic_launcher_round.png"));
  }
  return logo;
}

// Contact sheet: the adaptive icon under circle, squircle and rounded-square masks, then the themed and legacy icons.
export async function renderPreview(logo, out) {
  const cell = 216; const gap = 32; const k = cell / 108;
  const masks = [
    `<circle cx="54" cy="54" r="54"/>`,
    `<path d="M54 0C9 0 0 9 0 54s9 54 54 54 54-9 54-54S99 0 54 0z"/>`,
    `<rect width="108" height="108" rx="20"/>`,
  ];
  const tile = (i, inner) => `<g transform="translate(${gap + i * (cell + gap)} ${gap}) scale(${k})">${inner}</g>`;
  const adaptive = (mask, id) => `<clipPath id="m${id}">${mask}</clipPath><g clip-path="url(#m${id})"><rect width="108" height="108" fill="${BACKGROUND}"/>${placed(logo, 108, ADAPTIVE_SHARE)}</g>`
    + `<circle cx="54" cy="54" r="33" fill="none" stroke="#ff5e8a" stroke-width="0.4" stroke-dasharray="1.5 1.5" opacity="0.7"/>`;
  const themed = `<clipPath id="mt">${masks[1]}</clipPath><g clip-path="url(#mt)"><rect width="108" height="108" fill="#d7e3ff"/>${placed(logo, 108, ADAPTIVE_SHARE, "#1b3a6b")}</g>`;
  const legacy = (round) => `<g transform="scale(${108 / 48})">${legacySvg(logo, round).toString().replace(/^<svg[^>]*>|<\/svg>$/g, "")}</g>`;
  const cells = [...masks.map((m, i) => adaptive(m, i)), themed, legacy(false), legacy(true)];
  const width = gap + cells.length * (cell + gap); const height = cell + 2 * gap;
  const sheet = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#3a4a44"/>${cells.map((c, i) => tile(i, c)).join("")}</svg>`;
  await sharp(Buffer.from(sheet)).png().toFile(out);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const logo = await generateAndroidIcons(root);
  const at = process.argv.indexOf("--preview");
  if (at > 0) await renderPreview(logo, path.resolve(process.argv[at + 1] || "android-icon-preview.png"));
}
