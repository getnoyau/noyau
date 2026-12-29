// SPDX-License-Identifier: AGPL-3.0-only
// Social preview images (1200x630) for every page of getnoyau.com, rendered in Chromium from one template.
// Cached in .cache/og-images by what is drawn: an unchanged page is not rendered again, a changed template, font, logo, picture or text is.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { langTag } from "../apps/site/constants.mjs";
import { engineBrandSvg } from "../packages/shared/engine-brands.js";

const KEPT_DAYS = 7;
const W = 1200, H = 630;

const BADGES = {
  en: ["Open source", "Self-hosted"],
  fr: ["Open source", "Auto-hébergé"],
  es: ["Código abierto", "Autoalojado"],
  de: ["Open Source", "Selbst gehostet"],
  it: ["Open source", "Self-hosted"],
  pt: ["Código aberto", "Auto-hospedado"],
  nl: ["Open source", "Zelf gehost"],
  pl: ["Open source", "Self-hosted"],
  ja: ["オープンソース", "セルフホスト"],
  ko: ["오픈 소스", "셀프 호스팅"],
  zh: ["开源", "自托管"],
};

// Engine marks shown as logo tiles, like the site hero.
const ENGINES = ["claude", "codex", "gemini", "antigravity", "cursor", "opencode", "copilot", "pi"];
// Once: each call numbers its gradients anew, which would give the same page another hash.
const ENGINE_CHIPS = ENGINES.map((id) => `<span class="chip">${engineBrandSvg(id, { size: 28 })}</span>`).join("");

const FALLBACK = {
  en: "The open-source, self-hosted workspace for your AI coding agents.",
  fr: "L'espace de travail open source et auto-hébergé pour vos agents IA.",
  es: "El espacio de trabajo de código abierto y autoalojado para tus agentes de IA.",
  de: "Der quelloffene, selbst gehostete Arbeitsplatz für Ihre KI-Agenten.",
  it: "Lo spazio di lavoro open source e self-hosted per i tuoi agenti IA.",
  pt: "O espaço de trabalho de código aberto e auto-hospedado para seus agentes de IA.",
  nl: "De open-source, zelf gehoste werkplek voor je AI-agents.",
  pl: "Otwarta, samodzielnie hostowana przestrzeń robocza dla Twoich agentów AI.",
  ja: "AI エージェントのための、オープンソースでセルフホストできるワークスペース。",
  ko: "AI 에이전트를 위한 오픈 소스 셀프 호스팅 워크스페이스.",
  zh: "为你的 AI 编程智能体打造的开源、自托管工作区。",
};

