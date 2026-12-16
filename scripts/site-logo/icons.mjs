// SPDX-License-Identifier: AGPL-3.0-only
// Engine marks as PNGs for the beads of the 3D logo, light and dark. Usage: node scripts/site-logo/icons.mjs <outdir>
import fs from "node:fs";
import { chromium } from "@playwright/test";
import { engineBrandSvg } from "../../packages/shared/engine-brands.js";

const outDir = process.argv[2];
const COLORS = { "": "#f2f5f3", "-light": "#1b211e" };
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 512, height: 512 } });
for (const engine of ["claude", "codex", "gemini", "opencode", "copilot"]) {
  for (const [suffix, color] of Object.entries(COLORS)) {
    await page.setContent(`<style>body{margin:0;color:${color}}svg{display:block;width:512px;height:512px}</style>${engineBrandSvg(engine, { size: 512 })}`);
    await page.screenshot({ path: `${outDir}/${engine}${suffix}.png`, omitBackground: true });
  }
}
await browser.close();
