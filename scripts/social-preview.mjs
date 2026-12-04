// SPDX-License-Identifier: AGPL-3.0-only
// Social preview image (1280x640) of the repo: node scripts/social-preview.mjs [--out docs/brand/social-preview.png]
// Logo from public/icon.svg, Inter font from the repo, demo capture docs/screenshots/banner.png.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outIndex = process.argv.indexOf("--out");
const out = path.resolve(root, outIndex > 0 ? process.argv[outIndex + 1] : "docs/brand/social-preview.png");
const dataUrl = async (rel, type) => `data:${type};base64,${(await fs.readFile(path.join(root, rel))).toString("base64")}`;

const [icon, font, shot] = await Promise.all([
  dataUrl("apps/web/public/icon.svg", "image/svg+xml"),
  dataUrl("apps/web/public/fonts/inter-latin-wght-normal.woff2", "font/woff2"),
  dataUrl("docs/screenshots/banner.png", "image/png"),
]);

const html = `<!doctype html><html><head><style>
@font-face { font-family: Inter; src: url(${font}) format("woff2"); font-weight: 100 900; }
* { box-sizing: border-box; margin: 0; }
body { width: 1280px; height: 640px; overflow: hidden; background: #0a0d0c; color: #e8ede9; font-family: Inter, sans-serif; position: relative; }
.glow { position: absolute; inset: 0; background: radial-gradient(circle at 18% 30%, rgba(184,255,94,.13), transparent 45%), radial-gradient(circle at 90% 100%, rgba(184,255,94,.08), transparent 40%); }
.text { position: absolute; left: 72px; top: 92px; width: 560px; }
.brand { display: flex; align-items: center; gap: 18px; font-size: 34px; font-weight: 700; letter-spacing: -.01em; }
.brand img { width: 64px; height: 64px; }
h1 { margin-top: 44px; font-size: 58px; line-height: 1.06; font-weight: 750; letter-spacing: -.03em; }
h1 em { font-style: normal; color: #b8ff5e; }
p { margin-top: 26px; font-size: 23px; line-height: 1.4; color: #b9c2bc; }
.line { position: absolute; left: 72px; bottom: 64px; font-size: 18px; color: #8d978f; letter-spacing: .01em; }
.line b { color: #b8ff5e; font-weight: 600; }
.shot { position: absolute; left: 676px; top: 88px; width: 760px; border-radius: 16px; border: 1px solid rgba(184,255,94,.22); box-shadow: 0 30px 80px rgba(0,0,0,.6); }
</style></head><body><div class="glow"></div>
<img class="shot" src="${shot}" alt="">
<div class="text">
  <div class="brand"><img src="${icon}" alt="">Noyau</div>
  <h1>Your agents.<br>Your machine.<br><em>Your rules.</em></h1>
  <p>One control center for Claude Code, Codex, Gemini and all your AI agents.</p>
</div>
<div class="line"><b>Self-hosted</b> · Your own subscriptions, no markup · Open source (AGPL-3.0)</div>
</body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 640 }, deviceScaleFactor: 1 });
await page.setContent(html, { waitUntil: "load" });
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: out });
await browser.close();
console.log(`Social preview written to ${path.relative(root, out)}`);