// Japanese, Korean and Chinese: Inter has no glyphs for them, and a CJK glyph is about twice as wide as a Latin one.
const CJK = /^(ja|ko|zh)$/;
const CJK_FONT = { ja: "JP", ko: "KR", zh: "SC" };
const esc = (text) => String(text ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// "**word**" in a headline is drawn in the accent color.
const accent = (text) => esc(text).replace(/\*\*(.+?)\*\*/g, "<em>$1</em>");
const LOGO = (size) => `<svg viewBox="88 88 336 336" width="${size}" height="${size}" aria-hidden="true"><circle cx="256" cy="256" r="64" fill="#b8ff5e"/><g fill="none" stroke="#b8ff5e" stroke-width="32" stroke-linecap="round" transform="rotate(-35 256 256)"><path d="M256 108a148 148 0 0 1 128 222"/><path d="M256 404a148 148 0 0 1-128-222"/></g></svg>`;

// Headline size by length and available width, so it always fits in its line budget.
function titleSize(title, narrow) {
  const text = title.replace(/\*\*/g, "");
  const n = text.length + (text.match(/[\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/g) || []).length;
  if (narrow) return n <= 24 ? 64 : n <= 40 ? 56 : n <= 56 ? 48 : n <= 76 ? 42 : n <= 96 ? 37 : 33;
  return n <= 30 ? 72 : n <= 48 ? 64 : n <= 70 ? 54 : n <= 96 ? 46 : 40;
}

function stage({ shot, mobile, phone }, assets) {
  const desk = shot && !phone ? shot : null;
  const hand = phone ? shot : mobile;
  const parts = [];
  if (desk) parts.push(`<div class="desk${hand ? "" : " solo"}"><div class="bar"><i></i><i></i><i></i><span>noyau · local:4242</span></div><img src="${assets.image(desk)}" alt=""></div>`);
  if (hand) parts.push(`<div class="phone${desk ? "" : " solo"}"><div class="screen"><img src="${assets.image(hand)}" alt=""><span class="island"></span></div></div>`);
  if (!parts.length) parts.push(`<div class="core">${LOGO(300)}</div>`);
  return `<div class="beam"></div><div class="floor"></div>${parts.join("")}`;
}

function template({ lang, eyebrow, title, description, shot, mobile, phone, engines }, assets) {
  const badges = (BADGES[lang] || BADGES.en).map((b) => `<span class="badge">${esc(b)}</span>`).join("");
  const hasHand = Boolean(phone ? shot : mobile);
  const narrow = hasHand;
  const showEngines = engines || !description;
  const kind = !shot ? "none" : hasHand && !phone ? "pair" : phone ? "phone" : "desk";
  return `<!DOCTYPE html><html lang="${esc(langTag(lang))}"><head><meta charset="utf-8"><style>
@font-face{font-family:Inter;src:url(${assets.font("inter")}) format("woff2");font-weight:100 900}
${lang === "pl" ? `@font-face{font-family:Inter;src:url(${assets.font("inter-ext")}) format("woff2");font-weight:100 900;unicode-range:U+0100-02BA}` : ""}
@font-face{font-family:Mono;src:url(${assets.font("mono")}) format("woff2");font-weight:100 900}
*{box-sizing:border-box;margin:0}
html,body{width:${W}px;height:${H}px;overflow:hidden}
body{position:relative;background:#070908;color:#f3f6f4;font-family:Inter,sans-serif;-webkit-font-smoothing:antialiased}
.bg{position:absolute;inset:0;background:
 radial-gradient(620px 420px at 88% 8%,rgba(184,255,94,.16),transparent 70%),
 radial-gradient(760px 520px at 70% 115%,rgba(184,255,94,.10),transparent 70%),
 radial-gradient(520px 380px at 0% 0%,rgba(120,160,255,.06),transparent 70%),
 linear-gradient(180deg,#0b0f0d 0%,#070908 60%)}
.grid{position:absolute;inset:0;background-image:linear-gradient(rgba(255,255,255,.035) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.035) 1px,transparent 1px);background-size:48px 48px;-webkit-mask-image:radial-gradient(700px 420px at 75% 40%,#000 10%,transparent 75%)}
.noise{position:absolute;inset:0;opacity:.18;mix-blend-mode:overlay;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='200' height='200'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")}
.beam{position:absolute;left:560px;top:-160px;width:760px;height:900px;background:conic-gradient(from 200deg at 62% 0%,transparent 0deg,rgba(184,255,94,.13) 14deg,transparent 26deg,rgba(184,255,94,.07) 38deg,transparent 52deg);filter:blur(18px)}
.floor{position:absolute;left:260px;top:520px;width:1100px;height:260px;background:radial-gradient(closest-side,rgba(184,255,94,.22),transparent);filter:blur(30px)}
.desk{position:absolute;left:300px;top:318px;width:900px;border-radius:14px;overflow:hidden;background:#0c0f0e;border:1px solid rgba(255,255,255,.16);transform-origin:0% 0%;transform:perspective(1700px) rotateX(10deg) rotateY(-14deg) rotateZ(1.5deg);box-shadow:0 0 0 1px rgba(0,0,0,.7),0 50px 120px rgba(0,0,0,.85),0 0 90px rgba(184,255,94,.10)}
.desk.solo{left:330px;width:960px}
.desk::after{content:"";position:absolute;inset:0;background:linear-gradient(160deg,rgba(255,255,255,.07),transparent 35%,transparent 70%,rgba(7,9,8,.55));pointer-events:none}
.bar{height:28px;display:flex;align-items:center;gap:7px;padding:0 12px;background:#111614;border-bottom:1px solid rgba(255,255,255,.08)}
.bar i{width:9px;height:9px;border-radius:50%;background:rgba(255,255,255,.18)}
.bar span{margin-left:10px;font:500 11px/1 Mono,monospace;color:#7f8b84}
.desk img{display:block;width:100%;height:auto}
.phone{position:absolute;left:900px;top:116px;width:236px;padding:9px;border-radius:46px;background:linear-gradient(145deg,#2a312d,#0f1311 45%,#1c221f);box-shadow:inset 0 0 0 1px rgba(255,255,255,.18),0 0 0 1px rgba(0,0,0,.8),-30px 50px 90px rgba(0,0,0,.85),0 0 70px rgba(184,255,94,.18);transform:perspective(1400px) rotateY(-10deg) rotateZ(4deg)}
.phone.solo{left:870px;top:104px;width:236px;transform:perspective(1400px) rotateY(-12deg) rotateZ(5deg)}
.screen{position:relative;border-radius:38px;overflow:hidden;background:#000}
.screen img{display:block;width:100%}
.screen::after{content:"";position:absolute;inset:0;background:linear-gradient(125deg,rgba(255,255,255,.12),transparent 30%)}
.island{position:absolute;left:50%;top:9px;width:70px;height:20px;margin-left:-35px;border-radius:12px;background:#000}
.core{position:absolute;left:770px;top:110px;width:440px;height:440px;display:grid;place-items:center}
.core::before,.core::after{content:"";position:absolute;border-radius:50%;border:1px solid rgba(184,255,94,.16)}
.core::before{inset:-40px}
.core::after{inset:-130px;border-color:rgba(184,255,94,.08)}
.core svg{width:300px;height:300px;filter:drop-shadow(0 0 40px rgba(184,255,94,.55)) drop-shadow(0 0 120px rgba(184,255,94,.35))}
.copy{position:absolute;left:64px;top:52px;width:${kind === "none" ? 700 : narrow ? 780 : 760}px}
.head{display:flex;align-items:center;gap:16px;height:40px}
.brand{display:inline-flex;align-items:center;gap:11px;font-weight:700;font-size:28px;letter-spacing:-.03em;color:#fff}
.eyebrow{font:600 14px/1 Mono,monospace;letter-spacing:.08em;text-transform:uppercase;color:#b8ff5e;padding-left:16px;border-left:1px solid rgba(255,255,255,.18);white-space:nowrap}
.badges{position:absolute;right:56px;top:56px;display:flex;gap:8px}
.badge{display:inline-flex;align-items:center;height:32px;padding:0 14px;border-radius:999px;font:600 13px/1 Mono,monospace;letter-spacing:.02em;color:#dfffbf;background:rgba(184,255,94,.10);border:1px solid rgba(184,255,94,.35);backdrop-filter:blur(8px)}
h1{margin-top:30px;max-width:${narrow ? 800 : 760}px;font-size:${titleSize(title, narrow)}px;line-height:1.02;font-weight:750;letter-spacing:-.045em;color:#fff;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;text-wrap:balance;text-shadow:0 2px 30px rgba(0,0,0,.6)}
h1 em{font-style:normal;color:#b8ff5e}
${CJK.test(lang) ? `body{font-family:Inter,"Noto Sans CJK ${CJK_FONT[lang]}","Noto Sans CJK JP",sans-serif}h1{letter-spacing:0;line-height:1.18;word-break:keep-all;line-break:strict}p.desc{word-break:keep-all;line-break:strict}` : ""}
p.desc{margin-top:18px;max-width:${narrow ? 520 : 560}px;font-size:21px;line-height:1.4;font-weight:450;color:#a9b4ad;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;text-wrap:pretty}
.engines{margin-top:28px;display:flex;flex-wrap:wrap;gap:10px;max-width:${narrow ? 800 : 700}px}
.chip{display:inline-flex;align-items:center;justify-content:center;width:56px;height:56px;border-radius:15px;color:#eef2ef;background:linear-gradient(180deg,rgba(255,255,255,.09),rgba(255,255,255,.035));border:1px solid rgba(255,255,255,.14);box-shadow:inset 0 1px 0 rgba(255,255,255,.08),0 10px 24px rgba(0,0,0,.35)}
.url{position:absolute;left:64px;bottom:40px;display:inline-flex;align-items:center;gap:9px;font:600 16px/1 Mono,monospace;color:#f3f6f4;padding:10px 14px;border-radius:10px;background:rgba(7,9,8,.75);border:1px solid rgba(255,255,255,.12)}
.url i{width:8px;height:8px;border-radius:50%;background:#b8ff5e;box-shadow:0 0 12px #b8ff5e}
</style></head><body class="k-${kind}"><div class="bg"></div><div class="grid"></div>${stage({ shot, mobile, phone }, assets)}<div class="noise"></div>
<div class="copy"><div class="head"><div class="brand">${LOGO(34)}Noyau</div>${eyebrow ? `<span class="eyebrow">${esc(eyebrow)}</span>` : ""}</div>
<h1>${accent(title)}</h1>${description && !engines ? `<p class="desc">${esc(description)}</p>` : ""}${showEngines ? `<div class="engines">${ENGINE_CHIPS}</div>` : ""}</div>
<div class="badges">${badges}</div><div class="url"><i></i>getnoyau.com</div>
</body></html>`;
}

const FONT_FILES = { inter: "inter-latin", "inter-ext": "inter-latin-ext", mono: "jetbrains-mono-latin" };
const sha256 = (content) => crypto.createHash("sha256").update(content).digest("hex");

/** The fonts and pictures of the template: `data` gives them to the page, `digest` stands for their bytes in the hash of a job. */
export function ogAssets({ root, mediaDir }) {
  const source = (convert) => {
    const known = new Map();
    const read = (file, type) => {
      if (!known.has(file)) known.set(file, convert(fs.readFileSync(file), type));
      return known.get(file);
    };
    return {
      font: (name) => read(path.join(root, `apps/web/public/fonts/${FONT_FILES[name]}-wght-normal.woff2`), "font/woff2"),
      image: (name) => read(path.join(mediaDir, name), "image/webp"),
    };
  };
  return { data: source((bytes, type) => `data:${type};base64,${bytes.toString("base64")}`), digest: source((bytes) => sha256(bytes)) };
}

// Runs in the page. The desktop starts below the text, however many lines the headline and description take.
async function placeDesk() {
  await document.fonts.ready;
  const desk = document.querySelector(".desk");
  if (desk) desk.style.top = `${Math.max(desk.offsetTop, Math.ceil(document.querySelector(".copy").getBoundingClientRect().bottom) + 30)}px`;
}

// One job per page: its name holds a hash of everything drawn, so a changed page gets a new URL (immutable cache).
// The hash is taken from the finished HTML: nothing to bump by hand when the template or a logo changes.
export function ogJob({ slug, lang, eyebrow, title, description, shot = null, mobile = null, phone = false, engines = false }, assets) {
  // Legal pages repeat their title as description: drawing it twice looks broken.
  if (String(description || "").trim().toLowerCase() === String(title || "").trim().toLowerCase()) description = FALLBACK[lang] || FALLBACK.en;
  const drawn = { lang, eyebrow, title, description, shot, mobile, phone, engines };
  const hash = sha256(`${template(drawn, assets.digest)}${placeDesk}`).slice(0, 10);
  return { slug, ...drawn, hash, url: `/assets/og/${slug}.${hash}.png` };
}

// Another Chromium draws again, although the URL stays: the picture is meant to be the same.
function rendererVersion() {
  try { return createRequire(import.meta.url)("playwright/package.json").version; } catch { return "none"; }
}

// Images no build used for a week go, with the unfinished files of a build that was killed.
function pruneCache(cacheDir, now) {
  for (const name of fs.readdirSync(cacheDir)) {
    const file = path.join(cacheDir, name);
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (stat && now - stat.mtimeMs > KEPT_DAYS * 24 * 3_600_000) fs.rmSync(file, { force: true });
  }
}

const launchChromium = async () => (await import("playwright")).chromium.launch();

export async function renderOgImages(jobs, { assets, cacheDir, fallback, launch = launchChromium, now = Date.now() }) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const version = rendererVersion();
  const cachedFile = (job) => path.join(cacheDir, `${job.hash}-${version}.png`);
  const results = new Map();
  const pending = [];
  for (const job of jobs) {
    const cached = cachedFile(job);
    if (fs.existsSync(cached)) {
      results.set(job.url, fs.readFileSync(cached));
      fs.utimesSync(cached, new Date(now), new Date(now));
    } else pending.push(job);
  }
  if (pending.length) {
    let browser;
    try {
      browser = await launch();
      const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
      for (const job of pending) {
        await page.setContent(template(job, assets.data), { waitUntil: "load" });
        await page.evaluate(placeDesk);
        const png = await page.screenshot({ type: "png" });
        // Aside, then renamed: a build killed here never leaves half an image that the next one would trust.
        const unfinished = `${cachedFile(job)}.${process.pid}.tmp`;
        fs.writeFileSync(unfinished, png);
        fs.renameSync(unfinished, cachedFile(job));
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
  console.log(`OG images: ${jobs.length - pending.length} from the cache, ${pending.length} to draw.`);
  pruneCache(cacheDir, now);
  return results;
}
