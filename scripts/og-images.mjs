// SPDX-License-Identifier: AGPL-3.0-only
// Social preview images (1200x630) for every page of getnoyau.com, rendered in Chromium from one template.
// Cached by content in .cache/og-images: an unchanged page is not rendered again.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const VERSION = "og-7";
const W = 1200, H = 630;

const TAGLINE = {
  en: ["Open source", "Self-hosted", "25+ AI engines"],
  fr: ["Open source", "Auto-hébergé", "25+ moteurs IA"],
  es: ["Código abierto", "Autoalojado", "25+ motores IA"],
  de: ["Open Source", "Selbst gehostet", "25+ KI-Engines"],
};

const FALLBACK = {
  en: "The open-source, self-hosted workspace for your AI coding agents.",
  fr: "L'espace de travail open source et auto-hébergé pour vos agents IA.",
  es: "El espacio de trabajo de código abierto y autoalojado para tus agentes de IA.",
  de: "Der quelloffene, selbst gehostete Arbeitsplatz für Ihre KI-Agenten.",
};

const esc = (text) => String(text ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const LOGO = '<svg viewBox="88 88 336 336" width="34" height="34" aria-hidden="true"><circle cx="256" cy="256" r="64" fill="#b8ff5e"/><g fill="none" stroke="#b8ff5e" stroke-width="32" stroke-linecap="round" transform="rotate(-35 256 256)"><path d="M256 108a148 148 0 0 1 128 222"/><path d="M256 404a148 148 0 0 1-128-222"/></g></svg>';

// Longer headlines get a smaller size so they always fit cleanly in three lines.
function titleSize(title, wide) {
  const n = title.length;
  if (wide) return n <= 30 ? 76 : n <= 50 ? 66 : n <= 72 ? 58 : n <= 96 ? 50 : 44;
  return n <= 26 ? 66 : n <= 44 ? 60 : n <= 60 ? 50 : n <= 76 ? 44 : n <= 96 ? 40 : 35;
}

function template({ lang, eyebrow, title, description, shot, phone }, assets) {
  const tags = (TAGLINE[lang] || TAGLINE.en).map(esc).join("<i></i>");
  const wide = !shot;
  const visual = shot
    ? phone
      ? `<div class="glow"></div><div class="phone"><img src="${assets.image(shot)}" alt=""></div>`
      : `<div class="glow"></div><div class="shot"><img src="${assets.image(shot)}" alt=""></div>`
    : `<div class="orbit"><svg viewBox="88 88 336 336" aria-hidden="true"><g fill="none" stroke="#b8ff5e" stroke-opacity=".07" stroke-width="16" stroke-linecap="round" transform="rotate(-35 256 256)"><path d="M256 108a148 148 0 0 1 128 222"/><path d="M256 404a148 148 0 0 1-128-222"/></g><circle cx="256" cy="256" r="64" fill="#b8ff5e" fill-opacity=".05"/></svg></div>`;
  return `<!DOCTYPE html><html lang="${esc(lang)}"><head><meta charset="utf-8"><style>
@font-face{font-family:Inter;src:url(${assets.font("inter")}) format("woff2");font-weight:100 900}
@font-face{font-family:Mono;src:url(${assets.font("mono")}) format("woff2");font-weight:100 900}
*{box-sizing:border-box;margin:0}
html,body{width:${W}px;height:${H}px;overflow:hidden}
body{position:relative;background:#0a0d0c;color:#f3f6f4;font-family:Inter,sans-serif;-webkit-font-smoothing:antialiased}
body::before{content:"";position:absolute;inset:0;background:radial-gradient(900px 520px at 100% 0%,rgba(184,255,94,.07),transparent 60%),radial-gradient(700px 420px at 0% 100%,rgba(255,255,255,.025),transparent 70%)}
.copy{position:absolute;left:72px;top:68px;bottom:60px;width:${wide ? 760 : 560}px;display:flex;flex-direction:column}
.head{display:flex;align-items:center;gap:16px}
.brand{display:inline-flex;align-items:center;gap:12px;font-weight:650;font-size:28px;letter-spacing:-.025em;color:#fff}
.eyebrow{font:600 14px/1 Mono,monospace;letter-spacing:.08em;text-transform:uppercase;color:#b8ff5e;padding-left:16px;border-left:1px solid rgba(255,255,255,.16)}
h1{margin-top:auto;font-size:${titleSize(title, wide)}px;line-height:1.04;font-weight:700;letter-spacing:-.045em;color:#fff;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;text-wrap:balance}
p{margin-top:22px;font-size:23px;line-height:1.4;font-weight:450;letter-spacing:-.01em;color:#a3aea7;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;text-wrap:pretty}
.foot{margin-top:auto;display:flex;align-items:center;gap:14px;font:500 15px/1 Mono,monospace;color:#7f8b84;white-space:nowrap}
.foot b{display:inline-flex;align-items:center;gap:9px;color:#f3f6f4;font-weight:600}
.foot .dot{width:8px;height:8px;border-radius:50%;background:#b8ff5e}
.foot .tags{display:flex;align-items:center;gap:9px}
.foot i{width:3px;height:3px;border-radius:50%;background:rgba(255,255,255,.3)}
.glow{position:absolute;left:600px;top:40px;width:760px;height:620px;background:radial-gradient(closest-side,rgba(184,255,94,.10),transparent);filter:blur(10px)}
.shot{position:absolute;left:676px;top:88px;width:960px;border-radius:14px 0 0 0;overflow:hidden;border:1px solid rgba(255,255,255,.14);border-right:0;border-bottom:0;box-shadow:0 0 0 1px rgba(0,0,0,.6),0 40px 100px rgba(0,0,0,.7)}
.shot img{display:block;width:100%;height:auto}
.phone{position:absolute;left:790px;top:72px;width:300px;padding:8px;border-radius:44px;background:#141917;border:1px solid rgba(255,255,255,.14);box-shadow:0 40px 100px rgba(0,0,0,.7)}
.phone img{display:block;width:100%;border-radius:36px}
.orbit{position:absolute;right:-220px;top:50%;transform:translateY(-50%);width:600px;height:600px}
.orbit svg{width:100%;height:100%}
</style></head><body>${visual}
<div class="copy"><div class="head"><div class="brand">${LOGO}Noyau</div>${eyebrow ? `<span class="eyebrow">${esc(eyebrow)}</span>` : ""}</div>
<h1>${esc(title)}</h1>${description ? `<p>${esc(description)}</p>` : ""}
<div class="foot"><b><span class="dot"></span>getnoyau.com</b><span class="tags">${tags}</span></div></div>
</body></html>`;
}

// One job per page: its name holds a hash of everything drawn, so a changed page gets a new URL (immutable cache).
export function ogJob({ slug, lang, eyebrow, title, description, shot = null, phone = false, shotBytes = null }) {
  // Legal pages repeat their title as description: drawing it twice looks broken.
  if (String(description || "").trim().toLowerCase() === String(title || "").trim().toLowerCase()) description = FALLBACK[lang] || FALLBACK.en;
  const hash = crypto.createHash("sha256").update(JSON.stringify([VERSION, lang, eyebrow, title, description, shot, phone])).update(shotBytes || "").digest("hex").slice(0, 10);
  return { slug, lang, eyebrow, title, description, shot, phone, hash, url: `/assets/og/${slug}.${hash}.png` };
}

export async function renderOgImages(jobs, { root, mediaDir, cacheDir, fallback }) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const results = new Map();
  const pending = [];
  for (const job of jobs) {
    const cached = path.join(cacheDir, `${job.hash}.png`);
    if (fs.existsSync(cached)) results.set(job.url, fs.readFileSync(cached));
    else pending.push(job);
  }
  if (pending.length) {
    let browser;
    try {
      const { chromium } = await import("playwright");
      browser = await chromium.launch();
      const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
      const dataUri = new Map();
      const uri = (file, type) => {
        if (!dataUri.has(file)) dataUri.set(file, `data:${type};base64,${fs.readFileSync(file).toString("base64")}`);
        return dataUri.get(file);
      };
      const assets = {
        font: (name) => uri(path.join(root, `apps/web/public/fonts/${name === "inter" ? "inter" : "jetbrains-mono"}-latin-wght-normal.woff2`), "font/woff2"),
        image: (name) => uri(path.join(mediaDir, name), "image/webp"),
      };
      for (const job of pending) {
        await page.setContent(template(job, assets), { waitUntil: "load" });
        await page.evaluate(() => document.fonts.ready);
        const png = await page.screenshot({ type: "png" });
        fs.writeFileSync(path.join(cacheDir, `${job.hash}.png`), png);
        results.set(job.url, png);
      }
    } catch (error) {
      // No Chromium (bare CI, fresh machine): every page keeps the generic image instead of failing the build.
      console.warn(`OG images: ${error.message.split("\n")[0]}; generic image used for ${pending.length} page(s).`);
      for (const job of pending) if (!results.has(job.url)) results.set(job.url, fallback);
    } finally {
      await browser?.close();
    }
  }
  return results;
}
