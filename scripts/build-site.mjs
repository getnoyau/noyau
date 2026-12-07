// SPDX-License-Identifier: AGPL-3.0-only
// Static getnoyau.com site for Cloudflare Pages: node scripts/build-site.mjs [--out dist-site] [--no-demo]
// English at the root, other languages under /fr/, /es/, /de/, /it/, /pt/, /nl/, /pl/, /ja/, /ko/, /zh/; docs, changelog and mobile page in English
// and French; static demo under /demo/ (unless --no-demo). No third-party script, no tracker.
// Deployment (outside this script): node scripts/deploy-site.mjs
import { engineBrandSvg } from "../packages/shared/engine-brands.js";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import hljs from "highlight.js";
import { Marked } from "marked";
import sharp from "sharp";
import { CHANGELOG } from "../apps/site/changelog.mjs";
import { CONTACT, DEMO, DESKTOP, DOC_LANGS, INDEXNOW_KEY, INSTALL, LANGS, REPO, SITE, desktopUrl, langTag, resolveDesktopReleases } from "../apps/site/constants.mjs";
import { DOC_GROUPS, cleanDoc } from "../apps/site/docs/manifest.mjs";
import { COMPARISONS, FEATURES, ROUTES, USECASES } from "../apps/site/routes.mjs";
import { buildLlmsFullTxt, buildLlmsTxt, buildPageSchema, buildRobotsTxt, parseMarkdownFaq, safeJsonLd } from "../apps/site/seo.mjs";
import { SEO_COPY } from "../apps/site/seo-pages.mjs";
import { PLUGINS_COPY } from "../apps/site/plugins-page.mjs";
import { CONTACT_COPY } from "../apps/site/contact-page.mjs";
import { MOTION_REEL_COPY } from "../apps/site/motion-reel.mjs";
import { AUDIENCES_COPY, ENTERPRISE_STACK } from "../apps/site/audiences.mjs";
import { ogJob, renderOgImages } from "./og-images.mjs";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const desktopReleases = await resolveDesktopReleases();
console.log("desktop releases:", JSON.stringify(desktopReleases));
const pkgVersion = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
const fallbackDate = CHANGELOG[0]?.end || new Date().toISOString().slice(0, 10);
const gitDateCache = new Map();
function gitLastMod(relPath) {
  if (gitDateCache.has(relPath)) return gitDateCache.get(relPath);
  const res = spawnSync("git", ["log", "-1", "--format=%cs", "--", relPath], { cwd: root, encoding: "utf8" });
  const date = res.status === 0 && /^\d{4}-\d{2}-\d{2}$/.test(res.stdout.trim()) ? res.stdout.trim() : fallbackDate;
  gitDateCache.set(relPath, date);
  return date;
}
const today = gitLastMod("apps/site/seo-pages.mjs");
const option = (name, fallback) => { const index = process.argv.indexOf(name); return index > 0 ? process.argv[index + 1] : fallback; };
const out = path.resolve(root, option("--out", "dist-site"));
const withDemo = !process.argv.includes("--no-demo");
const esc = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const logo = '<svg aria-hidden="true" focusable="false" viewBox="88 88 336 336" width="28" height="28"><circle cx="256" cy="256" r="64" fill="currentColor"/><g fill="none" stroke="currentColor" stroke-width="32" stroke-linecap="round" transform="rotate(-35 256 256)"><path d="M256 108a148 148 0 0 1 128 222"/><path d="M256 404a148 148 0 0 1-128-222"/></g></svg>';
const ENGINE_BADGES = [[/claude/i, "claude"], [/codex/i, "codex"], [/gemini/i, "gemini"], [/antigravity/i, "antigravity"], [/opencode/i, "opencode"], [/cursor/i, "cursor"], [/copilot/i, "copilot"], [/kiro/i, "kiro"], [/\bpi\b/i, "pi"], [/\bACP\b|Agent Client Protocol/i, "acp"]];
function engineBadge(name) {
  const hit = ENGINE_BADGES.find(([re]) => re.test(name));
  const cls = hit ? ` class="eng-${hit[1]}"` : "";
  const svg = hit ? engineBrandSvg(hit[1]) : "";
  return `<b${cls}>${svg}<span>${esc(name)}</span></b>`;
}
const COPY = Object.fromEntries(await Promise.all(LANGS.map(async (lang) => [lang, (await import(`../apps/site/i18n/${lang}.mjs`)).default])));

fs.rmSync(out, { recursive: true, force: true });
const write = (rel, content) => { const file = path.join(out, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content); };
// Assets named after their content: cached for a year with no risk of a stale version.
function asset(name, content) {
  const hash = crypto.createHash("sha256").update(content).digest("hex").slice(0, 10);
  const url = `/assets/${name.replace(/(\.[a-z0-9]+)$/, `.${hash}$1`)}`;
  write(url, content);
  return url;
}
const file = (from, name = path.basename(from)) => asset(name, fs.readFileSync(path.join(root, from)));

const fonts = { inter: file("apps/web/public/fonts/inter-latin-wght-normal.woff2", "inter.woff2"), interExt: file("apps/web/public/fonts/inter-latin-ext-wght-normal.woff2", "inter-ext.woff2"), mono: file("apps/web/public/fonts/jetbrains-mono-latin-wght-normal.woff2", "mono.woff2") };
const icon = file("apps/web/public/icon.svg", "icon.svg");
const css = asset("site.css", fs.readFileSync(path.join(root, "apps/site/site.css"), "utf8").replace("/assets/inter.woff2", fonts.inter).replace("/assets/inter-ext.woff2", fonts.interExt).replace("/assets/mono.woff2", fonts.mono));
const js = file("apps/site/site.js");
const media = {};
const size = {};
for (const name of fs.readdirSync(path.join(root, "apps/site/media")).sort()) {
  media[name] = file(`apps/site/media/${name}`, name);
  if (name.endsWith(".webp")) { const meta = await sharp(path.join(root, "apps/site/media", name)).metadata(); size[name] = `width="${meta.width}" height="${meta.height}"`; }
}
// The app only exists in English and French: ES and DE reuse the English screenshots.
const shotName = (key, lang) => (media[`shot-${key}-${lang}.webp`] ? `shot-${key}-${lang}.webp` : `shot-${key}-en.webp`);
// Social previews: one image per page and language, drawn from its headline, description and screenshot.
const ogJobs = new Map();
const mediaByUrl = Object.fromEntries(Object.entries(media).map(([name, href]) => [href, name]));
const pickMedia = (name, lang) => [`${name}-${lang}.webp`, `${name}-en.webp`].find((file) => media[file]) || null;
const OG_HOME = { en: "Agent workspace", fr: "Espace de travail des agents", es: "Espacio de trabajo de agentes", de: "Agenten-Workspace", it: "Spazio di lavoro per agenti", pt: "Espaço de trabalho de agentes", nl: "Werkplek voor agents", pl: "Przestrzeń dla agentów", ja: "エージェントのワークスペース", ko: "에이전트 워크스페이스", zh: "智能体工作区" };
const OG_SHOT = { home: "hero-home", features: "shot-agents", pricing: "shot-quota", download: "shot-engines", personal: "hero-note", mobile: "hero-home-m", changelog: "shot-log", docs: "shot-agents", plugins: "shot-plugins", compare: "hero-chat", usecases: "hero-chat", "usecase-phone": "hero-home-m", "usecase-quota": "shot-quota", "usecase-team": "shot-team" };
function ogEyebrow(key, c) {
  const s = SEO_COPY[c.lang] || SEO_COPY.en;
  if (key === "home") return OG_HOME[c.lang] || OG_HOME.en;
  if (key === "features" || key.startsWith("feature-")) return c.nav.features;
  if (key === "docs" || key.startsWith("doc-")) return c.nav.docs;
  if (key.startsWith("compare")) return s.navCompare;
  if (key.startsWith("usecase")) return s.navUsecases;
  return { pricing: c.nav.pricing, download: c.nav.download, personal: c.nav.personal, mobile: c.footer.mobile, changelog: c.footer.changelog, plugins: (PLUGINS_COPY[c.lang] || PLUGINS_COPY.en).nav, contact: (CONTACT_COPY[c.lang] || CONTACT_COPY.en).eyebrow }[key] || null;
}
const plainText = (html) => String(html).replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
function og({ c, key, title, description, body, preload }) {
  if (!key) return media["og-en.png"];
  const headline = plainText(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(body)?.[1] || "") || title.replace(/\s*[·|—-]\s*Noyau$/, "");
  const preloaded = mediaByUrl[/href="([^"]+\.webp)"/.exec(preload)?.[1]];
  const category = key.startsWith("doc-") ? "docs" : key.startsWith("feature-") ? null : key.startsWith("compare-") ? "compare" : key;
  const shot = preloaded || (OG_SHOT[category] && pickMedia(OG_SHOT[category], c.lang)) || null;
  const [w, h] = shot ? (size[shot] || "").match(/\d+/g)?.map(Number) || [] : [];
  // Hero captures come in desktop + iPhone pairs: the card shows both, Noyau's signature.
  let desk = shot, mobile = null, phone = Boolean(h && w && h > w);
  const hero = /^hero-([a-z]+)(-m)?-([a-z]{2})\.webp$/.exec(shot || "");
  if (hero) {
    const deskFile = pickMedia(`hero-${hero[1]}`, c.lang);
    const mobileFile = key === "home" ? pickMedia("hero-chat-m", c.lang) : pickMedia(`hero-${hero[1]}-m`, c.lang);
    if (deskFile && mobileFile) [desk, mobile, phone] = [deskFile, mobileFile, false];
  }
  const shotBytes = [desk, mobile].filter(Boolean).map((file) => fs.readFileSync(path.join(root, "apps/site/media", file)));
  const job = ogJob({ slug: `${key}-${c.lang}`, lang: c.lang, eyebrow: ogEyebrow(key, c), title: headline, description: plainText(description), shot: desk, mobile, phone, engines: key === "home", shotBytes: shotBytes.length ? Buffer.concat(shotBytes) : null });
  ogJobs.set(job.url, job);
  return job.url;
}

// Theme chosen by the person, applied before first paint (no flash); its hash goes into the CSP.
// Before first paint: chosen theme, and detected system so Download shows the right panel without a layout shift.
const THEME = `var h=document.documentElement,u=navigator.userAgent;h.classList.add("js");h.dataset.os=/Windows/.test(u)?"windows":/Mac/.test(u)&&!/iPhone|iPad/.test(u)?"macos":"linux";try{var t=localStorage.getItem("noyau-site-theme");if(t)h.dataset.theme=t}catch(e){}`;
const themeHash = crypto.createHash("sha256").update(THEME).digest("base64");

// Route of a page in a language; otherwise its English version (flagged by hreflang and a notice).
const url = (key, lang) => ROUTES[key][lang] || ROUTES[key].en;
// The demo app speaks EN, FR, ES and DE: the other site languages open it in English.
const demoLang = (lang) => (["en", "fr", "es", "de"].includes(lang) ? lang : "en");
const fallback = (key, lang) => !ROUTES[key][lang];
const ICON = {
  github: '<svg aria-hidden="true" viewBox="0 0 16 16" width="20" height="20"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8a8 8 0 0 0 5.47 7.59c.4.07.55-.17.55-.38v-1.33c-2.23.48-2.7-1.07-2.7-1.07-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.83 1.23.83.71 1.22 1.87.87 2.33.66.07-.52.28-.87.5-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg>',
  theme: '<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path class="moon" d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/><g class="sun"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></g></svg>',
  check: '<svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m5 10 3.5 3.5L15 7"/></svg>',
  globe: '<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>',
  menu: '<svg aria-hidden="true" class="i-open" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 8h16M4 16h16"/></svg><svg aria-hidden="true" class="i-close" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  arrow: '<svg aria-hidden="true" viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8h10M9 4l4 4-4 4"/></svg>',
  play: '<svg aria-hidden="true" viewBox="0 0 16 16" width="13" height="13"><path fill="currentColor" d="M4 2.8v10.4c0 .6.6.9 1.1.6l8.2-5.2a.7.7 0 0 0 0-1.2L5.1 2.2C4.6 1.9 4 2.2 4 2.8Z"/></svg>',
  search: '<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
};
const ticks = (items) => `<ul class="ticks">${items.map((item) => `<li>${ICON.check}<span>${esc(item)}</span></li>`).join("")}</ul>`;
// Link to a page that only exists in English: hreflang and a short notice in the page's language.
const pageLink = (key, c, label, extra = "") => `<a href="${url(key, c.lang)}"${fallback(key, c.lang) ? ' hreflang="en"' : ""}${extra}>${esc(label)}${fallback(key, c.lang) && c.common.onlyEnglish ? ` <small class="en">${esc(c.common.onlyEnglish)}</small>` : ""}</a>`;

