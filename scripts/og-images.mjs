// SPDX-License-Identifier: AGPL-3.0-only
// Social preview images (1200x630) for every page of getnoyau.com, rendered in Chromium from one template.
// Cached by content in .cache/og-images: an unchanged page is not rendered again.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const VERSION = "og-6";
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
const LOGO = '<svg viewBox="88 88 336 336" width="26" height="26" aria-hidden="true"><circle cx="256" cy="256" r="64" fill="#b8ff5e"/><g fill="none" stroke="#b8ff5e" stroke-width="32" stroke-linecap="round" transform="rotate(-35 256 256)"><path d="M256 108a148 148 0 0 1 128 222"/><path d="M256 404a148 148 0 0 1-128-222"/></g></svg>';

// Longer headlines get a smaller size so they always fit cleanly in three lines.
function titleSize(title) {
  const n = title.length;
  return n <= 26 ? 60 : n <= 42 ? 52 : n <= 60 ? 45 : n <= 82 ? 40 : 35;
}

function template({ lang, eyebrow, title, description, shot, phone }, assets) {
  const tags = (TAGLINE[lang] || TAGLINE.en).map(esc).join('<i></i>');
  const orbit = `<div class="orbit"><svg viewBox="88 88 336 336" aria-hidden="true"><defs><radialGradient id="g" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#b8ff5e" stop-opacity=".28"/><stop offset="1" stop-color="#b8ff5e" stop-opacity=".03"/></radialGradient></defs><circle cx="256" cy="256" r="64" fill="url(#g)"/><g fill="none" stroke="#b8ff5e" stroke-opacity=".16" stroke-width="18" stroke-linecap="round" transform="rotate(-35 256 256)"><path d="M256 108a148 148 0 0 1 128 222"/><path d="M256 404a148 148 0 0 1-128-222"/></g><circle cx="256" cy="256" r="160" fill="none" stroke="#e8ede9" stroke-opacity=".06" stroke-width="1.2"/></svg></div>`;
  const visual = shot
    ? phone
      ? `<div class="phone"><img src="${assets.image(shot)}" alt=""></div>`
      : `<div class="window"><div class="bar"><span class="dots"><i></i><i></i><i></i></span><span class="addr">noyau · workspace</span></div><img src="${assets.image(shot)}" alt=""></div>`
    : orbit;
  return `<!DOCTYPE html><html lang="${esc(lang)}"><head><meta charset="utf-8"><style>
@font-face{font-family:Inter;src:url(${assets.font("inter")}) format("woff2");font-weight:100 900}
@font-face{font-family:Mono;src:url(${assets.font("mono")}) format("woff2");font-weight:100 900}
*{box-sizing:border-box;margin:0}
html,body{width:${W}px;height:${H}px;overflow:hidden}
body{position:relative;background:#070a09;color:#eef2ef;font-family:Inter,sans-serif;-webkit-font-smoothing:antialiased}
.bg{position:absolute;inset:0;background:
 radial-gradient(640px 380px at 88% 12%,rgba(184,255,94,.085),transparent 68%),
 radial-gradient(520px 360px at 6% 96%,rgba(148,163,184,.055),transparent 70%),
 linear-gradient(180deg,#0a0e0c 0%,#070a09 100%)}
.grid{position:absolute;inset:0;background-image:linear-gradient(rgba(238,242,239,.035) 1px,transparent 1px),linear-gradient(90deg,rgba(238,242,239,.035) 1px,transparent 1px);background-size:48px 48px;-webkit-mask-image:radial-gradient(880px 540px at 72% 32%,#000 10%,transparent 72%)}
.frame{position:absolute;inset:24px;border:1px solid rgba(238,242,239,.08);border-radius:16px;pointer-events:none}
.frame::before,.frame::after{content:"";position:absolute;width:10px;height:10px;border-color:rgba(184,255,94,.45);border-style:solid}
.frame::before{top:-1px;left:-1px;border-width:1.5px 0 0 1.5px;border-top-left-radius:16px}
.frame::after{bottom:-1px;right:-1px;border-width:0 1.5px 1.5px 0;border-bottom-right-radius:16px}
.copy{position:absolute;left:68px;top:62px;bottom:56px;width:${shot ? 548 : 740}px;display:flex;flex-direction:column}
.head{display:flex;align-items:center;gap:14px}
.brand{display:inline-flex;align-items:center;gap:11px;font-weight:650;font-size:22px;letter-spacing:-.02em;color:#f4f7f5}
.brand .mark{display:grid;place-items:center;width:40px;height:40px;border-radius:11px;background:#0b0f0d;border:1px solid rgba(238,242,239,.14);box-shadow:inset 0 1px 0 rgba(255,255,255,.06)}
.eyebrow{padding:6px 11px;border-radius:999px;border:1px solid rgba(238,242,239,.12);background:rgba(238,242,239,.035);color:#c2ccc5;font:500 12.5px/1 Mono,monospace;letter-spacing:.06em;text-transform:uppercase}
h1{margin-top:44px;font-size:${titleSize(title)}px;line-height:1.06;font-weight:650;letter-spacing:-.038em;color:#f5f8f6;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;text-wrap:balance}
p{margin-top:18px;font-size:20px;line-height:1.45;font-weight:400;color:#93a098;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.foot{margin-top:auto;padding-top:18px;border-top:1px solid rgba(238,242,239,.08);display:flex;align-items:center;gap:14px;font:500 13.5px/1 Mono,monospace;color:#8e9b93;white-space:nowrap}
.foot b{display:inline-flex;align-items:center;gap:8px;color:#eef2ef;font-weight:600}
.foot .dot{width:7px;height:7px;border-radius:50%;background:#b8ff5e;box-shadow:0 0 0 3px rgba(184,255,94,.16)}
.foot .tags{display:flex;align-items:center;gap:10px}
.foot i{width:3px;height:3px;border-radius:50%;background:rgba(238,242,239,.3)}
.foot .sep{width:1px;height:14px;background:rgba(238,242,239,.14)}
.window{position:absolute;left:664px;top:76px;width:620px;border-radius:14px;overflow:hidden;background:#0c100e;border:1px solid rgba(238,242,239,.13);box-shadow:0 36px 84px rgba(0,0,0,.68),0 1px 0 rgba(255,255,255,.06) inset}
.window .bar{display:flex;align-items:center;gap:12px;padding:10px 14px;border-bottom:1px solid rgba(238,242,239,.08);background:#101513}
.window .dots{display:flex;gap:6px}
.window .dots i{width:8px;height:8px;border-radius:50%;background:rgba(238,242,239,.18)}
.window .addr{font:500 11.5px/1 Mono,monospace;color:#7d8a82;letter-spacing:.02em}
.window img{display:block;width:100%;height:auto}
.phone{position:absolute;left:800px;top:56px;width:288px;padding:9px;border-radius:42px;background:#121715;border:1px solid rgba(238,242,239,.14);box-shadow:0 36px 84px rgba(0,0,0,.68)}
.phone img{display:block;width:100%;border-radius:33px}
.orbit{position:absolute;right:-110px;top:50%;transform:translateY(-50%);width:580px;height:580px;opacity:.9}
.orbit svg{width:100%;height:100%}
.fade{position:absolute;left:636px;right:25px;bottom:25px;height:130px;border-bottom-right-radius:15px;background:linear-gradient(180deg,transparent,#070a09 92%)}
</style></head><body><div class="bg"></div><div class="grid"></div>${visual}${shot ? '<div class="fade"></div>' : ""}<div class="frame"></div>
<div class="copy"><div class="head"><div class="brand"><span class="mark">${LOGO}</span>Noyau</div>${eyebrow ? `<span class="eyebrow">${esc(eyebrow)}</span>` : ""}</div>
<h1>${esc(title)}</h1>${description ? `<p>${esc(description)}</p>` : ""}
<div class="foot"><b><span class="dot"></span>getnoyau.com</b><span class="sep"></span><span class="tags">${tags}</span></div></div>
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
