#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Store listing visuals outside screenshots: 512 px Play icon and 1024x500 banner, no alpha channel. Usage: node scripts/store-graphics.mjs <folder>
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = process.argv[2];
if (!out) throw new Error("Usage: node scripts/store-graphics.mjs <directory>");
await fs.mkdir(out, { recursive: true });
const icon = (await fs.readFile(path.join(root, "apps/web/public/icon.svg"), "utf8")).replace(/ rx="\d+"/, "");
const mark = icon.replace(/<svg[^>]*>|<\/svg>/g, "");
const TAGLINES = {
  fr: ["Vos agents IA, depuis le téléphone", "Auto-hébergé · open source"],
  en: ["Your AI agents, from your phone", "Self-hosted · open source"],
  es: ["Tus agentes de IA, desde el móvil", "Autoalojado · código abierto"],
  de: ["Deine KI-Agenten, vom Handy aus", "Selbst gehostet · Open Source"],
};
const banner = (lang) => `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="500" viewBox="0 0 1024 500">
<rect width="1024" height="500" fill="#0a0d0c"/>
<g transform="translate(72 130) scale(0.47)">${mark}</g>
<text x="352" y="228" font-family="Inter, DejaVu Sans, sans-serif" font-size="88" font-weight="700" fill="#f2f5f0">Noyau</text>
<text x="356" y="292" font-family="Inter, DejaVu Sans, sans-serif" font-size="32" fill="#b8ff5e">${TAGLINES[lang][0]}</text>
<text x="356" y="340" font-family="Inter, DejaVu Sans, sans-serif" font-size="24" fill="#8d968f">${TAGLINES[lang][1]}</text>
</svg>`;
await sharp(Buffer.from(icon)).resize(512, 512).flatten({ background: "#0a0d0c" }).removeAlpha().png().toFile(path.join(out, "play-icon-512.png"));
for (const lang of Object.keys(TAGLINES)) await sharp(Buffer.from(banner(lang))).flatten({ background: "#0a0d0c" }).removeAlpha().png().toFile(path.join(out, `play-feature-${lang}-1024x500.png`));
console.log(`Visuals written to ${out}`);