function page({ c, key, title, description, body, preload = "", main = "", schema = null, noindex = false, lastmod = null }) {
  const self = key && !noindex ? url(key, c.lang) : null;
  const canonical = self ? `${SITE}${self}` : null;
  const versions = key && !noindex ? Object.entries(ROUTES[key]).filter(([lang]) => !key.startsWith("doc-") || DOCS[lang]?.find((d) => `doc-${d.slug}` === key)?.translated !== false) : [];
  const isCurrent = (target) => (key ? url(key, c.lang) : null) && (target === "docs" ? url(key, c.lang).startsWith(url("docs", c.lang)) : url(key, c.lang).startsWith(url(target, c.lang)));
  const topLinks = [["features", c.nav.features], ["plugins", PLUGINS_COPY[c.lang].nav], ["compare", SEO_COPY[c.lang].navCompare], ["pricing", c.nav.pricing], ["docs", c.nav.docs]]
    .map(([target, label]) => `<a href="${url(target, c.lang)}"${isCurrent(target) ? ' aria-current="page"' : ""}${fallback(target, c.lang) ? ' hreflang="en"' : ""}>${esc(label)}</a>`).join("");
  const mobileLinks = topLinks + `<a href="${DEMO}?tour=1&amp;lang=${demoLang(c.lang)}">${esc(c.nav.demo)}</a>`;
  const langList = versions.map(([lang, href]) => `<a href="${href}" hreflang="${langTag(lang)}" lang="${langTag(lang)}"${lang === c.lang ? ' aria-current="true"' : ""}>${esc(COPY[lang].name)}</a>`);
  const versionMap = Object.fromEntries(versions);
  const footLangList = LANGS.map((lang) => {
    const href = versionMap[lang] || url("home", lang);
    return `<a href="${href}" hreflang="${langTag(lang)}" lang="${langTag(lang)}"${lang === c.lang ? ' aria-current="true"' : ""}>${esc(COPY[lang].name)}</a>`;
  });
  const langs = versions.length > 1 ? `<details class="langs"><summary aria-label="${esc(c.nav.language)} : ${c.lang.toUpperCase()}">${ICON.globe}<span>${c.lang.toUpperCase()}</span></summary><div class="langs-list">${langList.join("")}</div></details>` : "";
  const alternates = versions.length > 1 ? versions.map(([lang, href]) => `<link rel="alternate" hreflang="${langTag(lang)}" href="${SITE}${href}">`).join("\n") + `\n<link rel="alternate" hreflang="x-default" href="${SITE}${ROUTES[key].en}">\n` : "";
  const ogLocales = versions.filter(([lang]) => lang !== c.lang).map(([lang]) => `<meta property="og:locale:alternate" content="${COPY[lang].locale}">`).join("\n");
  const ogImage = og({ c, key, title, description, body, preload });
  const ogAlt = `${title} — ${description}`;
  const jsonLdScript = canonical ? `\n${safeJsonLd(buildPageSchema({ c, key, title, description, canonical, version: pkgVersion, today: lastmod || today, ogImage, ...(schema || {}) }))}` : "";
  const robotsMeta = !key ? '<meta name="robots" content="noindex">\n' : noindex ? '<meta name="robots" content="noindex, follow">\n' : "";
  const f = c.footer;
  return `<!DOCTYPE html>
<html lang="${langTag(c.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${canonical ? `<link rel="canonical" href="${canonical}">\n${alternates}` : robotsMeta}<link rel="alternate" type="text/plain" title="LLM Context" href="/llms.txt">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Noyau">
<meta property="og:locale" content="${c.locale}">
${ogLocales ? `${ogLocales}\n` : ""}<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
${canonical ? `<meta property="og:url" content="${canonical}">\n` : ""}<meta property="og:image" content="${SITE}${ogImage}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(ogAlt)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${SITE}${ogImage}">
<meta name="twitter:image:alt" content="${esc(ogAlt)}">
<meta name="theme-color" content="#0a0d0c">
<link rel="icon" href="${icon}" type="image/svg+xml">
<link rel="preload" href="${fonts.inter}" as="font" type="font/woff2" crossorigin>${preload}
<link rel="stylesheet" href="${css}">
<script>${THEME}</script>${jsonLdScript}
</head>
<body>
<a class="skip" href="#main">${esc(c.nav.skip)}</a>
<header class="top"><div class="wrap">
<a class="brand" href="${url("home", c.lang)}">${logo}<span>Noyau</span></a>
<nav class="links" aria-label="Noyau">${topLinks}</nav>
<div class="tools">
<a class="nav-demo" href="${DEMO}?tour=1&amp;lang=${demoLang(c.lang)}">${esc(c.nav.demo)}</a>
<a class="icon gh" href="${REPO}" aria-label="${esc(c.nav.github)}" title="GitHub">${ICON.github}</a>
${langs}
<button type="button" class="icon theme" aria-label="${esc(c.nav.theme)}">${ICON.theme}</button>
<a class="btn primary nav-cta get" href="${url("download", c.lang)}">${esc(c.nav.download)}</a>
<details class="menu"><summary aria-label="${esc(c.nav.menu)}">${ICON.menu}</summary><div class="menu-sheet"><nav aria-label="${esc(c.nav.menu)}">${mobileLinks}<a href="${REPO}">GitHub</a></nav>
<div class="menu-foot"><a class="btn primary" href="${url("download", c.lang)}">${esc(c.nav.download)}${ICON.arrow}</a><a class="btn" href="${DEMO}?tour=1&amp;lang=${demoLang(c.lang)}">${ICON.play}${esc(c.nav.demo)}</a>
<div class="menu-prefs">${versions.length > 1 ? `<nav class="menu-langs" aria-label="${esc(c.nav.language)}">${versions.map(([lang, href]) => `<a href="${href}" hreflang="${langTag(lang)}" lang="${langTag(lang)}"${lang === c.lang ? ' aria-current="true"' : ""}>${lang.toUpperCase()}</a>`).join("")}</nav>` : ""}<button type="button" class="icon theme" aria-label="${esc(c.nav.theme)}">${ICON.theme}</button></div></div></div></details>
</div>
</div></header>
<main id="main"${main}>
${body}
</main>
<footer><div class="wrap">
<div class="foot-brand"><a class="brand" href="${url("home", c.lang)}">${logo}<span>Noyau</span></a><p>${esc(f.tagline)}</p><p class="small">${esc(f.notrack)}</p></div>
<nav aria-label="${esc(f.product)}"><h2>${esc(f.product)}</h2><a href="${url("features", c.lang)}">${esc(c.nav.features)}</a><a href="${url("plugins", c.lang)}">${esc(PLUGINS_COPY[c.lang].nav)}</a><a href="${url("compare", c.lang)}">${esc(SEO_COPY[c.lang].navCompare)}</a><a href="${url("usecases", c.lang)}">${esc(SEO_COPY[c.lang].navUsecases)}</a><a href="${url("pricing", c.lang)}">${esc(c.nav.pricing)}</a><a href="${url("download", c.lang)}">${esc(c.nav.download)}</a>${pageLink("mobile", c, f.mobile)}${pageLink("changelog", c, f.changelog)}<a href="${DEMO}?tour=1&amp;lang=${demoLang(c.lang)}">${esc(c.nav.demo)}</a></nav>
<nav aria-label="${esc(f.resources)}"><h2>${esc(f.resources)}</h2>${pageLink("docs", c, c.nav.docs)}${pageLink("doc-install", c, f.install)}${pageLink("doc-faq", c, f.faq)}${pageLink("doc-why-noyau", c, f.why)}${pageLink("doc-api", c, "API · MCP")}</nav>
<nav aria-label="${esc(f.community)}"><h2>${esc(f.community)}</h2><a href="${REPO}">${esc(f.github)}</a>${pageLink("doc-contributing", c, f.contributing)}<a href="${REPO}/issues">${esc(f.issues)}</a><a href="${url("contact", c.lang)}">${esc(f.contact)}</a></nav>
<nav aria-label="${esc(f.legal)}"><h2>${esc(f.legal)}</h2><a href="${url("notice", c.lang)}">${esc(f.notice)}</a><a href="${url("terms", c.lang)}">${esc(f.terms)}</a><a href="${url("privacy", c.lang)}">${esc(f.privacy)}</a><a href="${url("support", c.lang)}">${esc(f.support)}</a><a href="${REPO}/blob/main/LICENSE">${esc(f.licence)}</a><a href="${REPO}/blob/main/COMMERCIAL.md">${esc(f.commercial)}</a><a href="${REPO}/blob/main/TRADEMARK.md">${esc(f.trademark)}</a></nav>
<div class="foot-bottom"><p class="copyright">© 2026 Noyau · AGPL-3.0</p><div class="foot-prefs"><nav class="foot-langs" aria-label="${esc(f.language)}">${footLangList.join("")}</nav><button type="button" class="theme foot-theme">${ICON.theme}<span>${esc(f.theme)}</span></button></div></div>
</div></footer>
<script src="${js}" defer></script>
</body>
</html>
`;
}

