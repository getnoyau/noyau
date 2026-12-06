// SPDX-License-Identifier: AGPL-3.0-only
// Social preview images (1200x630) for every page of getnoyau.com, rendered in Chromium from one template.
// Cached by content in .cache/og-images: an unchanged page is not rendered again.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const VERSION = "og-4";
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
const LOGO = '<svg viewBox="88 88 336 336" width="30" height="30" aria-hidden="true"><circle cx="256" cy="256" r="64" fill="#b8ff5e"/><g fill="none" stroke="#b8ff5e" stroke-width="32" stroke-linecap="round" transform="rotate(-35 256 256)"><path d="M256 108a148 148 0 0 1 128 222"/><path d="M256 404a148 148 0 0 1-128-222"/></g></svg>';

// Longer headlines get a smaller size so they always fit in three lines.
function titleSize(title) {
  const n = title.length;
  return n <= 28 ? 66 : n <= 44 ? 58 : n <= 62 ? 50 : n <= 84 ? 44 : 38;
}

function template({ lang, eyebrow, title, description, shot, phone }, assets) {
  const tags = (TAGLINE[lang] || TAGLINE.en).map(esc).join('<i></i>');
  // Text-only pages (contact, legal): the mark fills the right side, faint, so the card is not half empty.
  const orbit = `<div class="orbit"><svg viewBox="88 88 336 336" aria-hidden="true"><defs><radialGradient id="g" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#b8ff5e" stop-opacity=".55"/><stop offset="1" stop-color="#b8ff5e" stop-opacity=".08"/></radialGradient></defs><circle cx="256" cy="256" r="64" fill="url(#g)"/><g fill="none" stroke="#b8ff5e" stroke-opacity=".22" stroke-width="20" stroke-linecap="round" transform="rotate(-35 256 256)"><path d="M256 108a148 148 0 0 1 128 222"/><path d="M256 404a148 148 0 0 1-128-222"/></g><circle cx="256" cy="256" r="160" fill="none" stroke="#e8ede9" stroke-opacity=".06" stroke-width="1.5"/></svg></div>`;
  const visual = shot
    ? phone
      ? `<div class="phone"><img src="${assets.image(shot)}" alt=""></div>`
      : `<div class="window"><div class="bar"><span></span><span></span><span></span></div><img src="${assets.image(shot)}" alt=""></div>`
    : orbit;
  return `<!DOCTYPE html><html lang="${esc(lang)}"><head><meta charset="utf-8"><style>
@font-face{font-family:Inter;src:url(${assets.font("inter")}) format("woff2");font-weight:100 900}
@font-face{font-family:Mono;src:url(${assets.font("mono")}) format("woff2");font-weight:100 900}
*{box-sizing:border-box;margin:0}
html,body{width:${W}px;height:${H}px;overflow:hidden}
body{position:relative;background:#0a0d0c;color:#e8ede9;font-family:Inter,sans-serif;-webkit-font-smoothing:antialiased}
.bg{position:absolute;inset:0;background:
 radial-gradient(680px 420px at 92% 18%,rgba(184,255,94,.16),transparent 70%),
 radial-gradient(520px 380px at 8% 108%,rgba(56,189,248,.07),transparent 70%),
 linear-gradient(180deg,#0c110f,#0a0d0c)}
.grid{position:absolute;inset:0;background-image:linear-gradient(rgba(232,237,233,.045) 1px,transparent 1px),linear-gradient(90deg,rgba(232,237,233,.045) 1px,transparent 1px);background-size:48px 48px;-webkit-mask-image:radial-gradient(900px 560px at 70% 30%,#000 20%,transparent 75%)}
.copy{position:absolute;left:72px;top:64px;bottom:60px;width:${shot ? 560 : 720}px;display:flex;flex-direction:column}
.brand{display:flex;align-items:center;gap:12px;font-weight:650;font-size:26px;letter-spacing:-.01em}
.brand .mark{display:grid;place-items:center;width:46px;height:46px;border-radius:13px;background:#121816;border:1px solid rgba(232,237,233,.14);box-shadow:inset 0 1px 0 rgba(255,255,255,.05)}
.eyebrow{margin-top:44px;align-self:flex-start;padding:7px 12px;border-radius:999px;border:1px solid rgba(184,255,94,.32);background:rgba(184,255,94,.08);color:#b8ff5e;font:600 15px/1 Mono,monospace;letter-spacing:.08em;text-transform:uppercase}
h1{margin-top:22px;font-size:${titleSize(title)}px;line-height:1.04;font-weight:700;letter-spacing:-.035em;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;text-wrap:balance}
p{margin-top:20px;font-size:23px;line-height:1.4;color:#a3ada6;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.foot{margin-top:auto;display:flex;align-items:center;gap:14px;font:500 15px/1 Mono,monospace;color:#a3ada6;white-space:nowrap}
.foot b{color:#e8ede9;font-weight:600}
.foot .tags{display:flex;align-items:center;gap:12px}
.foot i{width:4px;height:4px;border-radius:50%;background:#b8ff5e;opacity:.7}
.foot .sep{width:1px;height:18px;background:rgba(232,237,233,.18)}
.window{position:absolute;left:676px;top:86px;width:640px;border-radius:14px;overflow:hidden;background:#0e1311;border:1px solid rgba(232,237,233,.14);box-shadow:0 40px 90px rgba(0,0,0,.55),0 0 0 1px rgba(0,0,0,.4)}
.window .bar{display:flex;gap:7px;padding:11px 14px;border-bottom:1px solid rgba(232,237,233,.08);background:#121816}
.window .bar span{width:10px;height:10px;border-radius:50%;background:rgba(232,237,233,.16)}
.window img{display:block;width:100%;height:auto}
.phone{position:absolute;left:800px;top:58px;width:290px;padding:10px;border-radius:44px;background:#151b19;border:1px solid rgba(232,237,233,.16);box-shadow:0 40px 90px rgba(0,0,0,.55)}
.phone img{display:block;width:100%;border-radius:34px}
.orbit{position:absolute;right:-120px;top:50%;transform:translateY(-50%);width:620px;height:620px;opacity:.9}
.orbit svg{width:100%;height:100%}
.fade{position:absolute;left:640px;right:0;bottom:0;height:150px;background:linear-gradient(180deg,transparent,#0a0d0c 88%)}
</style></head><body><div class="bg"></div><div class="grid"></div>${visual}${shot ? '<div class="fade"></div>' : ""}
<div class="copy"><div class="brand"><span class="mark">${LOGO}</span>Noyau</div>
${eyebrow ? `<span class="eyebrow">${esc(eyebrow)}</span>` : ""}
<h1>${esc(title)}</h1>${description ? `<p>${esc(description)}</p>` : ""}
<div class="foot"><b>getnoyau.com</b><span class="sep"></span><span class="tags">${tags}</span></div></div>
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