function installBox(c) {
  const tabs = Object.keys(INSTALL).map((key, index) => `<button type="button" role="tab" aria-selected="${index === 0}" data-cmd="${esc(INSTALL[key])}">${esc(c.install.tabs[key])}</button>`).join("");
  return `<div class="install-box">
<div class="tabs" role="tablist" aria-label="${esc(c.install.title)}">${tabs}</div>
<div class="cmd"><code>${esc(INSTALL.unix)}</code><button type="button" class="btn copy" data-copied="${esc(c.install.copied)}">${esc(c.install.copy)}</button></div>
</div>
<a class="more" href="${url("download", c.lang)}">${esc(c.install.more)} →</a>`;
}
const shot = (name, alt, extra = ' loading="lazy"') => `<img src="${media[name]}" ${size[name]} alt="${esc(alt)}" decoding="async"${extra}>`;
const hero = (h, actions = "") => `<p class="eyebrow">${esc(h.eyebrow)}</p>
<h1>${h.accent ? esc(h.title).replace(esc(h.accent), `<span class="grad">${esc(h.accent)}</span>`) : esc(h.title)}</h1>
${h.motto ? `<p class="motto">${esc(h.motto)}</p>
` : ""}<p class="lead">${esc(h.lead)}</p>
${actions ? `<div class="actions">${actions}</div>` : ""}`;
// Orbit of the logo, drawn large behind the homepage hero (decor).
const ORBIT = '<svg class="orbit" aria-hidden="true" focusable="false" viewBox="0 0 512 512"><g fill="none" stroke="currentColor" transform="rotate(-35 256 256)"><circle cx="256" cy="256" r="148" stroke-width="1.2" stroke-dasharray="2 6"/><path d="M256 108a148 148 0 0 1 128 222" stroke-width="2.4"/><path d="M256 404a148 148 0 0 1-128-222" stroke-width="2.4"/><circle cx="256" cy="256" r="222" stroke-width="1" opacity=".45"/></g></svg>';
// Engine tiles around the title and the last call (decor, hidden from screen readers).
const TILE_KEYS = ["claude", "codex", "gemini", "antigravity", "opencode", "cursor"];
const tiles = (cls) => `<div class="tiles ${cls}" aria-hidden="true">${TILE_KEYS.map((key, i) => `<span class="tile t${i} eng-${key}">${engineBrandSvg(key, { size: 30 })}</span>`).join("")}</div>`;
// Animated illustrations of the five strengths: real interface elements drawn, not screenshots.
const ENG_DOT = ["claude", "codex", "gemini"];
function artFor(key, a) {
  if (key === "agents") return `<div class="art art-agents"><div class="aw-head"><span class="aw-moon"></span><b>${esc(a.agents.clock)}</b></div>${a.agents.items.map((item, i) => `<div class="aw-row" style="--i:${i}"><span class="dot eng-${ENG_DOT[i]}"></span><span class="aw-name">${esc(item)}</span><span class="aw-state">${esc(a.agents.status)}</span><span class="aw-bar"><i></i></span></div>`).join("")}<div class="aw-msg"><span class="dot eng-codex"></span>${esc(a.agents.msg)}</div></div>`;
  if (key === "notes") return `<div class="art art-notes"><div class="an-card"><p class="an-title">${esc(a.notes.title)}</p><p class="an-tags">${a.notes.tags.map((t) => `<span>${esc(t)}</span>`).join("")}</p><span class="an-line"></span><span class="an-line short"></span></div><ul class="an-tasks">${a.notes.tasks.map((t, i) => `<li style="--i:${i}"><span class="an-box">${ICON.check}</span><span>${esc(t)}</span>${i < 2 ? `<em>${esc(a.notes.proof)}</em>` : ""}</li>`).join("")}</ul></div>`;
  if (key === "phone") return `<div class="art art-phone"><div class="ap-phone"><span class="ap-notch"></span><span class="ap-time">09:41</span><div class="ap-notif"><p><span class="ap-logo"></span><b>Noyau</b><small>${esc(a.phone.when)}</small></p><strong>${esc(a.phone.title)}</strong><span>${esc(a.phone.text)}</span><p class="ap-actions"><i>${esc(a.phone.see)}</i><i class="yes">${esc(a.phone.yes)}</i></p></div></div></div>`;
  if (key === "team") return `<div class="art art-team"><div class="at-server"><span class="at-led"></span><span class="at-led"></span><b>Noyau</b></div>${a.team.members.map((m, i) => `<div class="at-member m${i}"><span class="at-avatar">${esc(m[0])}</span><span>${esc(m)}</span><small>${esc(a.team.sandbox)}</small></div>`).join("")}<div class="at-log"><b>${esc(a.team.audit)}</b><span></span><span></span><span></span></div></div>`;
  return `<div class="art art-quota"><div class="aq-acc a"><span>${esc(a.quota.a)}</span></div><div class="aq-arrow"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M6 13l6 6 6-6"/></svg></div><div class="aq-acc b"><span>${esc(a.quota.b)}</span></div><p class="aq-note"><span class="dot"></span>${esc(a.quota.note)}</p></div>`;
}
const cta = (block, actions, extra = "") => `<section class="cta${extra ? " cta-big" : ""}"><div class="wrap">${extra}
<h2>${esc(block.title)}</h2>
<p class="lead">${esc(block.lead)}</p>
<div class="actions">${actions}</div>
</div></section>`;
const poster = (c) => media[`demo-${c.lang}.webp`] || media["demo-en.webp"];
// Homepage showcase: one short motion clip per tab, filmed on the real demo (scripts/render-showcase.mjs), plus the real phone capture.
const SHOWCASE_DURATIONS = JSON.parse(fs.readFileSync(path.join(root, "apps/site/showcase.json"), "utf8"));
// Player bar of the showcase clips: back/forward 5 s, play/pause, seek, speed. Wired in site.js.
const clipControls = (t) => `<div class="sc-ctl">
<button type="button" data-act="back" aria-label="${esc(t.back)}"><svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg></button>
<button type="button" data-act="play" aria-label="${esc(t.pause)}" data-play="${esc(t.play)}" data-pause="${esc(t.pause)}"><svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18"><path class="i-play" fill="currentColor" d="M8 5v14l11-7z"/><path class="i-pause" fill="currentColor" d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg></button>
<button type="button" data-act="fwd" aria-label="${esc(t.fwd)}"><svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg></button>
<input type="range" min="0" max="1000" value="0" step="1" aria-label="${esc(t.seek)}">
<span class="sc-time">0:00</span>
<button type="button" data-act="rate" class="sc-rate" aria-label="${esc(t.rate)}">1×</button>
<button type="button" data-act="full" aria-pressed="false" aria-label="${esc(t.full)}" data-full="${esc(t.full)}" data-exit="${esc(t.exit)}"><svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path class="i-enter" d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><path class="i-exit" d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg></button>
</div>`;
const ICON_APPLE = '<svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5.13 1.17-.34 2.35-1.04 3.19-.69.85-1.83 1.51-2.95 1.42-.15-1.15.41-2.35 1.05-3.11z"/></svg>';
const ICON_ANDROID = '<svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M17.6 9.48l1.84-3.18c.16-.31.04-.69-.26-.85a.637.637 0 0 0-.83.22l-1.88 3.24a11.463 11.463 0 0 0-8.94 0L5.65 5.67a.643.643 0 0 0-.87-.2c-.28.18-.37.54-.22.83L6.4 9.48A10.78 10.78 0 0 0 1 18h22a10.78 10.78 0 0 0-5.4-8.52zM7 15.25a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5zm10 0a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5z"/></svg>';
// Homepage scene player: Timon-like wide window with text tabs, a caption per scene and one real motion clip per tab.
function heroShow(c) {
  const h = c.home;
  const name = (key) => (media[`hero-${key}-${c.lang}.webp`] ? `hero-${key}-${c.lang}.webp` : `hero-${key}-en.webp`);
  const clip = (key, ext) => media[`sc-${key}-${c.lang}.${ext}`] || media[`sc-${key}-en.${ext}`];
  const list = h.show.tabs;
  const caps = h.show.caps || [];
  const tabIcons = (key) => (key === "phone" ? `<span class="sc-os">${ICON_APPLE}${ICON_ANDROID}</span>` : "");
  const tabs = list.map(([key, label], i) => `<button type="button" role="tab" id="sc-tab-${key}" aria-controls="sc-pane-${key}" aria-selected="${i ? "false" : "true"}"${i ? ' tabindex="-1"' : ""}${clip(key, "mp4") ? ` style="--sc-d:${SHOWCASE_DURATIONS[key] || 20}s"` : ""}><span>${esc(label)}${tabIcons(key)}</span><i aria-hidden="true"></i></button>`).join("");
  const img = (file, alt, i) => shot(file, alt, i ? ' loading="lazy"' : ' fetchpriority="high"');
  // Videos start from site.js only when the frame is visible.
  const pane = (key, alt, i) => (clip(key, "mp4")
    ? `<video src="${clip(key, "mp4")}" poster="${clip(key, "webp")}" width="1440" height="900" muted playsinline preload="none" aria-label="${esc(alt)}"></video>`
    : img(name(key), alt, i));
  const cap = (i) => (caps[i] ? `<div class="sc-cap" aria-hidden="true"><b>${esc(caps[i][0])}</b><span>${esc(caps[i][1])}</span></div>` : "");
  const panes = list.map(([key, , alt], i) => `<div class="sc-pane${i ? "" : " on"}" role="tabpanel" id="sc-pane-${key}" aria-labelledby="sc-tab-${key}">${pane(key, alt, i)}${cap(i)}</div>`).join("");
  const pause = `<button type="button" class="sc-pause" aria-label="${esc(h.show.ctl.pause)}" data-play="${esc(h.show.ctl.play)}" data-pause="${esc(h.show.ctl.pause)}"><svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14"><path class="i-play" fill="currentColor" d="M8 5v14l11-7z"/><path class="i-pause" fill="currentColor" d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg></button>`;
  const head = `<div class="sc-head"><div class="sc-tabs" role="tablist" aria-label="${esc(h.show.label)}">${tabs}</div>${pause}</div>`;
  const stage = `<div class="sc-stage"><div class="sc-frame"><div class="sc-bar" aria-hidden="true"><i></i><i></i><i></i><span class="sc-title">Noyau · <span>${esc(list[0][1])}</span></span><em><b></b>${esc(h.show.badge)}</em></div>
<div class="sc-panes">${panes}</div>${clipControls(h.show.ctl)}</div></div>`;
  return `<div class="showcase cine${list.some(([key]) => clip(key, "mp4")) ? " has-clips" : ""}" data-on="${list[0][0]}">
${head}
${stage}</div>`;
}
// Phone section: the real phone capture playing next to the mobile promises.
function mobileSection(c) {
  const m = c.home.mobileSec;
  if (!m) return "";
  const pick = (ext) => media[`sc-m-chat-${c.lang}.${ext}`] || media[`sc-m-chat-en.${ext}`] || media[`sc-m-home-${c.lang}.${ext}`] || media[`sc-m-home-en.${ext}`];
  const src = pick("mp4"), poster = pick("webp");
  const screen = src ? `<video data-src="${src}"${poster ? ` poster="${poster}"` : ""} width="390" height="844" muted loop playsinline preload="none" aria-label="${esc(m.title)}"></video>` : "";
  return `<section id="mobile" class="mobile-band"><div class="wrap mobile-grid">
<div class="mobile-copy"><p class="eyebrow"><span class="sc-os" aria-hidden="true">${ICON_APPLE}${ICON_ANDROID}</span>${esc(m.eyebrow)}</p><h2>${esc(m.title)}</h2><p class="lead">${esc(m.lead)}</p>
<ul class="mobile-points">${m.points.map((point) => `<li>${ICON.check}<span>${esc(point)}</span></li>`).join("")}</ul>
<a class="btn" href="${url("mobile", c.lang)}">${esc(m.cta)}${ICON.arrow}</a></div>
<div class="mobile-device" aria-hidden="${screen ? "false" : "true"}"><div class="mobile-glow"></div><div class="mobile-phone">${screen}</div></div>
</div></section>`;
}
const player = (h, { src, cover, width, height, label, clip = false }) => clip
  ? `<div class="video clip"><video muted loop playsinline preload="metadata" poster="${cover}" data-src="${src}" width="${width}" height="${height}" aria-label="${esc(label)}"></video><button type="button" class="play" aria-pressed="false" aria-label="${esc(h.play)}" data-play="${esc(h.play)}" data-pause="${esc(h.pause)}"><svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22"><path class="i-play" fill="currentColor" d="M8 5v14l11-7z"/><path class="i-pause" fill="currentColor" d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg></button><button type="button" class="play full" aria-label="${esc(h.fullscreen)}"><svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button></div>`
  : `<div class="video player"><video src="${src}" poster="${cover}" width="${width}" height="${height}" controls muted loop playsinline preload="metadata" aria-label="${esc(label)}"></video></div>`;
const video = (c, h) => player(h, { src: media[`demo-${c.lang}.mp4`] || media["demo-en.mp4"], cover: poster(c), width: 1280, height: 800, label: h.video });
// Short loop of a feature page: clip-<key>-<lang>.mp4, poster = its shot-<key>-<lang>.webp screenshot.
const clipName = (key, lang) => (media[`clip-${key}-${lang}.mp4`] ? `clip-${key}-${lang}.mp4` : `clip-${key}-en.mp4`);
const clipVideo = (c, key, label) => { const cover = shotName(key, c.lang); const [, width, height] = /width="(\d+)" height="(\d+)"/.exec(size[cover]); return player(c.home.hero, { src: media[clipName(key, c.lang)], cover: media[cover], width, height, label, clip: true }); };
const preloadImage = (href) => `\n<link rel="preload" href="${href}" as="image" fetchpriority="high">`;
const featureCards = (c) => Object.keys(FEATURES).map((key) => {
  const f = c.features.pages[key];
  return `<a class="card link-card" href="${url(`feature-${key}`, c.lang)}"><p class="tag">${esc(f.tag)}</p><h3>${esc(f.title)}</h3><p>${esc(f.summary)}</p><span class="go" aria-hidden="true">→</span></a>`;
}).join("\n");

// ---------- Documentation ----------
const slugify = (text) => text.toLowerCase().replace(/<[^>]+>/g, "").replace(/&[a-z#0-9]+;/g, "").replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");
const DOC_SLUGS = new Set(DOC_GROUPS.flatMap((group) => group.pages.map((doc) => doc.slug)));
for (const slug of DOC_SLUGS) ROUTES[`doc-${slug}`] = Object.fromEntries(DOC_LANGS.map((lang) => [lang, `${ROUTES.docs[lang]}${slug}/`]));
const LEGAL_PAGES = { privacy: "privacy", terms: "terms", notice: "legal-notice", support: "support" };
const legalSrc = (key) => `docs/store/${LEGAL_PAGES[key]}.md`;
// Legal sources hold a French and an English section; each language gets its own page (Spanish and German fall back to English).
const LEGAL_LANGS = ["en", "fr"];
for (const [key, slug] of Object.entries(LEGAL_PAGES)) { const legalPath = `${slug === "legal-notice" ? "legal" : slug}/`; ROUTES[key] = { en: `/${legalPath}`, fr: `/fr/${legalPath}` }; }
let current = null;
// Relative link of a doc: to its page on the site if published, otherwise to the file on GitHub.
function resolveLink(href) {
  if (/^(https?:|mailto:|#)/.test(href)) return href;
  const [target, anchor] = href.split("#");
  const resolved = path.posix.normalize(path.posix.join(current.base || ".", target));
  const doc = resolved === "README.md" ? "introduction" : resolved === "CONTRIBUTING.md" ? "contributing" : (resolved.match(/^docs\/([\w-]+)\.md$/) || [])[1];
  if (doc && DOC_SLUGS.has(doc)) return `${ROUTES[`doc-${doc}`][current.lang]}${anchor ? `#${anchor}` : ""}`;
  return `${REPO}/${path.posix.extname(resolved) ? "blob" : "tree"}/main/${resolved}${anchor ? `#${anchor}` : ""}`;
}
const marked = new Marked({
  gfm: true,
  walkTokens(token) { if (token.type === "link") token.href = resolveLink(token.href); },
  renderer: {
    heading({ tokens, depth }) {
      const text = this.parser.parseInline(tokens);
      if (depth === 1) return "";
      let id = slugify(text) || "section";
      while (current.ids.has(id)) id += "-1";
      current.ids.add(id);
      if (depth <= 3) current.headings.push({ depth, id, text: text.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"') });
      return `<h${depth} id="${id}"><a class="anchor" href="#${id}" aria-hidden="true" tabindex="-1">#</a>${text}</h${depth}>\n`;
    },
    code({ text, lang }) {
      const language = (lang || "").split(/\s/)[0];
      const body = language && hljs.getLanguage(language) ? hljs.highlight(text, { language }).value : esc(text);
      return `<pre tabindex="0"><code${language ? ` class="language-${esc(language)}"` : ""}>${body}</code></pre>\n`;
    },
  },
});
const render = (text) => marked.parse(text).replace(/<table>/g, '<div class="table" tabindex="0"><table>').replace(/<\/table>/g, "</table></div>");
const plain = (html) => html.replace(/<pre[\s\S]*?<\/pre>/g, " ").replace(/<a class="anchor"[^>]*>#<\/a>/g, "").replace(/<[^>]+>/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

const DOCS = {};
for (const lang of DOC_LANGS) {
  DOCS[lang] = [];
  for (const group of DOC_GROUPS) for (const doc of group.pages) {
    // Page not translated yet: the English version, with a banner.
    const translated = fs.existsSync(path.join(root, doc[lang].src));
    const source = translated ? doc[lang] : doc.en;
    const text = cleanDoc(fs.readFileSync(path.join(root, source.src), "utf8"), doc.drop);
    const title = (text.match(/^# (.+)$/m) || [, doc.slug])[1].replace(/`/g, "");
    current = { lang, base: source.base, ids: new Set(), headings: [] };
    const html = render(text);
    DOCS[lang].push({ ...doc, group: group.id, title, html, markdown: text, translated, lastmod: gitLastMod(source.src), headings: current.headings, src: source.src, route: ROUTES[`doc-${doc.slug}`][lang] });
  }
}
const docTitle = (slug, lang) => DOCS[DOC_LANGS.includes(lang) ? lang : "en"].find((doc) => doc.slug === slug).title;

const searchIndex = {};
for (const lang of DOC_LANGS) {
  const entries = [];
  for (const doc of DOCS[lang]) {
    for (const part of doc.html.split(/(?=<h[23] id=")/)) {
      const head = part.match(/^<h[23] id="([^"]+)">([\s\S]*?)<\/h[23]>/);
      const text = plain(head ? part.slice(head[0].length) : part);
      if (!text && !head) continue;
      entries.push({ t: doc.title, h: head ? plain(head[2]) : "", u: `${doc.route}${head ? `#${head[1]}` : ""}`, x: text.slice(0, 400) });
    }
  }
  searchIndex[lang] = asset(`search-${lang}.json`, JSON.stringify(entries));
}
const docSearch = (c, id) => `<div class="doc-search" data-index="${searchIndex[c.lang]}" data-empty="${esc(c.docs.noResults)}" role="search">
<label class="sr" for="${id}">${esc(c.docs.search)}</label>${ICON.search}<input id="${id}" type="search" placeholder="${esc(id === "q-side" ? c.docs.searchShort : c.docs.search)}" autocomplete="off" spellcheck="false"><kbd aria-hidden="true">/</kbd>
<ul class="results" hidden></ul></div>`;
const docNav = (c, active) => DOC_GROUPS.map((group) => `<div class="doc-group"><h2>${esc(c.docs.groups[group.id])}</h2><ul>${DOCS[c.lang].filter((doc) => doc.group === group.id).map((doc) => `<li><a href="${doc.route}"${doc.slug === active ? ' aria-current="page"' : ""}>${esc(doc.title)}</a></li>`).join("")}</ul></div>`).join("");

function docPage(c, doc, index, list) {
  const prev = list[index - 1];
  const next = list[index + 1];
  const toc = doc.headings.filter((h) => h.depth === 2);
  const body = `<div class="wrap docs">
<aside class="doc-side">${docSearch(c, "q-side")}<nav aria-label="${esc(c.docs.nav)}">${docNav(c, doc.slug)}</nav></aside>
<article class="doc">
<details class="doc-mobile"><summary>${esc(c.docs.sections)}</summary><nav aria-label="${esc(c.docs.nav)}">${docNav(c, doc.slug)}</nav></details>
<p class="crumbs"><a href="${url("docs", c.lang)}">${esc(c.docs.home)}</a> › ${esc(c.docs.groups[doc.group])}</p>
<h1>${esc(doc.title)}</h1>
${doc.translated ? "" : `<p class="banner" lang="${c.lang}">${esc(c.docs.banner)}</p>`}
<div class="doc-body"${doc.translated ? "" : ' lang="en"'} data-copy="${esc(c.install.copy)}" data-copied="${esc(c.install.copied)}">
${doc.html}
</div>
<p class="edit"><a href="${REPO}/blob/main/${doc.src}">${esc(c.docs.edit)}</a></p>
<nav class="pager" aria-label="${esc(c.common.previous)} · ${esc(c.common.next)}">${prev ? `<a class="prev" href="${prev.route}"><small>${esc(c.common.previous)}</small><b>${esc(prev.title)}</b></a>` : "<span></span>"}${next ? `<a class="next" href="${next.route}"><small>${esc(c.common.next)}</small><b>${esc(next.title)}</b></a>` : ""}</nav>
</article>
<aside class="doc-toc">${toc.length > 1 ? `<nav aria-label="${esc(c.docs.onThisPage)}"><h2>${esc(c.docs.onThisPage)}</h2><ul>${toc.map((h) => `<li><a href="#${h.id}">${esc(h.text)}</a></li>`).join("")}</ul></nav>` : ""}</aside>
</div>`;
  const description = `${plain(doc.html).slice(0, 150).replace(/\s\S*$/, "")}…`;
  const docBreadcrumbs = [["Noyau", `${SITE}${url("home", c.lang)}`], [c.docs.title, `${SITE}${url("docs", c.lang)}`], [doc.title, `${SITE}${doc.route}`]];
  const faqItems = doc.slug === "faq" ? parseMarkdownFaq(doc.markdown) : [];
  return page({ c, key: `doc-${doc.slug}`, title: `${doc.title} · ${c.docs.title} Noyau`, description, body, main: ' class="doc-main"', noindex: !doc.translated, lastmod: doc.lastmod, schema: { breadcrumbs: docBreadcrumbs, article: { type: "TechArticle", headline: doc.title, dateModified: doc.lastmod }, faqItems } });
}

function docsHome(c) {
  const groups = DOC_GROUPS.map((group) => `<section class="card doc-card"><h2>${esc(c.docs.groups[group.id])}</h2><ul>${DOCS[c.lang].filter((doc) => doc.group === group.id).map((doc) => `<li><a href="${doc.route}">${esc(doc.title)}</a></li>`).join("")}</ul></section>`).join("\n");
  const body = `<section class="hero docs-hero"><div class="wrap narrow">
<p class="eyebrow">${esc(c.docs.home)}</p>
<h1>${esc(c.docs.title)}</h1>
<p class="lead">${esc(c.docs.lead)}</p>
${docSearch(c, "q-home")}
</div></section>
<section class="tight"><div class="wrap"><div class="doc-cards">${groups}</div></div></section>`;
  return page({ c, key: "docs", title: `${c.docs.title} · Noyau`, description: c.docs.description, body, schema: { breadcrumbs: [["Noyau", `${SITE}${url("home", c.lang)}`], [c.docs.title, `${SITE}${url("docs", c.lang)}`]] } });
}

// ---------- Site pages ----------
const CROSS = '<svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="m6 6 8 8M14 6l-8 8"/></svg>';
// Comparison rows visible up front on the home page; the others stay expandable (and all are in llms.txt).
const HOME_ROWS = 6;
function heroMotion(c) {
  const m = MOTION_REEL_COPY[c.lang] || MOTION_REEL_COPY.en;
  const s0 = m.scenes[0], s1 = m.scenes[1], s2 = m.scenes[2], s3 = m.scenes[3];
  const tabs = m.scenes.map((sc, i) => `<button type="button" class="mr-tab${i === 0 ? " on" : ""}" role="tab" aria-selected="${i === 0}" data-scene="${i}"><span>${esc(sc.tab)}</span><i></i></button>`).join("");
  return `<div class="motion-reel" data-scene="0" role="region" aria-label="${esc(m.aria)}">
<div class="mr-stage">
<div class="mr-glow" aria-hidden="true"></div>
<div class="mr-grid" aria-hidden="true"></div>
<div class="mr-top"><div class="mr-dots" aria-hidden="true"><i></i><i></i><i></i></div><span class="mr-pill"><b></b>noyau · local:4242</span><button type="button" class="mr-toggle" aria-pressed="false" data-play="${esc(m.play)}" data-pause="${esc(m.pause)}">${esc(m.pause)}</button></div>
<div class="mr-scenes">
<div class="mr-scene on" data-scene="0">
<p class="mr-kicker">${esc(s0.kicker)}</p>
<h2 class="mr-title">${esc(s0.headline)}</h2>
<div class="mr-handoff">
<div class="mr-card mr-a"><span class="mr-dot warn"></span><strong>${esc(s0.badgeA)}</strong></div>
<div class="mr-mem"><span class="mr-mem-h">${esc(s0.memTitle)}</span><ul>${s0.memItems.map((it) => `<li>${ICON.check}<span>${esc(it)}</span></li>`).join("")}</ul></div>
<div class="mr-card mr-b"><span class="mr-dot ok"></span><strong>${esc(s0.badgeB)}</strong></div>
</div>
</div>
<div class="mr-scene" data-scene="1">
<p class="mr-kicker">${esc(s1.kicker)}</p>
<h2 class="mr-title">${esc(s1.headline)}</h2>
<div class="mr-team">
${s1.agents.map(([role, eng, st], i) => `<div class="mr-agent" style="--i:${i}"><span class="mr-dot ok"></span><div><strong>${esc(role)}</strong><small>${esc(eng)}</small></div><em>${esc(st)}</em></div>`).join("")}
</div>
<p class="mr-pulse">${esc(s1.pulse)}</p>
</div>
<div class="mr-scene" data-scene="2">
<p class="mr-kicker">${esc(s2.kicker)}</p>
<h2 class="mr-title">${esc(s2.headline)}</h2>
<div class="mr-auto">
<div class="mr-nodes">${s2.nodes.map((n, i) => `<span style="--i:${i}">${esc(n)}</span>`).join("")}</div>
<div class="mr-phone-ping"><div class="mr-ping-h"><i></i><span>${esc(s2.notifApp)}</span></div><strong>${esc(s2.notifTitle)}</strong><p>${esc(s2.notifBody)}</p><div class="mr-ping-a"><span class="mr-yes">${esc(s2.btnYes)}</span><span class="mr-no">${esc(s2.btnEdit)}</span></div></div>
</div>
</div>
<div class="mr-scene" data-scene="3">
<p class="mr-kicker">${esc(s3.kicker)}</p>
<h2 class="mr-title">${esc(s3.headline)}</h2>
<div class="mr-ent">
<div class="mr-sso">${s3.sso.map((p) => `<span>${esc(p)}</span>`).join("")}</div>
<div class="mr-members">${s3.members.map(([who, right, auth], i) => `<div class="mr-mem-row" style="--i:${i}"><strong>${esc(who)}</strong><span>${esc(right)}</span><em>${esc(auth)}</em></div>`).join("")}</div>
</div>
</div>
</div>
</div>
<div class="mr-tabs" role="tablist">${tabs}</div>
</div>`;
}

function home(c) {
  const h = c.home;
  const proof = h.hero.proof.map((item) => `<li>${ICON.check}<span>${esc(item)}</span></li>`).join("");
  const pains = h.pains.items.map(([before, after]) => `<li><p class="pain-before"><span class="sr">${esc(h.pains.without)} : </span>${CROSS}<span>${esc(before)}</span></p><p class="pain-after"><span class="sr">${esc(h.pains.with)} : </span>${ICON.check}<span>${esc(after)}</span></p></li>`).join("\n");
  const steps = h.steps.items.map(([title, text], index) => `<li><span class="step-n" aria-hidden="true">${index + 1}</span><h3>${esc(title)}</h3><p>${esc(text)}</p></li>`).join("");
  const diff = h.diff.items.map((item, index) => `<article class="feature${index % 2 ? " flip" : ""}${item.phone ? " is-phone" : ""}">
<div class="feature-text"><p class="tag">${esc(item.tag)}</p><h3>${esc(item.title)}</h3><p>${esc(item.text)}</p><a class="more" href="${url(`feature-${item.feature}`, c.lang)}">${esc(c.common.learnMore)} →</a></div>
<div class="feature-art" aria-hidden="true">${artFor(item.img, h.art)}</div>
</article>`).join("\n");
  const head = h.compare.head.map((cell) => `<th scope="col">${esc(cell)}</th>`).join("");
  const table = (rows) => `<div class="table" tabindex="0" role="region" aria-label="${esc(h.compare.title)}"><table><thead><tr>${head}</tr></thead><tbody>
${rows.map(([label, ...cells]) => `<tr><th scope="row">${esc(label)}</th>${cells.map((cell) => `<td>${esc(cell)}</td>`).join("")}</tr>`).join("\n")}
</tbody></table></div>`;
  const extra = h.compare.rows.slice(HOME_ROWS);
  const faq = h.faq.items.map(([question, answer]) => `<details><summary>${esc(question)}</summary><p>${esc(answer)}</p></details>`).join("\n");
  const demo = (label) => `<a class="btn" href="${DEMO}?tour=1&amp;lang=${demoLang(c.lang)}">${esc(label)}</a>`;
  const get = (label) => `<a class="btn primary" href="${url("download", c.lang)}">${esc(label)}</a>`;
  const aud = AUDIENCES_COPY[c.lang] || AUDIENCES_COPY.en;
  const thumbName = (key) => (media[`hero-${key}-${c.lang}.webp`] ? `hero-${key}-${c.lang}.webp` : `hero-${key}-en.webp`);
  const clipUrl = (key) => media[`sc-${key}-${c.lang}.mp4`] || media[`sc-${key}-en.mp4`];
  const audienceCards = aud.cards.map((card, index) => {
    const href = card.demo ? `${DEMO}?tour=1&amp;lang=${demoLang(c.lang)}` : url(card.route, c.lang);
    const posterUrl = media[thumbName(card.media)];
    const videoSrc = clipUrl(card.media);
    const mediaHtml = videoSrc
      ? `<video autoplay muted loop playsinline preload="metadata" poster="${posterUrl}" aria-label="${esc(card.title)}"><source src="${videoSrc}" type="video/mp4"></video>`
      : shot(thumbName(card.media), card.title);
    return `<article class="card audience-card audience-${index}">
<div class="audience-media">${mediaHtml}</div>
<div class="audience-body">
<p class="audience-badge">${esc(card.badge)}</p>
<h3>${esc(card.title)}</h3>
<p class="audience-line">${esc(card.line)}</p>
<a class="more audience-cta" href="${href}">${esc(card.cta)} →</a>
</div>
</article>`;
  }).join("\n");
  const engineTrack = h.engines.list.map(engineBadge).join(" ");
  const stackTrack = ENTERPRISE_STACK.map((name) => `<span>${esc(name)}</span>`).join("");
  const auto = aud.auto;
  const autoBento = `<section id="automations" class="band auto-band"><div class="wrap">
<div class="section-head center"><p class="eyebrow">${esc(auto.eyebrow)}</p><h2>${esc(auto.title)}</h2><p class="lead">${esc(auto.lead)}</p></div>
<div class="grid three auto-grid">
<article class="card auto-card">
<div class="auto-visual auto-nodes">${auto.connectPills.map((p) => `<span>${esc(p)}</span>`).join("")}<b class="auto-hub">Noyau</b></div>
<h3>${esc(auto.connectTitle)}</h3>
<p class="audience-line">${esc(auto.connectLine)}</p>
</article>
<article class="card auto-card">
<div class="auto-visual auto-timeline">${auto.scheduleRows.map(([time, task, state], i) => `<div class="auto-row"><time>${esc(time)}</time><span>${esc(task)}</span><em class="auto-st st-${i}">${esc(state)}</em></div>`).join("")}</div>
<h3>${esc(auto.scheduleTitle)}</h3>
<p class="audience-line">${esc(auto.scheduleLine)}</p>
</article>
<article class="card auto-card">
<div class="auto-visual auto-ping"><div class="ping-card"><div class="ping-top"><i></i><strong>${esc(auto.pingApp)}</strong></div><p>${esc(auto.pingMsg)}</p><div class="ping-btns"><span class="ping-go">${esc(auto.pingApprove)}</span><span class="ping-edit">${esc(auto.pingEdit)}</span></div></div></div>
<h3>${esc(auto.pingTitle)}</h3>
<p class="audience-line">${esc(auto.pingLine)}</p>
</article>
</div>
</div></section>`;
  const heroCopy = `<div class="hero-copy">
${hero(h.hero, `<a class="hero-src" href="${REPO}" target="_blank" rel="noopener">${ICON.github || ""}${esc(h.hero.source)} ↗</a><a class="btn primary" data-os-download${dlData(c)} href="${url("download", c.lang)}">${Object.entries(OS_ICONS).map(([os, icon]) => `<span class="dl-os" data-os="${os}" hidden>${icon}</span>`).join("")}<span class="dl-label">${esc(h.hero.install)}</span>${ICON.arrow}</a><a class="btn" href="${DEMO}?tour=1&amp;lang=${demoLang(c.lang)}">${ICON.play}${esc(h.hero.tour)}</a>`)}
<div class="hero-cmd"><span aria-hidden="true">$</span><code id="hero-cmd">${esc(INSTALL.unix)}</code><button type="button" class="hc-copy" data-copy-target="hero-cmd" data-copied="${esc(c.install.copied)}">${esc(c.install.copy)}</button></div>
<ul class="proof">${proof}</ul>
</div>`;
  const body = `<section class="hero home-hero sig cine-hero"><div class="cine-core" aria-hidden="true">${ORBIT}<span class="cine-dot"></span></div><div class="wrap">
${heroCopy}
${heroShow(c)}
<div class="marquee-wrap" aria-label="${esc(h.engines.label)}"><p class="marquee-label">${esc(h.engines.label)}</p><div class="marquee"><div class="marquee-track engines-track">${engineTrack}<span aria-hidden="true" class="marquee-dup">${engineTrack}</span></div></div></div>
</div></section>
${mobileSection(c)}
<section class="stats-band"><div class="wrap">
<ul class="stats">${h.stats.map(([n, label]) => `<li><b>${esc(n)}</b><span>${esc(label)}</span></li>`).join("")}</ul>
<div class="stack-strip"><p>${esc(aud.stackLabel)}</p><div class="marquee"><div class="marquee-track stack-track">${stackTrack}<span aria-hidden="true" class="marquee-dup">${stackTrack}</span></div></div></div>
</div></section>
<section id="audiences" class="audiences-band"><div class="wrap">
<div class="section-head center"><p class="eyebrow">${esc(aud.eyebrow)}</p><h2>${esc(aud.title)}</h2><p class="lead">${esc(aud.lead)}</p></div>
<div class="grid three audiences">${audienceCards}</div>
</div></section>
${autoBento}
<section id="features"><div class="wrap">
<div class="section-head center"><h2>${esc(h.diff.title)}</h2><p class="lead">${esc(h.diff.lead)}</p></div>
${diff}
</div></section>
<section id="install" class="band"><div class="wrap">
<div class="section-head center"><h2>${esc(h.steps.title)}</h2><p class="lead">${esc(h.steps.lead)}</p></div>
<div class="home-install">${installBox(c)}</div>
</div></section>
<section id="compare"><div class="wrap">
<div class="section-head center"><h2>${esc(h.compare.title)}</h2><p class="lead">${esc(h.compare.lead)}</p></div>
${table(h.compare.rows.slice(0, HOME_ROWS))}
${extra.length ? `<details class="compare-more"><summary>${esc(h.compareAll.replace("{0}", extra.length))}</summary>${table(extra)}</details>` : ""}
<p class="citable">${esc(SEO_COPY[c.lang].homeCitable)}</p>
<div class="doc-links"><a class="doc-link" href="${url("features", c.lang)}">${esc(aud.allFeatures)} →</a><a class="doc-link" href="${url("compare", c.lang)}">${esc(SEO_COPY[c.lang].navCompare)} →</a>${Object.keys(COMPARISONS).map((key) => `<a class="doc-link" href="${url(`compare-${key}`, c.lang)}">${esc(SEO_COPY[c.lang].comparisons[key].eyebrow)}</a>`).join("")}${pageLink("doc-why-noyau", c, `${h.compare.more} →`, ' class="doc-link"')}</div>
</div></section>
<section id="faq" class="band"><div class="wrap narrow">
<h2>${esc(h.faq.title)}</h2>
<div class="faq">${faq}</div>
</div></section>
${cta(h.cta, `${get(h.cta.install)}${demo(h.cta.tour)}`, tiles("cta-tiles"))}`;
  return page({ c, key: "home", title: h.title, description: h.description, body, schema: { software: true, faqItems: h.faq.items } });
}

function featuresIndex(c) {
  const f = c.features;
  const cards = Object.keys(FEATURES).map((key) => {
    const p = f.pages[key];
    return `<a class="card feature-card" href="${url(`feature-${key}`, c.lang)}"><div class="thumb${p.heroPhone ? " phone" : ""}">${shot(shotName(p.clip || p.hero || "quota", c.lang), "")}</div><div class="feature-card-text"><p class="tag">${esc(p.tag)}</p><h2>${esc(p.title)}</h2><p>${esc(p.summary)}</p></div></a>`;
  }).join("\n");
  const actions = `<a class="btn primary" href="${DEMO}?tour=1&amp;lang=${demoLang(c.lang)}">${esc(f.cta.tour)}</a><a class="btn" href="${url("download", c.lang)}">${esc(f.cta.download)}</a>`;
  const body = `<section class="hero"><div class="wrap">
${hero(f.hero, actions)}
<p class="note">${esc(f.demo)}</p>
</div></section>
<section class="tight"><div class="wrap"><div class="feature-grid">${cards}</div></div></section>`;
  return page({ c, key: "features", title: f.title, description: f.description, body, schema: { software: true, breadcrumbs: [["Noyau", `${SITE}${url("home", c.lang)}`], [c.nav.features, `${SITE}${url("features", c.lang)}`]] } });
}

function featurePage(c, key) {
  const f = c.features;
  const p = f.pages[key];
  const keys = Object.keys(FEATURES);
  const index = keys.indexOf(key);
  const prev = keys[index - 1];
  const next = keys[index + 1];
  const visual = p.video ? video(c, c.home.hero) : p.clip ? clipVideo(c, p.clip, p.heroAlt) : `<div class="shot${p.heroPhone ? " phone" : ""}">${shot(shotName(p.hero, c.lang), p.heroAlt, ' fetchpriority="high"')}</div>`;
  const sections = p.sections.map((s, i) => {
    const side = s.clip ? clipVideo(c, s.clip, s.alt) : s.img ? `<div class="shot">${shot(shotName(s.img, c.lang), s.alt)}</div>` : s.code ? `<div class="code-card"><pre tabindex="0"><code id="code-${key}-${i}">${esc(s.code)}</code></pre><button type="button" class="btn copy small" data-copy-target="code-${key}-${i}" data-copied="${esc(c.install.copied)}">${esc(c.install.copy)}</button></div>` : "";
    return `<article class="feature${side ? "" : " text-only"}${i % 2 ? " flip" : ""}">
<div class="feature-text"><h2>${esc(s.title)}</h2><p>${esc(s.text)}</p>${s.points ? ticks(s.points) : ""}</div>
${side}
</article>`;
  }).join("\n");
  const docs = p.docs.map((slug) => pageLink(`doc-${slug}`, c, docTitle(slug, c.lang), ' class="doc-link"')).join("") + (p.mobileLink ? pageLink("mobile", c, p.mobileLink, ' class="doc-link"') : "");
  const step = (target, cls, label) => `<a class="${cls}" href="${target ? url(`feature-${target}`, c.lang) : url("features", c.lang)}"><small>${esc(label)}</small><b>${esc(target ? f.pages[target].tag : c.common.allFeatures)}</b></a>`;
  const body = `<section class="hero feature-hero"><div class="wrap">
<p class="crumbs"><a href="${url("features", c.lang)}">${esc(c.nav.features)}</a> › ${esc(p.tag)}</p>
<h1>${esc(p.title)}</h1>
<p class="lead">${esc(p.lead)}</p>
<div class="actions"><a class="btn primary" href="${DEMO}?tour=1&amp;lang=${demoLang(c.lang)}">${esc(f.cta.tour)}</a><a class="btn" href="${url("download", c.lang)}">${esc(f.cta.download)}</a></div>
<div class="feature-media${p.heroPhone ? " is-phone" : ""}">${visual}</div>
</div></section>
<section class="tight"><div class="wrap">
${sections}
</div></section>
<section class="band"><div class="wrap narrow">
<h2>${esc(c.common.inDocs)}</h2>
<div class="doc-links">${docs}</div>
</div></section>
<section class="tight"><div class="wrap narrow">
<nav class="pager" aria-label="${esc(c.nav.features)}">${step(prev, "prev", c.common.previous)}${step(next, "next", c.common.next)}</nav>
</div></section>`;
  return page({ c, key: `feature-${key}`, title: `${p.tag} · Noyau`, description: p.description, body, preload: preloadImage(p.video ? poster(c) : media[shotName(p.clip || p.hero, c.lang)]), schema: { breadcrumbs: [["Noyau", `${SITE}${url("home", c.lang)}`], [c.nav.features, `${SITE}${url("features", c.lang)}`], [p.tag, `${SITE}${url(`feature-${key}`, c.lang)}`]] } });
}

function personal(c) {
  const p = c.personal;
  const body = `<section class="hero split-hero"><div class="wrap">
<div>${hero(p.hero, `<a class="btn primary" href="#install">${esc(p.hero.install)}</a><a class="btn" href="${url("pricing", c.lang)}">${esc(p.hero.pricing)}</a>`)}</div>
<div class="shot phone">${shot(shotName("phone", c.lang), p.uses.items[0][0], ' fetchpriority="high"')}</div>
</div></section>
<section class="band"><div class="wrap">
<h2>${esc(p.uses.title)}</h2>
<div class="grid">${p.uses.items.map(([title, text]) => `<article class="card"><h3>${esc(title)}</h3><p>${esc(text)}</p></article>`).join("\n")}</div>
</div></section>
<section><div class="wrap">
<h2>${esc(p.steps.title)}</h2>
<ol class="steps">${p.steps.items.map(([title, text]) => `<li><h3>${esc(title)}</h3><p>${esc(text)}</p></li>`).join("")}</ol>
</div></section>
${p.relay ? `<section class="band" id="noyau-home"><div class="wrap">
<h2>${esc(p.relay.title)}</h2>
<p class="lead">${esc(p.relay.lead)}</p>
<div class="grid">${p.relay.items.map(([title, text]) => `<article class="card"><h3>${esc(title)}</h3><p>${esc(text)}</p></article>`).join("\n")}</div>
<p>${esc(p.relay.note)} <a href="${url("pricing", c.lang)}">${esc(p.hero.pricing)}</a></p>
</div></section>` : ""}
<section><div class="wrap narrow">
<h2>${esc(p.needs.title)}</h2>
<ul class="ticks large">${p.needs.items.map((item) => `<li>${ICON.check}<span>${esc(item)}</span></li>`).join("")}</ul>
</div></section>
<section id="install"><div class="wrap narrow">
<h2>${esc(c.install.title)}</h2>
<p class="lead">${esc(c.install.lead)}</p>
${installBox(c)}
</div></section>
${cta(p.cta, `<a class="btn primary" href="${url("pricing", c.lang)}">${esc(p.cta.pricing)}</a>`)}`;
  return page({ c, key: "personal", title: p.title, description: p.description, body, schema: { software: true, breadcrumbs: [["Noyau", `${SITE}${url("home", c.lang)}`], [c.nav.personal, `${SITE}${url("personal", c.lang)}`]] } });
}

function pricing(c) {
  const p = c.pricing;
  const plans = p.plans.map((plan) => `<article class="plan${plan.featured ? " featured" : ""}">
<h2>${esc(plan.name)}${plan.badge ? ` <span class="badge">${esc(plan.badge)}</span>` : ""}</h2>
<p class="price"><b>${esc(plan.price)}</b> <span>${esc(plan.per)}</span></p>
<p>${esc(plan.text)}</p>
${ticks(plan.items)}
<a class="btn${plan.featured ? " primary" : ""}" href="${plan.href === "download" ? url("download", c.lang) : esc(plan.href)}">${esc(plan.cta)}</a>
</article>`).join("\n");
  const faq = p.faq.items.map(([question, answer]) => `<details><summary>${esc(question)}</summary><p>${esc(answer)}</p></details>`).join("\n");
  const body = `<section class="hero"><div class="wrap">
${hero(p.hero)}
<div class="plans">${plans}</div>
</div></section>
<section id="faq" class="band"><div class="wrap narrow">
<h2>${esc(p.faq.title)}</h2>
<div class="faq">${faq}</div>
</div></section>`;
  const offers = [
    { "@type": "Offer", name: p.plans[0].name, price: "0", priceCurrency: "EUR", availability: "https://schema.org/InStock", url: `${SITE}${url("download", c.lang)}` },
    { "@type": "Offer", name: p.plans[1].name, price: "7.50", priceCurrency: "EUR", availability: "https://schema.org/PreOrder", url: `${SITE}${url("pricing", c.lang)}` },
  ];
  return page({ c, key: "pricing", title: p.title, description: p.description, body, schema: { software: true, offers, faqItems: p.faq.items, breadcrumbs: [["Noyau", `${SITE}${url("home", c.lang)}`], [c.nav.pricing, `${SITE}${url("pricing", c.lang)}`]] } });
}

const ICON_WINDOWS = '<svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M3 5.1 10.4 4v7.1H3zm8.4-1.3L21 2.4v8.7h-9.6zM3 12.1h7.4v7.1L3 18.1zm8.4 0H21v8.6l-9.6-1.4z"/></svg>';
const ICON_LINUX = '<svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path fill-rule="evenodd" d="M12 2c-2.2 0-3.6 1.9-3.6 4.4 0 1.5-.6 2.6-1.6 4C5.5 12.2 4.5 14.3 4.5 16.5c0 .7.1 1.3.3 1.9L3.3 20c-.3.4 0 1 .5 1h3.6c1.3.7 2.8 1 4.6 1s3.3-.3 4.6-1h3.6c.5 0 .8-.6.5-1l-1.5-1.6c.2-.6.3-1.2.3-1.9 0-2.2-1-4.3-2.3-6.1-1-1.4-1.6-2.5-1.6-4C15.6 3.9 14.2 2 12 2zm0 9c1.9 0 3.5 2.2 3.5 5S13.9 20.5 12 20.5 8.5 18.8 8.5 16s1.6-5 3.5-5zM10.5 6.5a.9.9 0 1 0 0 1.8.9.9 0 0 0 0-1.8zm3 0a.9.9 0 1 0 0 1.8.9.9 0 0 0 0-1.8z"/></svg>';
const ICON_PHONE = '<svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M10.5 18.5h3"/></svg>';
const ICON_TERMINAL = '<svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="4" width="19" height="16" rx="2.5"/><path d="m7 9 3 3-3 3M12.5 15H17"/></svg>';
const RELEASES = `${REPO}/releases`;
const OS_ICONS = { macos: ICON_APPLE.replace('width="14" height="14"', 'width="17" height="17"'), windows: ICON_WINDOWS.replace('width="22" height="22"', 'width="16" height="16"'), linux: ICON_LINUX.replace('width="22" height="22"', 'width="17" height="17"') };
// First published file among the candidates for an OS: [suffix, label] or null.
const pickFile = (os, ...suffixes) => { for (const suffix of suffixes) { const file = DESKTOP.files[os].find(([name]) => name === suffix); if (file) return file; } return null; };
const dlLink = (os, file, label) => `<a href="${desktopUrl(os, file[0])}">${esc(label || file[1])}</a>`;
// Direct installer per desktop OS, used by the download cards and the OS-aware home button.
const primaryFile = { macos: () => pickFile("macos", "mac-arm64.dmg", "mac-universal.dmg"), windows: () => pickFile("windows", "setup-x64.exe"), linux: () => pickFile("linux", "amd64.deb", "linux-x86_64.AppImage") };
const dlData = (c) => Object.entries(primaryFile).map(([os, get]) => { const file = get(); return file ? ` data-dl-${os}="${desktopUrl(os, file[0])}" data-dl-label-${os}="${esc(c.home.hero.dl[os])}"` : ""; }).join("");

function dlCards(c) {
  const a = c.download.apps, dl = c.home.hero.dl;
  const card = (os, icon, name, inner) => `<article class="dl-card" data-os="${os}"><header><span class="dl-icon">${icon}</span><h3>${esc(name)}</h3>${os in primaryFile ? `<span class="badge">${esc(a.stable)}</span>` : ""}</header>${inner}</article>`;
  const button = (os, file, label) => file ? `<a class="btn primary" href="${desktopUrl(os, file[0])}" download>${OS_ICONS[os]}${esc(label)}</a>` : `<a class="btn primary" href="${RELEASES}" rel="noopener">${OS_ICONS[os]}${esc(label)} ↗</a>`;
  const alt = (question, links) => links.length ? `<p class="dl-alt">${esc(question)} ${links.join(` ${esc(a.or)} `)}</p>` : "";
  const mac = primaryFile.macos(), win = primaryFile.windows(), deb = pickFile("linux", "amd64.deb"), image = pickFile("linux", "linux-x86_64.AppImage");
  const macX64 = pickFile("macos", "mac-x64.dmg"), winArm = pickFile("windows", "setup-arm64.exe"), portable = pickFile("windows", "portable.exe");
  const armDeb = pickFile("linux", "arm64.deb"), armImage = pickFile("linux", "linux-arm64.AppImage"), apk = pickFile("android", "android.apk");
  const linuxPrimary = deb || image;
  const dlCmd = (key, label) => `<div class="dl-cmd">${label ? `<small>${esc(label)}</small>` : ""}<code id="dl-${key}">${esc(INSTALL[key])}</code><button type="button" class="hc-copy" data-copy-target="dl-${key}" data-copied="${esc(c.install.copied)}">${esc(c.install.copy)}</button></div>`;
  const cards = [
    card("macos", ICON_APPLE.replace(/width="14" height="14"/, 'width="22" height="22"'), "macOS", `${button("macos", mac, dl.macos)}<p class="dl-sub">${esc(mac?.[0] === "mac-arm64.dmg" ? a.macos.sub : mac ? mac[1] : a.macos.sub)}</p>${alt(a.macos.alt, macX64 ? [dlLink("macos", macX64, a.macos.altLink)] : [])}`),
    card("windows", ICON_WINDOWS, "Windows", `${button("windows", win, dl.windows)}<p class="dl-sub">${esc(a.windows.sub)}</p><p class="dl-sub">${esc(a.windows.first)}</p>${alt(a.windows.alt, [winArm && dlLink("windows", winArm, a.windows.arm), portable && dlLink("windows", portable, a.windows.portable)].filter(Boolean))}`),
    card("linux", ICON_LINUX, "Linux", `${button("linux", linuxPrimary, `${dl.linux}${linuxPrimary?.[0] === "amd64.deb" ? " (.deb)" : ""}`)}<p class="dl-sub">${esc(linuxPrimary?.[0] === "amd64.deb" ? a.linux.sub : "AppImage x86_64")}</p>${deb && image ? `<p class="dl-sub">${dlLink("linux", image, "AppImage")} · ${esc(a.linux.appimage)}</p>` : ""}${alt(a.linux.alt, [armDeb && dlLink("linux", armDeb, a.linux.armDeb), armImage && dlLink("linux", armImage, a.linux.armImage)].filter(Boolean))}`),
    card("mobile", ICON_PHONE, a.mobile.name, `<div class="dl-mobile"><a class="btn" href="${url("mobile", c.lang)}">${ICON_APPLE}${esc(a.mobile.ios)}</a>${apk ? `<a class="btn" href="${desktopUrl("android", apk[0])}" download>${ICON_ANDROID}${esc(a.mobile.android)} · ${esc(a.mobile.apk)}</a>` : `<a class="btn" href="${url("mobile", c.lang)}">${ICON_ANDROID}${esc(a.mobile.android)}</a>`}</div><p class="dl-sub">${esc(a.mobile.web)}. ${esc(a.mobile.soon)}</p>`),
    card("terminal", ICON_TERMINAL, a.terminal.name, `<div class="dl-term"><div><p class="dl-sub">${esc(a.terminal.lead)}</p>${dlCmd("unix", "macOS, Linux")}${dlCmd("windows", "Windows")}</div><div><p class="dl-sub">${esc(a.terminal.once)}</p>${dlCmd("npx", "")}</div></div>`),
  ];
  return `<div class="dl-grid">${cards.join("\n")}</div>
<p class="dl-all"><a href="${RELEASES}" rel="noopener">${esc(a.all)} ↗</a> · ${pageLink("doc-desktop", c, `${c.download.desktop.link} →`)}</p>`;
}

function download(c) {
  const d = c.download;
  const tabs = d.systems.map((s) => `<a class="os-tab" href="#${s.id}" data-os="${s.id}">${esc(s.name)}<small class="detected" hidden>${esc(d.detected)}</small></a>`).join("");
  const panels = d.systems.map((s) => `<section class="os" id="${s.id}" data-os="${s.id}" aria-labelledby="h-${s.id}">
<h2 id="h-${s.id}">${esc(s.name)}</h2>
<p>${esc(s.req)}</p>
<div class="code-card"><pre tabindex="0"><code id="cmd-${s.id}">${esc(s.code || INSTALL[s.cmd])}</code></pre><button type="button" class="btn copy small" data-copy-target="cmd-${s.id}" data-copied="${esc(c.install.copied)}">${esc(c.install.copy)}</button></div>
${s.alt ? `<p class="code-alt">${esc(s.alt.label)}</p>
<div class="code-card"><pre tabindex="0"><code id="cmd-${s.id}-alt">${esc(s.alt.code)}</code></pre><button type="button" class="btn copy small" data-copy-target="cmd-${s.id}-alt" data-copied="${esc(c.install.copied)}">${esc(c.install.copy)}</button></div>` : ""}
${ticks(s.points)}
</section>`).join("\n");
  const cli = d.cli.rows.map(([cmd, text]) => `<tr><th scope="row"><code>${esc(cmd)}</code></th><td>${esc(text)}</td></tr>`).join("");
  const body = `<section class="hero"><div class="wrap narrow">
${hero(d.hero)}
</div></section>
<section class="tight"><div class="wrap">
${dlCards(c)}
</div></section>
<section class="band"><div class="wrap">
<h2>${esc(d.after.title)}</h2>
<ol class="steps">${d.after.items.map(([title, text], index) => `<li id="step-${index + 1}"><h3>${esc(title)}</h3><p>${esc(text)}</p></li>`).join("")}</ol>
</div></section>
<section id="server"><div class="wrap narrow">
<details class="dev-install"><summary><h2>${esc(d.apps.server)}</h2></summary>
<div class="systems"><nav class="os-tabs" aria-label="${esc(d.apps.server)}">${tabs}</nav>${panels}</div>
${pageLink("doc-install", c, `${d.docsLink} →`, ' class="more"')}
<h3>${esc(d.cli.title)}</h3>
<p>${esc(d.cli.lead)}</p>
<div class="table" tabindex="0" role="region" aria-label="${esc(d.cli.title)}"><table class="compact"><tbody>${cli}</tbody></table></div>
</details>
</div></section>
<section class="band"><div class="wrap narrow">
<h2>${esc(d.requirements.title)}</h2>
<ul class="ticks large">${d.requirements.items.map((item) => `<li>${ICON.check}<span>${esc(item)}</span></li>`).join("")}</ul>
</div></section>`;
  return page({ c, key: "download", title: d.title, description: d.description, body, schema: { software: true, breadcrumbs: [["Noyau", `${SITE}${url("home", c.lang)}`], [c.nav.download, `${SITE}${url("download", c.lang)}`]], howTo: { name: d.hero.title, description: d.description, totalTime: "PT3M", steps: d.after.items } } });
}

function mobile(c) {
  const m = c.mobile;
  const steps = (os, index) => `<article id="step-${index + 1}" class="card"><h3>${esc(os.name)}</h3><ol class="numbered">${os.steps.map((step) => `<li>${esc(step)}</li>`).join("")}</ol></article>`;
  const body = `<section class="hero split-hero"><div class="wrap">
<div>${hero(m.hero, `<a class="btn primary" href="#pwa">${esc(m.pwa.title)}</a><a class="btn" href="${DEMO}?tour=1&amp;lang=${demoLang(c.lang)}">${esc(m.tour)}</a>`)}</div>
<div class="shot phone">${shot(shotName("phone", c.lang), m.hero.title, ' fetchpriority="high"')}</div>
</div></section>
<section class="band"><div class="wrap">
<h2>${esc(m.stores.title)}</h2>
<p class="lead">${esc(m.stores.text)}</p>
<div class="stores"><div class="store"><b>${esc(m.stores.ios)}</b><span class="badge">${esc(m.stores.soon)}</span></div><div class="store"><b>${esc(m.stores.android)}</b><span class="badge">${esc(m.stores.soon)}</span></div></div>
</div></section>
<section id="pwa"><div class="wrap">
<h2>${esc(m.pwa.title)}</h2>
<p class="lead">${esc(m.pwa.lead)}</p>
<div class="grid two">${steps(m.pwa.ios, 0)}${steps(m.pwa.android, 1)}</div>
${pageLink("doc-remote-access", c, `${m.remote} →`, ' class="more"')}
</div></section>
<section class="band"><div class="wrap">
<h2>${esc(m.items.title)}</h2>
<div class="grid">${m.items.list.map(([title, text]) => `<article class="card"><h3>${esc(title)}</h3><p>${esc(text)}</p></article>`).join("\n")}</div>
</div></section>`;
  return page({ c, key: "mobile", title: m.title, description: m.description, body, schema: { software: true, breadcrumbs: [["Noyau", `${SITE}${url("home", c.lang)}`], [c.footer.mobile, `${SITE}${url("mobile", c.lang)}`]], howTo: { name: m.pwa.title, description: m.pwa.lead, totalTime: "PT2M", steps: [[m.pwa.ios.name, m.pwa.ios.steps.join(" ")], [m.pwa.android.name, m.pwa.android.steps.join(" ")]] } } });
}

function changelog(c) {
  const l = c.changelog;
  const dates = new Intl.DateTimeFormat(c.locale.replace("_", "-"), { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const entries = CHANGELOG.map((entry) => {
    const text = entry[c.lang] || entry.en;
    const id = `v${entry.to.replace(/\./g, "-")}`;
    return `<article class="release" id="${id}">
<div class="release-meta"><time datetime="${entry.end}">${esc(dates.formatRange(new Date(entry.start), new Date(entry.end)))}</time><span>${esc(l.versions)} ${esc(entry.from)} → ${esc(entry.to)}</span></div>
<div class="release-body"><h2><a href="#${id}">${esc(text.title)}</a></h2><ul>${text.items.map((item) => `<li>${esc(item)}</li>`).join("")}</ul></div>
</article>`;
  }).join("\n");
  const body = `<section class="hero"><div class="wrap narrow">
${hero(l.hero)}
</div></section>
<section class="tight"><div class="wrap narrow">
${entries}
<a class="more" href="${REPO}/commits/main">${esc(l.source)} →</a>
</div></section>`;
  const releaseList = {
    "@type": "ItemList",
    name: l.hero.title,
    numberOfItems: CHANGELOG.length,
    itemListElement: CHANGELOG.map((entry, index) => {
      const text = entry[c.lang] || entry.en;
      const id = `v${entry.to.replace(/\./g, "-")}`;
      return {
        "@type": "ListItem",
        position: index + 1,
        url: `${SITE}${url("changelog", c.lang)}#${id}`,
        item: {
          "@type": "SoftwareApplication",
          name: `Noyau ${entry.to}`,
          applicationCategory: "DeveloperApplication",
          operatingSystem: "Linux, macOS, Windows (WSL2), Docker",
          softwareVersion: entry.to,
          datePublished: entry.end,
          releaseNotes: `${text.title}: ${text.items.join(" ")}`,
        },
      };
    }),
  };
  return page({ c, key: "changelog", title: l.title, description: l.description, body, schema: { software: true, breadcrumbs: [["Noyau", `${SITE}${url("home", c.lang)}`], [c.footer.changelog, `${SITE}${url("changelog", c.lang)}`]], extra: [releaseList] } });
}

// One page per language, cut from the bilingual source; the "À publier sur …" line stays internal.
function legalPage(key, lang) {
  const c = COPY[lang];
  const source = fs.readFileSync(path.join(root, legalSrc(key)), "utf8").split("\n").filter((line) => !/^À publier sur/.test(line)).join("\n");
  const [fr, en] = (source.match(/^# (.+)$/m) || [, c.privacy.title])[1].split(" / ");
  const title = (lang === "fr" ? fr : en || fr).trim();
  const sections = source.split(/^## (?:Français|English)\s*$/m);
  const text = (lang === "fr" ? sections[1] : sections[2] ?? sections[1]) || "";
  current = { lang, base: "docs/store", ids: new Set(), headings: [] };
  const html = render(text.replace(/^#(#{2,})/gm, "$1"));
  const body = `<div class="wrap narrow prose" lang="${langTag(lang)}"><h1>${esc(title)}</h1><div class="doc-body">${html}</div><p><a href="${url("home", lang)}">${esc(c.privacy.back)}</a></p></div>`;
  return page({ c, key, title: `${title} · Noyau`, description: title, body });
}

function compareHub(c) {
  const s = SEO_COPY[c.lang];
  const hub = s.compareHub;
  const cards = hub.cards.map((item) => `<a class="card link-card" href="${url(`compare-${item.key}`, c.lang)}"><h3>${esc(item.title)}</h3><p>${esc(item.summary)}</p><span class="go" aria-hidden="true">→</span></a>`).join("\n");
  const qa = hub.faq.map(([q, a]) => `<article><h3>${esc(q)}</h3><p>${esc(a)}</p></article>`).join("\n");
  const body = `<section class="hero"><div class="wrap narrow">
<p class="eyebrow">${esc(hub.eyebrow)}</p>
<h1>${esc(hub.h1)}</h1>
<p class="lead">${esc(hub.lead)}</p>
<p class="citable">${esc(hub.citable)}</p>
</div></section>
<section class="tight"><div class="wrap">
<h2>${esc(hub.cardsTitle)}</h2>
<div class="grid two">${cards}</div>
</div></section>
<section class="band"><div class="wrap narrow">
<h2>${esc(s.faqTitle)}</h2>
<div class="geo-qa">${qa}</div>
</div></section>
${cta(c.home.cta, `<a class="btn primary" href="${DEMO}?tour=1&amp;lang=${demoLang(c.lang)}">${esc(c.home.cta.tour)}</a><a class="btn" href="${url("download", c.lang)}">${esc(c.nav.download)}</a>`)}`;
  return page({ c, key: "compare", title: hub.title, description: hub.description, body, schema: { breadcrumbs: [["Noyau", `${SITE}${url("home", c.lang)}`], [s.navCompare, `${SITE}${url("compare", c.lang)}`]], faqItems: hub.faq } });
}

function comparePage(c, key) {
  const s = SEO_COPY[c.lang];
  const p = s.comparisons[key];
  const head = p.head.map((cell) => `<th scope="col">${esc(cell)}</th>`).join("");
  const rows = p.rows.map(([label, ...cells]) => `<tr><th scope="row">${esc(label)}</th>${cells.map((cell) => `<td>${esc(cell)}</td>`).join("")}</tr>`).join("\n");
  const qa = p.faq.map(([q, a]) => `<article><h3>${esc(q)}</h3><p>${esc(a)}</p></article>`).join("\n");
  const sources = p.sources.map(([label, href]) => `<li><a href="${href.startsWith("/") ? href : esc(href)}"${href.startsWith("http") ? ' rel="noopener"' : ""}>${esc(label)}</a></li>`).join("");
  const others = Object.keys(COMPARISONS).filter((k) => k !== key).map((k) => `<a class="doc-link" href="${url(`compare-${k}`, c.lang)}">${esc(s.comparisons[k].eyebrow)}</a>`).join("");
  const body = `<section class="hero"><div class="wrap narrow">
<p class="crumbs"><a href="${url("compare", c.lang)}">${esc(s.navCompare)}</a> › ${esc(p.eyebrow)}</p>
<h1>${esc(p.h1)}</h1>
<p class="lead">${esc(p.lead)}</p>
<p class="citable">${esc(p.citable)}</p>
</div></section>
<section class="tight"><div class="wrap">
<div class="table" tabindex="0" role="region" aria-label="${esc(p.h1)}"><table><thead><tr>${head}</tr></thead><tbody>
${rows}
</tbody></table></div>
<div class="grid two">
<article class="card"><h2>${esc(p.noyauWinsTitle)}</h2>${ticks(p.noyauWins)}</article>
<article class="card"><h2>${esc(p.otherWinsTitle)}</h2>${ticks(p.otherWins)}</article>
</div>
</div></section>
<section class="band"><div class="wrap narrow">
<h2>${esc(s.faqTitle)}</h2>
<div class="geo-qa">${qa}</div>
<div class="prose-card"><h3>${esc(s.sourcesTitle)}</h3><ul class="sources-list">${sources}</ul></div>
<div class="doc-links">${others}<a class="doc-link" href="${url("usecases", c.lang)}">${esc(s.navUsecases)}</a><a class="doc-link" href="${url("download", c.lang)}">${esc(c.nav.download)}</a></div>
</div></section>`;
  return page({ c, key: `compare-${key}`, title: p.title, description: p.description, body, schema: { breadcrumbs: [["Noyau", `${SITE}${url("home", c.lang)}`], [s.navCompare, `${SITE}${url("compare", c.lang)}`], [p.h1, `${SITE}${url(`compare-${key}`, c.lang)}`]], article: { type: "TechArticle", headline: p.h1, dateModified: today }, faqItems: p.faq } });
}

function usecasesHub(c) {
  const s = SEO_COPY[c.lang];
  const hub = s.usecasesHub;
  const cards = hub.cards.map((item) => `<a class="card link-card" href="${url(`usecase-${item.key}`, c.lang)}"><h2>${esc(item.title)}</h2><p>${esc(item.summary)}</p><span class="go" aria-hidden="true">→</span></a>`).join("\n");
  const body = `<section class="hero"><div class="wrap narrow">
<p class="eyebrow">${esc(hub.eyebrow)}</p>
<h1>${esc(hub.h1)}</h1>
<p class="lead">${esc(hub.lead)}</p>
<p class="citable">${esc(hub.citable)}</p>
</div></section>
<section class="tight"><div class="wrap"><div class="grid">${cards}</div></div></section>
${cta(c.home.cta, `<a class="btn primary" href="${DEMO}?tour=1&amp;lang=${demoLang(c.lang)}">${esc(c.home.cta.tour)}</a><a class="btn" href="${url("compare", c.lang)}">${esc(s.navCompare)}</a>`)}`;
  return page({ c, key: "usecases", title: hub.title, description: hub.description, body, schema: { breadcrumbs: [["Noyau", `${SITE}${url("home", c.lang)}`], [s.navUsecases, `${SITE}${url("usecases", c.lang)}`]] } });
}

function usecasePage(c, key) {
  const s = SEO_COPY[c.lang];
  const p = s.usecases[key];
  const steps = p.steps.map(([title, text], index) => `<li id="step-${index + 1}"><h3>${esc(title)}</h3><p>${esc(text)}</p></li>`).join("");
  const qa = p.faq.map(([q, a]) => `<article><h3>${esc(q)}</h3><p>${esc(a)}</p></article>`).join("\n");
  const links = p.links.map(([target, label]) => pageLink(target, c, label, ' class="doc-link"')).join("");
  const body = `<section class="hero"><div class="wrap narrow">
<p class="crumbs"><a href="${url("usecases", c.lang)}">${esc(s.navUsecases)}</a> › ${esc(p.eyebrow)}</p>
<h1>${esc(p.h1)}</h1>
<p class="lead">${esc(p.lead)}</p>
<p class="citable">${esc(p.citable)}</p>
</div></section>
<section class="tight"><div class="wrap">
<h2>${esc(p.stepsTitle)}</h2>
<ol class="steps">${steps}</ol>
</div></section>
<section class="band"><div class="wrap narrow">
<h2>${esc(s.faqTitle)}</h2>
<div class="geo-qa">${qa}</div>
<div class="doc-links">${links}<a class="doc-link" href="${url("compare", c.lang)}">${esc(s.navCompare)}</a></div>
</div></section>`;
  return page({ c, key: `usecase-${key}`, title: p.title, description: p.description, body, schema: { software: true, breadcrumbs: [["Noyau", `${SITE}${url("home", c.lang)}`], [s.navUsecases, `${SITE}${url("usecases", c.lang)}`], [p.h1, `${SITE}${url(`usecase-${key}`, c.lang)}`]], howTo: { name: p.h1, description: p.description, steps: p.steps }, faqItems: p.faq } });
}

function notFound() {
  const c = COPY.en;
  const body = `<section class="hero"><div class="wrap"><p class="eyebrow">404</p><h1>${esc(c.notFound.title)}</h1><p class="lead">${esc(c.notFound.lead)}</p>
<div class="actions"><a class="btn primary" href="/">${esc(c.notFound.back)}</a><a class="btn" href="/docs/">${esc(c.notFound.docs)}</a></div>
<p class="note other-langs">${LANGS.filter((lang) => lang !== "en").map((lang) => `<a href="${url("home", lang)}" hreflang="${langTag(lang)}" lang="${langTag(lang)}">${esc(COPY[lang].notFound.back)}</a>`).join(" · ")}</p></div></section>`;
  return page({ c, key: null, title: `${c.notFound.title} · Noyau`, description: c.notFound.lead, body });
}

function pluginsPage(c) {
  const p = PLUGINS_COPY[c.lang] || PLUGINS_COPY.en;
  const pluginsRepo = "https://github.com/getnoyau/noyau-plugins";
  const trustCards = p.trust.map(([title, desc]) => `<div class="card"><h3>${esc(title)}</h3><p>${esc(desc)}</p></div>`).join("\n");
  const catCards = p.categories.map((item) => {
    const href = item.url || (item.repo ? `${REPO}/${item.repo}` : pluginsRepo);
    return `<a class="card link-card" href="${href}"><p class="tag">${esc(item.tag)}</p><h3>${esc(item.name)}</h3><p>${esc(item.desc)}</p><p class="note">${item.perms.map((perm) => `<code>${esc(perm)}</code>`).join(" · ")}</p><span class="go" aria-hidden="true">→</span></a>`;
  }).join("\n");
  const stepItems = p.steps.map(([title, desc], i) => `<li><span class="step-n">${i + 1}</span><h3>${esc(title)}</h3><p>${esc(desc)}</p></li>`).join("\n");
  const body = `
<section class="hero"><div class="wrap">
<p class="eyebrow">${esc(p.eyebrow)}</p>
<h1>${esc(p.h1)}</h1>
<p class="lead">${esc(p.lead)}</p>
<div class="actions"><a class="btn primary" href="#publish">${esc(p.ctaPrimary)}</a><a class="btn" href="${pluginsRepo}">${esc(p.ctaSecondary)}</a></div>
</div></section>
<section><div class="wrap">
<h2>${esc(p.trustTitle)}</h2>
<div class="grid two">${trustCards}</div>
</div></section>
<section><div class="wrap">
<h2>${esc(p.catalogTitle)}</h2>
<p class="lead">${esc(p.catalogLead)}</p>
<div class="grid three">${catCards}</div>
</div></section>
<section id="publish"><div class="wrap">
<h2>${esc(p.buildTitle)}</h2>
<p class="lead">${esc(p.buildLead)}</p>
<ol class="home-steps">${stepItems}</ol>
<div class="home-install"><div class="install-box"><div class="cmd"><code>${esc(p.cmd)}</code><button type="button" class="btn primary copy" data-copy="${esc(p.cmd)}" data-copied="${esc(c.common.copied)}">${esc(c.common.copy)}</button></div></div></div>
</div></section>`;
  return page({ c, key: "plugins", title: p.title, description: p.description, body, schema: { breadcrumbs: [["Noyau", `${SITE}${url("home", c.lang)}`], [p.nav, `${SITE}${url("plugins", c.lang)}`]] } });
}

function contactPage(c) {
  const ct = CONTACT_COPY[c.lang] || CONTACT_COPY.en;
  const f = ct.form;
  const whyItems = ct.why.map(([title, desc]) => `<li><strong>${esc(title)}</strong><p>${esc(desc)}</p></li>`).join("\n");
  const topicOpts = f.topics.map(([val, label]) => `<option value="${esc(val)}">${esc(label)}</option>`).join("");
  const sizeOpts = f.teamSizes.map((size) => `<option value="${esc(size)}">${esc(size)}</option>`).join("");
  const body = `
<section class="hero contact-hero"><div class="wrap">
<p class="eyebrow">${esc(ct.eyebrow)}</p>
<h1>${esc(ct.h1)}</h1>
<p class="lead">${esc(ct.lead)}</p>
</div></section>
<section class="contact-band"><div class="wrap contact-grid">
<div class="contact-why">
<h2>${esc(ct.whyTitle)}</h2>
<ul>${whyItems}</ul>
</div>
<form class="card contact-form" id="contact-form" data-sending="${esc(f.sending)}" data-submit="${esc(f.submit)}" data-success="${esc(f.success)}" novalidate>
<label class="cf-field"><span>${esc(f.topic)}</span><select name="topic">${topicOpts}</select></label>
<div class="cf-row">
<label class="cf-field"><span>${esc(f.name)} *</span><input name="name" required autocomplete="name"></label>
<label class="cf-field"><span>${esc(f.email)} *</span><input name="email" type="email" required autocomplete="email"></label>
</div>
<div class="cf-row">
<label class="cf-field"><span>${esc(f.company)}</span><input name="company" autocomplete="organization"></label>
<label class="cf-field"><span>${esc(f.teamSize)}</span><select name="teamSize"><option value="">—</option>${sizeOpts}</select></label>
</div>
<label class="cf-field"><span>${esc(f.message)}</span><textarea name="message" rows="5" placeholder="${esc(f.placeholder)}"></textarea></label>
<input name="website" class="cf-hp" tabindex="-1" autocomplete="off" aria-hidden="true">
<div id="turnstile-slot" class="cf-turnstile"></div>
<p class="cf-status" role="status" aria-live="polite"></p>
<button type="submit" class="btn primary">${esc(f.submit)}</button>
</form>
</div></section>`;
  return page({ c, key: "contact", title: ct.title, description: ct.description, body, schema: { breadcrumbs: [["Noyau", `${SITE}${url("home", c.lang)}`], [ct.eyebrow, `${SITE}${url("contact", c.lang)}`]] } });
}

for (const lang of LANGS) {
  const c = COPY[lang];
  write(`${url("home", lang)}index.html`, home(c));
  write(`${url("contact", lang)}index.html`, contactPage(c));
  write(`${url("features", lang)}index.html`, featuresIndex(c));
  write(`${url("plugins", lang)}index.html`, pluginsPage(c));
  for (const key of Object.keys(FEATURES)) write(`${url(`feature-${key}`, lang)}index.html`, featurePage(c, key));
  write(`${url("personal", lang)}index.html`, personal(c));
  write(`${url("pricing", lang)}index.html`, pricing(c));
  write(`${url("download", lang)}index.html`, download(c));
  write(`${url("compare", lang)}index.html`, compareHub(c));
  for (const key of Object.keys(COMPARISONS)) write(`${url(`compare-${key}`, lang)}index.html`, comparePage(c, key));
  write(`${url("usecases", lang)}index.html`, usecasesHub(c));
  for (const key of Object.keys(USECASES)) write(`${url(`usecase-${key}`, lang)}index.html`, usecasePage(c, key));
}
for (const lang of DOC_LANGS) {
  const c = COPY[lang];
  write(`${url("mobile", lang)}index.html`, mobile(c));
  write(`${url("changelog", lang)}index.html`, changelog(c));
  write(`${url("docs", lang)}index.html`, docsHome(c));
  DOCS[lang].forEach((doc, index, list) => write(`${doc.route}index.html`, docPage(c, doc, index, list)));
}
// The publisher's named legal texts stay out of the public repository: a build from it skips them.
for (const key of Object.keys(LEGAL_PAGES)) if (fs.existsSync(path.join(root, legalSrc(key)))) for (const lang of LEGAL_LANGS) write(`${ROUTES[key][lang].slice(1)}index.html`, legalPage(key, lang));
write("404.html", notFound());

const extraLlmsMarkdown = [
  ...Object.keys(COMPARISONS).map((key) => {
    const p = SEO_COPY.en.comparisons[key];
    const table = `| ${p.head.join(" | ")} |\n| ${p.head.map(() => "---").join(" | ")} |\n${p.rows.map((r) => `| ${r.join(" | ")} |`).join("\n")}`;
    return `Source: ${SITE}${ROUTES[`compare-${key}`].en}\n\n# ${p.h1}\n\n${p.citable}\n\n${table}\n\n${p.faq.map(([q, a]) => `## ${q}\n\n${a}`).join("\n\n")}`;
  }),
  ...Object.keys(USECASES).map((key) => {
    const p = SEO_COPY.en.usecases[key];
    return `Source: ${SITE}${ROUTES[`usecase-${key}`].en}\n\n# ${p.h1}\n\n${p.citable}\n\n${p.steps.map(([t, d], i) => `${i + 1}. **${t}**: ${d}`).join("\n")}\n\n${p.faq.map(([q, a]) => `## ${q}\n\n${a}`).join("\n\n")}`;
  }),
];

const routeLastMod = (key, lang) => {
  if (key.startsWith("doc-")) return DOCS[lang]?.find((d) => `doc-${d.slug}` === key)?.lastmod || today;
  if (key === "changelog") return CHANGELOG[0]?.end || today;
  if (LEGAL_PAGES[key]) return gitLastMod(legalSrc(key));
  if (key.startsWith("compare") || key.startsWith("usecase")) return gitLastMod("apps/site/seo-pages.mjs");
  return gitLastMod(`apps/site/i18n/${lang}.mjs`);
};
const urls = Object.entries(ROUTES).flatMap(([key, routes]) => {
  const realEntries = Object.entries(routes).filter(([lang]) => !key.startsWith("doc-") || DOCS[lang]?.find((d) => `doc-${d.slug}` === key)?.translated !== false);
  return realEntries.map(([lang, loc]) => `<url><loc>${SITE}${loc}</loc><lastmod>${routeLastMod(key, lang)}</lastmod>${realEntries.length > 1 ? realEntries.map(([altLang, alt]) => `<xhtml:link rel="alternate" hreflang="${langTag(altLang)}" href="${SITE}${alt}"/>`).join("") : ""}</url>`);
});
write("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join("\n")}\n</urlset>\n`);
write("robots.txt", buildRobotsTxt());
write(`${INDEXNOW_KEY}.txt`, `${INDEXNOW_KEY}\n`);
write("llms.txt", buildLlmsTxt({ version: pkgVersion, today, copy: COPY, changelog: CHANGELOG }));
write("llms-full.txt", buildLlmsFullTxt({ version: pkgVersion, today, copy: COPY, docs: DOCS, changelog: CHANGELOG, extraMarkdown: extraLlmsMarkdown }));
// Host official installers & Docker Compose directly on getnoyau.com for clean one-line commands.
for (const [srcRel, dstRel] of [
  ["scripts/install.sh", "install.sh"],
  ["scripts/install.sh.sha256", "install.sh.sha256"],
  ["scripts/install.sh.sig", "install.sh.sig"],
  ["scripts/install.ps1", "install.ps1"],
  ["docker-compose.yml", "compose.yml"],
]) {
  const srcPath = path.join(root, srcRel);
  if (fs.existsSync(srcPath)) fs.copyFileSync(srcPath, path.join(out, dstRel));
}

const ogImages = await renderOgImages([...ogJobs.values()], { root, mediaDir: path.join(root, "apps/site/media"), cacheDir: path.join(root, ".cache/og-images"), fallback: fs.readFileSync(path.join(root, "apps/site/media/og-en.png")) });
for (const [href, png] of ogImages) write(href, png);

// Cloudflare Pages headers: strict CSP on the whole site; the demo (Vite app) removes it and keeps the common headers.
const csp = `default-src 'self'; script-src 'self' 'sha256-${themeHash}'; style-src 'self'; img-src 'self' data:; media-src 'self'; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; upgrade-insecure-requests`;
write("_headers", `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), browsing-topics=()
  Strict-Transport-Security: max-age=31536000
  Content-Security-Policy: ${csp}
  X-Frame-Options: DENY
/demo/*
  ! Content-Security-Policy
  ! X-Frame-Options
/assets/*
  Cache-Control: public, max-age=31536000, immutable
/install.sh
  Content-Type: text/plain; charset=utf-8
/install.ps1
  Content-Type: text/plain; charset=utf-8
/compose.yml
  Content-Type: text/yaml; charset=utf-8
/llms.txt
  Content-Type: text/plain; charset=utf-8
/llms-full.txt
  Content-Type: text/plain; charset=utf-8
/${INDEXNOW_KEY}.txt
  Content-Type: text/plain; charset=utf-8
`);

if (withDemo) {
  const demo = spawnSync(process.execPath, [path.join(root, "scripts/build-demo.mjs"), "--base", "/demo/", "--out", path.join(out, "demo")], { cwd: root, stdio: "inherit" });
  if (demo.status !== 0) process.exit(demo.status || 1);
  for (const rel of [".nojekyll", "404.html"]) fs.rmSync(path.join(out, "demo", rel), { force: true });
}
const count = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((total, entry) => total + (entry.isDirectory() ? (["demo", "assets"].includes(entry.name) ? 0 : count(path.join(dir, entry.name))) : entry.name === "index.html" ? 1 : 0), 0);
console.log(`Static site ready in ${path.relative(root, out)} : ${count(out)} pages${withDemo ? ", demo under /demo/" : ""}. Nothing is deployed.`);
