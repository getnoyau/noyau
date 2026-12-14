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
import { CONTACT, DEMO, DESKTOP, DOC_LANGS, INDEXNOW_KEY, INSTALL, LANGS, PLAY_STORE, REPO, SITE, desktopUrl, langTag, resolveDesktopReleases } from "../apps/site/constants.mjs";
import { DOC_GROUPS, cleanDoc } from "../apps/site/docs/manifest.mjs";
import { COMPARISONS, FEATURES, ROUTES, USECASES } from "../apps/site/routes.mjs";
import { buildLlmsFullTxt, buildLlmsTxt, buildPageSchema, buildRobotsTxt, parseMarkdownFaq, safeJsonLd } from "../apps/site/seo.mjs";
import { SEO_COPY } from "../apps/site/seo-pages.mjs";
import { PLUGINS_COPY } from "../apps/site/plugins-page.mjs";
import { pluginsCatalogHtml, pluginText } from "../apps/site/plugins-catalog.mjs";
import { safeIcon } from "./sync-plugin-registry.mjs";
import { summarizeContributes } from "../apps/server/plugins/installer.js";
import { pluginTypes } from "../apps/web/src/plugins/catalog-model.js";
import { validateManifest } from "../packages/shared/plugin-manifest.js";
import { CONTACT_COPY } from "../apps/site/contact-page.mjs";
import { SCENES_COPY } from "../apps/site/scenes-copy.mjs";
import { HOME_COPY, HOME_JOBS } from "../apps/site/home-copy.mjs";
import { terminals } from "../apps/site/scenes.mjs";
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
const writeNow = (rel, content) => { const file = path.join(out, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content); };
// Pages wait for the stylesheet: its name hashes the inline styles they hoist into it (the CSP forbids style attributes).
const CSS_MARK = "\u0000site-css\u0000";
const pending = [];
const write = (rel, content) => (typeof content === "string" && content.includes(CSS_MARK) ? pending.push([rel, content]) : writeNow(rel, content));
const hoisted = new Map();
const hoistStyles = (html) => html.replace(/ style="([^"]*)"/g, (_, rule) => {
  if (!hoisted.has(rule)) hoisted.set(rule, hoisted.size.toString(36));
  return ` data-s="${hoisted.get(rule)}"`;
});
// Assets named after their content: cached for a year with no risk of a stale version.
function asset(name, content) {
  const hash = crypto.createHash("sha256").update(content).digest("hex").slice(0, 10);
  const url = `/assets/${name.replace(/(\.[a-z0-9]+)$/, `.${hash}$1`)}`;
  writeNow(url, content);
  return url;
}
const file = (from, name = path.basename(from)) => asset(name, fs.readFileSync(path.join(root, from)));

const fonts = { inter: file("apps/web/public/fonts/inter-latin-wght-normal.woff2", "inter.woff2"), interExt: file("apps/web/public/fonts/inter-latin-ext-wght-normal.woff2", "inter-ext.woff2"), mono: file("apps/web/public/fonts/jetbrains-mono-latin-wght-normal.woff2", "mono.woff2") };
const icon = file("apps/web/public/icon.svg", "icon.svg");
const baseCss = ["site.css", "scenes.css"].map((name) => fs.readFileSync(path.join(root, "apps/site", name), "utf8")).join("\n").replace("/assets/inter.woff2", fonts.inter).replace("/assets/inter-ext.woff2", fonts.interExt).replace("/assets/mono.woff2", fonts.mono);
const css = CSS_MARK;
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
const line = (d) => `<svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICON = {
  server: line('<rect x="3.5" y="4" width="17" height="7" rx="2"/><rect x="3.5" y="13" width="17" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>'),
  code: line('<path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14"/>'),
  seal: line('<path d="M12 3l7 3v5.5c0 4.3-2.9 8-7 9.5-4.1-1.5-7-5.2-7-9.5V6z"/><path d="m9 12 2 2 4-4"/>'),
  gift: line('<rect x="4" y="9" width="16" height="11" rx="2"/><path d="M12 9v11M4 13h16M12 9c-1.5-3-5-3.5-5-1.2C7 9 9.5 9 12 9zm0 0c1.5-3 5-3.5 5-1.2C17 9 14.5 9 12 9z"/>'),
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
  return hoistStyles(`<!DOCTYPE html>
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
`);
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
const cta = (block, actions, extra = "") => `<section class="cta${extra ? " cta-big" : ""}"><div class="wrap">${extra}
<h2>${esc(block.title)}</h2>
<p class="lead">${esc(block.lead)}</p>
<div class="actions">${actions}</div>
</div></section>`;
const poster = (c) => media[`demo-${c.lang}.webp`] || media["demo-en.webp"];
const ICON_APPLE = '<svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5.13 1.17-.34 2.35-1.04 3.19-.69.85-1.83 1.51-2.95 1.42-.15-1.15.41-2.35 1.05-3.11z"/></svg>';
const ICON_ANDROID = '<svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M17.6 9.48l1.84-3.18c.16-.31.04-.69-.26-.85a.637.637 0 0 0-.83.22l-1.88 3.24a11.463 11.463 0 0 0-8.94 0L5.65 5.67a.643.643 0 0 0-.87-.2c-.28.18-.37.54-.22.83L6.4 9.48A10.78 10.78 0 0 0 1 18h22a10.78 10.78 0 0 0-5.4-8.52zM7 15.25a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5zm10 0a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5z"/></svg>';
// Homepage scene player: one real capture per tab (a loop, else a still) with its caption.
const SCENE_SECONDS = 9;
const SCENE_MEDIA = { cockpit: "cockpit", models: "quota", board: "board", plans: "plans", multi: "multichat", browser: "browser" };
const sceneMedia = (key, lang) => {
  const name = SCENE_MEDIA[key] || key, clip = loopName(name, lang);
  return clip ? loop(clip, "sc-loop") : shot(jobShot(`shot-${name}`, lang), "");
};
// Hero image that site.css hides on phones (max-width:700px): they get an empty pixel instead of downloading it.
const desktopShot = (file, extra = "") => `<picture><source media="(max-width:700px)" srcset="data:image/gif;base64,R0lGODlhAQABAAAAACw=">${shot(file, "", extra)}</picture>`;
// Image taken from the app (crop-<name>-<lang>.webp, English fallback), decorative where it is layered.
const appCrop = (name, lang, cls) => { const file = jobShot(`crop-${name}`, lang); return file ? `<div class="fl ${cls}">${desktopShot(file)}</div>` : ""; };
function heroShow(c) {
  const t = SCENES_COPY[c.lang] || SCENES_COPY.en;
  const tabs = t.tabs.map(([key, label], i) => `<button type="button" role="tab" id="sc-tab-${key}" aria-controls="sc-pane-${key}" aria-selected="${i ? "false" : "true"}"${i ? ' tabindex="-1"' : ""} style="--sc-d:${SCENE_SECONDS}s"><span>${esc(label)}</span><i aria-hidden="true"></i></button>`).join("");
  const cap = (key) => (t.caps[key] ? `<div class="sc-cap"><b>${esc(t.caps[key][0])}</b><span>${esc(t.caps[key][1])}</span></div>` : "");
  const panes = t.tabs.map(([key], i) => `<div class="sc-pane${i ? "" : " on"}" role="tabpanel" id="sc-pane-${key}" aria-labelledby="sc-tab-${key}"><div class="sc-media">${sceneMedia(key, c.lang)}</div>${cap(key)}</div>`).join("");
  const pause = `<button type="button" class="sc-pause" aria-pressed="true" aria-label="${esc(t.pause)}" data-play="${esc(t.play)}" data-pause="${esc(t.pause)}"><svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14"><path class="i-play" fill="currentColor" d="M8 5v14l11-7z"/><path class="i-pause" fill="currentColor" d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg></button>`;
  return `<div class="showcase cine scenes" data-on="${t.tabs[0][0]}">
<div class="sc-head"><div class="sc-tabs" role="tablist" aria-label="${esc(t.label)}">${tabs}</div>${pause}</div>
<div class="sc-stage"><div class="sc-frame"><div class="sc-bar" aria-hidden="true"><i></i><i></i><i></i><span class="sc-title">Noyau · <span>${esc(t.tabs[0][1])}</span></span></div>
<div class="sc-panes">${panes}</div></div></div></div>`;
}
// Phone frame around a phone capture: bezel, status bar with the island, rounded screen and a home bar under the app.
const STATUS_ICONS = '<svg viewBox="0 0 68 12" fill="currentColor"><rect x="0" y="8" width="3" height="4" rx=".6"/><rect x="4.5" y="6" width="3" height="6" rx=".6"/><rect x="9" y="3.5" width="3" height="8.5" rx=".6"/><rect x="13.5" y="1" width="3" height="11" rx=".6"/><path d="M28.5 3.6a10 10 0 0 1 13 0l-1.5 1.6a7.8 7.8 0 0 0-10 0zM31 6.4a6.2 6.2 0 0 1 8 0l-1.5 1.6a4 4 0 0 0-5 0zM35 11.6l-2-2.1a2.9 2.9 0 0 1 4 0z"/><rect x="46.5" y=".5" width="18" height="11" rx="3.2" fill="none" stroke="currentColor" opacity=".45"/><rect x="48.5" y="2.5" width="12" height="7" rx="1.7"/><path d="M66 4.3v3.4c.8-.3 1.3-1 1.3-1.7s-.5-1.4-1.3-1.7z" opacity=".45"/></svg>';
const phoneFrame = (inner, cls = "", extra = "") => `<div class="dev-phone${cls ? ` ${cls}` : ""}"><div class="dev-screen"><div class="dev-status" aria-hidden="true"><b>9:41</b><i class="dev-island"></i>${STATUS_ICONS}</div>${inner}${extra}<i class="dev-home" aria-hidden="true"></i></div></div>`;
// Window chrome of the product shots outside the scene player: traffic lights and the app name.
const winBar = () => '<div class="px-bar" aria-hidden="true"><i></i><i></i><i></i><span>Noyau</span></div>';
// Hero product shot, all taken from the app: the agent conversation, the phone loop, the usage popover and a review.
function heroStage(c) {
  const phone = loopName("phone", c.lang);
  return `<div class="px-stage" aria-hidden="true"><div class="px-horizon"></div>
<div class="px-win">${winBar()}<div class="px-pane">${desktopShot(jobShot("shot-cockpit", c.lang), ' fetchpriority="high"')}</div></div>
${phone ? phoneFrame(loop(phone, "phone-loop", "poster"), "px-phone") : ""}
${appCrop("quota", c.lang, "fl-quota")}${appCrop("review", c.lang, "fl-review")}</div>`;
}
// The "a" logo the terminals are pulled into: core and orbits apart, so the orbits can open onto the home screen.
const MERGE_LOGO = '<svg class="stk-logo" aria-hidden="true" focusable="false" viewBox="88 88 336 336"><circle class="stk-core" cx="256" cy="256" r="64" fill="currentColor"/><g class="stk-orbits"><g fill="none" stroke="currentColor" stroke-width="32" stroke-linecap="round" transform="rotate(-35 256 256)"><path d="M256 108a148 148 0 0 1 128 222"/><path d="M256 404a148 148 0 0 1-128-222"/></g></g></svg>';
// Pinned moment: five illustrative terminals are pulled into the Noyau logo, which opens onto the real home screen as the page scrolls (CSS scroll timeline, static without it).
function stackSection(c, x) {
  const t = SCENES_COPY[c.lang] || SCENES_COPY.en;
  const s = x.stack;
  return `<section id="why" class="stk-band"><div class="stk-pin">
<div class="wrap stk-head"><p class="kicker">${esc(s.kicker)}</p><div class="stk-titles"><div class="stk-before" aria-hidden="true"><h2>${esc(s.before)}</h2><p class="lead">${esc(s.beforeLead)}</p></div><div class="stk-after"><h2>${esc(s.after)}</h2><p class="lead">${esc(s.afterLead)}</p></div></div></div>
<div class="stk-stage">${terminals(t)}${MERGE_LOGO}<div class="stk-win">${winBar()}<div class="stk-pane">${shot(jobShot("hero-home", c.lang), "")}</div></div></div>
</div></section>`;
}
// Section that introduces the scene player: kicker pill, two-tone title, lead.
function workspaceSection(c) {
  const t = (SCENES_COPY[c.lang] || SCENES_COPY.en).section;
  return `<section id="workspace" class="scene-band"><div class="wrap">
<div class="section-head center kick"><p class="kicker">${esc(t.kicker)}</p><h2>${esc(t.title)} <span>${esc(t.accent)}</span></h2><p class="lead">${esc(t.lead)}</p></div>
${heroShow(c)}
</div></section>`;
}
// Push notification that drops onto the phone now and then, as an agent waiting for you shows it.
const pushBanner = (c) => { const p = { ...HOME_COPY.en, ...(HOME_COPY[c.lang] || {}) }.push; return `<div class="dev-push" aria-hidden="true"><span class="dev-push-ico">${logo}</span><div><p><b>${esc(p.app)}</b><small>${esc(p.when)}</small></p><strong>${esc(p.title)}</strong><span>${esc(p.body)}</span></div></div>`; };
// Phone section: the recorded phone loop next to the mobile promises.
function mobileSection(c) {
  const m = c.home.mobileSec;
  if (!m) return "";
  return `<section id="mobile" class="mobile-band"><div class="wrap mobile-grid">
<div class="mobile-copy"><p class="kicker">${esc(m.eyebrow)}</p><h2>${esc(m.title)}</h2><p class="lead">${esc(m.lead)}</p>
<ul class="mobile-points">${m.points.map((point) => `<li>${ICON.check}<span>${esc(point)}</span></li>`).join("")}</ul>
<a class="btn" href="${url("mobile", c.lang)}">${esc(m.cta)}${ICON.arrow}</a></div>
<div class="mobile-device"><div class="mobile-glow"></div>${phoneFrame(loopName("phone", c.lang) ? loop(loopName("phone", c.lang), "phone-loop") : shot(shotName("phone", c.lang), ""), "mobile-phone", pushBanner(c))}</div>
</div></section>`;
}
const player = (h, { src, cover, width, height, label, clip = false }) => clip
  ? `<div class="video clip"><video muted loop playsinline preload="metadata" poster="${cover}" data-src="${src}" width="${width}" height="${height}" aria-label="${esc(label)}"></video><button type="button" class="play" aria-pressed="false" aria-label="${esc(h.play)}" data-play="${esc(h.play)}" data-pause="${esc(h.pause)}"><svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22"><path class="i-play" fill="currentColor" d="M8 5v14l11-7z"/><path class="i-pause" fill="currentColor" d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg></button><button type="button" class="play full" aria-label="${esc(h.fullscreen)}"><svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button></div>`
  : `<div class="video player"><video src="${src}" poster="${cover}" width="${width}" height="${height}" controls muted loop playsinline preload="metadata" aria-label="${esc(label)}"></video></div>`;
const video = (c, h, label) => player(h, { src: media[`demo-${c.lang}.mp4`] || media["demo-en.mp4"], cover: poster(c), width: 1280, height: 800, label });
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
// Comparison rows shown in the homepage teaser; the full grid lives on /compare/ (and in llms.txt).
const HOME_ROWS = 5;
const OS_BUTTON = (c, label) => `<a class="btn primary" data-os-download${dlData(c)} href="${url("download", c.lang)}">${Object.entries(OS_ICONS).map(([os, icon]) => `<span class="dl-os" data-os="${os}" hidden>${icon}</span>`).join("")}<span class="dl-label">${esc(label)}</span>${ICON.arrow}</a>`;
const heroCmd = (c, id) => `<div class="hero-cmd"><span aria-hidden="true">$</span><code id="${id}">${esc(INSTALL.unix)}</code><button type="button" class="hc-copy" data-copy-target="${id}" data-copied="${esc(c.install.copied)}">${esc(c.install.copy)}</button></div>`;
const accent = (title, part) => (part && title.includes(part) ? esc(title).replace(esc(part), `<span class="grad">${esc(part)}</span>`) : esc(title));
// First published still among a job's candidates, in the page's language, then in English.
const jobShot = (name, lang) => [`${name}-${lang}.webp`, `${name}-en.webp`].find((file) => media[file]);
// Short muted loop (clip-<key>-<lang>.mp4 and its .webp poster), loaded and played by site.js only once on screen.
const loopName = (key, lang) => [`clip-${key}-${lang}`, `clip-${key}-en`].find((name) => media[`${name}.mp4`] && media[`${name}.webp`]);
// Below the fold the poster waits too (data-poster, set by site.js), so it does not compete with the first screen.
const loop = (name, cls, poster = "data-poster") => `<video class="${cls}" muted loop playsinline preload="none" ${poster}="${media[`${name}.webp`]}" data-src="${media[`${name}.mp4`]}" ${size[`${name}.webp`]} aria-hidden="true"></video>`;

// Systems Noyau runs on, as icons: the three desktops, the phone web app, Google Play, the App Store app still to come.
const platforms = (p) => `<ul class="os-row" aria-label="${esc(p.label)}">${[["Windows", ICON_WINDOWS], ["macOS", ICON_APPLE], ["Linux", ICON_LINUX]].map(([name, icon]) => `<li class="os-ico" title="${name}">${icon}<span class="sr">${name}</span></li>`).join("")}<li class="os-sep" aria-hidden="true"></li><li>${ICON_PHONE}<span>${esc(p.web)}</span></li><li class="os-play"><a href="${PLAY_STORE}" rel="noopener">${ICON_ANDROID}<span>${esc(p.play)}</span></a></li><li class="os-soon"><span>${esc(p.stores)}</span><b>${esc(p.soon)}</b></li></ul>`;
function home(c) {
  const h = c.home;
  const x = { ...HOME_COPY.en, ...(HOME_COPY[c.lang] || {}) };
  const demo = (label) => `<a class="btn" href="${DEMO}?tour=1&amp;lang=${demoLang(c.lang)}">${ICON.play}${esc(label)}</a>`;
  const proof = h.hero.proof.map((item) => `<li>${ICON.check}<span>${esc(item)}</span></li>`).join("");
  const engineTrack = h.engines.list.map(engineBadge).join(" ");
  const jobs = HOME_JOBS.map(({ key, img, feature }, index) => {
    const [tag, title, text] = x.jobs.items[key];
    const file = jobShot(img[0], c.lang);
    const clip = loopName(key, c.lang);
    return `<a class="job job-${key}${index < 2 ? " wide" : index === HOME_JOBS.length - 1 ? " full" : ""}" href="${url(`feature-${feature}`, c.lang)}">
<div class="job-text"><p class="tag">${esc(tag)}</p><h3>${esc(title)}</h3><p>${esc(text)}</p><span class="more">${esc(c.common.learnMore)} ${ICON.arrow}</span></div>
<div class="job-shot">${clip ? loop(clip, "job-loop") : shot(file, "")}</div>
</a>`;
  }).join("\n");
  const TRUST_ICONS = [ICON.server, ICON.code, ICON.seal, ICON.gift];
  const trust = x.trust.items.map(([title, text], i) => `<li><span class="trust-ico">${TRUST_ICONS[i]}</span><h3>${esc(title)}</h3><p>${esc(text)}</p></li>`).join("");
  const head = h.compare.head.map((cell) => `<th scope="col">${esc(cell)}</th>`).join("");
  const table = `<div class="table compare-teaser" tabindex="0" role="region" aria-label="${esc(h.compare.title)}"><table><thead><tr>${head}</tr></thead><tbody>
${h.compare.rows.slice(0, HOME_ROWS).map(([label, ...cells]) => `<tr><th scope="row">${esc(label)}</th>${cells.map((cell) => `<td>${esc(cell)}</td>`).join("")}</tr>`).join("\n")}
</tbody></table></div>`;
  const faq = h.faq.items.map(([question, answer]) => `<details><summary>${esc(question)}</summary><p>${esc(answer)}</p></details>`).join("\n");
  const body = `<section class="hero home-hero sig px-hero"><div class="px-glow" aria-hidden="true"></div><div class="wrap px-grid">
<div class="hero-copy">
<p class="eyebrow">${esc(x.hero.eyebrow)}</p>
<h1>${accent(x.hero.title, x.hero.accent)}</h1>
<p class="lead">${esc(x.hero.lead)}</p>
${platforms(x.platforms)}
<div class="actions">${OS_BUTTON(c, h.hero.install)}${demo(h.hero.tour)}</div>${osNote(c)}
${heroCmd(c, "hero-cmd")}
<ul class="proof">${proof}</ul>
</div>
${heroStage(c)}
</div>
<div class="wrap"><div class="marquee-wrap" aria-label="${esc(h.engines.label)}"><p class="marquee-label">${esc(h.engines.label)}</p><div class="marquee"><div class="marquee-track engines-track">${engineTrack}<span aria-hidden="true" class="marquee-dup">${engineTrack}</span></div></div></div></div>
</section>
${workspaceSection(c)}
${stackSection(c, x)}
<section id="jobs" class="jobs-band"><div class="wrap">
<div class="section-head center kick"><p class="kicker">${esc(x.jobs.kicker)}</p><h2>${esc(x.jobs.title)} <span>${esc(x.jobs.accent)}</span></h2><p class="lead">${esc(x.jobs.lead)}</p></div>
<div class="jobs">${jobs}</div>
</div></section>
${mobileSection(c)}
<section id="trust" class="trust-band"><div class="wrap">
<div class="section-head center kick"><p class="kicker">${esc(x.trust.kicker)}</p><h2>${esc(x.trust.title)} <span>${esc(x.trust.accent)}</span></h2></div>
<ul class="trust">${trust}</ul>
<p class="trust-links"><a href="${REPO}">GitHub ${ICON.arrow}</a>${pageLink("doc-why-noyau", c, c.footer.why)}<a href="${url("pricing", c.lang)}">${esc(c.nav.pricing)}</a></p>
</div></section>
<section id="compare" class="compare-band"><div class="wrap">
<div class="section-head center"><h2>${esc(h.compare.title)}</h2><p class="lead">${esc(h.compare.lead)}</p></div>
${table}
<p class="citable">${esc(SEO_COPY[c.lang].homeCitable)}</p>
<p class="center-cta"><a class="btn" href="${url("compare", c.lang)}">${esc(x.compareCta)}${ICON.arrow}</a></p>
</div></section>
<section id="faq" class="band"><div class="wrap narrow">
<h2>${esc(h.faq.title)}</h2>
<div class="faq">${faq}</div>
</div></section>
<section class="cta final-cta"><div class="cta-core" aria-hidden="true">${ORBIT}</div><div class="wrap">
<h2>${esc(h.cta.title)}</h2>
<p class="lead">${esc(h.cta.lead)}</p>
<div class="actions">${OS_BUTTON(c, h.cta.install)}${demo(h.cta.tour)}</div>${osNote(c)}
${heroCmd(c, "cta-cmd")}
</div></section>`;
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
  const visual = p.video ? video(c, c.home.hero, p.title) : p.clip ? clipVideo(c, p.clip, p.heroAlt) : `<div class="shot${p.heroPhone ? " phone" : ""}">${shot(shotName(p.hero, c.lang), p.heroAlt, ' fetchpriority="high"')}</div>`;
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
const OS_ICONS = { macos: ICON_APPLE.replace('width="14" height="14"', 'width="17" height="17"'), windows: ICON_WINDOWS.replace('width="22" height="22"', 'width="16" height="16"'), linux: ICON_LINUX.replace('width="22" height="22"', 'width="17" height="17"'), android: ICON_ANDROID.replace('width="14" height="14"', 'width="17" height="17"'), ios: ICON_APPLE.replace('width="14" height="14"', 'width="17" height="17"') };
// First published file among the candidates for an OS: [suffix, label] or null.
const pickFile = (os, ...suffixes) => { for (const suffix of suffixes) { const file = DESKTOP.files[os].find(([name]) => name === suffix); if (file) return file; } return null; };
const dlLink = (os, file, label) => `<a href="${desktopUrl(os, file[0])}">${esc(label || file[1])}</a>`;
// Direct installer per desktop OS, used by the download cards and the OS-aware home button.
const primaryFile = { macos: () => pickFile("macos", "mac-arm64.dmg", "mac-universal.dmg"), windows: () => pickFile("windows", "setup-x64.exe"), linux: () => pickFile("linux", "amd64.deb", "linux-x86_64.AppImage") };
// Phones: Android goes to Google Play, iPhone and iPad to the home-screen install steps until the App Store app is out.
// A comparison rewritten in English shows in English until the release translation catches up.
const comparisonCopy = (s, key) => s.comparisons[key] || SEO_COPY.en.comparisons[key];
const dlLabel = (c, os) => c.home.hero.dl[os] || COPY.en.home.hero.dl[os];
const dlData = (c) => {
  const desktop = Object.entries(primaryFile).map(([os, get]) => { const file = get(); return file ? ` data-dl-${os}="${desktopUrl(os, file[0])}" data-dl-label-${os}="${esc(dlLabel(c, os))}"` : ""; }).join("");
  return `${desktop} data-dl-android="${PLAY_STORE}" data-dl-label-android="${esc(dlLabel(c, "play"))}" data-dl-ios="${url("mobile", c.lang)}#step-1" data-dl-label-ios="${esc(dlLabel(c, "ios"))}"`;
};
const mobileApp = (c, key) => c.download.apps.mobile[key] || COPY.en.download.apps.mobile[key];
const osNote = (c) => `<p class="os-note" data-os-note="ios" hidden>${esc(dlLabel(c, "iosNote"))}</p>`;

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
    card("mobile", ICON_PHONE, a.mobile.name, `<div class="dl-mobile"><a class="btn primary" href="${PLAY_STORE}" rel="noopener">${ICON_ANDROID}${esc(mobileApp(c, "play"))}</a><a class="btn" href="${url("mobile", c.lang)}">${ICON_APPLE}${esc(a.mobile.ios)}</a></div>${apk ? `<p class="dl-sub">${esc(a.mobile.android)}: <a href="${desktopUrl("android", apk[0])}" download>${esc(mobileApp(c, "directApk"))}</a></p>` : ""}<p class="dl-sub">${esc(a.mobile.web)}. ${esc(a.mobile.soon)}</p>`),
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
<div class="stores"><a class="store is-live" href="${PLAY_STORE}" rel="noopener">${ICON_ANDROID}<b>${esc(m.stores.android)}</b><span class="badge">${esc(m.stores.available || COPY.en.mobile.stores.available)}</span></a><div class="store">${ICON_APPLE}<b>${esc(m.stores.ios)}</b><span class="badge">${esc(m.stores.soon)}</span></div></div>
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
<div class="grid three auto-grid">${cards}</div>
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
  const p = comparisonCopy(s, key);
  const head = p.head.map((cell) => `<th scope="col">${esc(cell)}</th>`).join("");
  const rows = p.rows.map(([label, ...cells]) => `<tr><th scope="row">${esc(label)}</th>${cells.map((cell) => `<td>${esc(cell)}</td>`).join("")}</tr>`).join("\n");
  const qa = p.faq.map(([q, a]) => `<article><h3>${esc(q)}</h3><p>${esc(a)}</p></article>`).join("\n");
  const sources = p.sources.map(([label, href]) => `<li><a href="${href.startsWith("/") ? href : esc(href)}"${href.startsWith("http") ? ' rel="noopener"' : ""}>${esc(label)}</a></li>`).join("");
  const others = Object.keys(COMPARISONS).filter((k) => k !== key).map((k) => `<a class="doc-link" href="${url(`compare-${k}`, c.lang)}">${esc(comparisonCopy(s, k).eyebrow)}</a>`).join("");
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

// Signed registry snapshot (scripts/sync-plugin-registry.mjs) and the example plugins shipped in the repository.
const PLUGIN_REGISTRY = JSON.parse(fs.readFileSync(path.join(root, "apps/site/plugins-registry.json"), "utf8"));
const PLUGIN_EXAMPLES = fs.readdirSync(path.join(root, "examples/plugins"), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => {
  const dir = path.join(root, "examples/plugins", entry.name);
  const { ok, errors, manifest } = validateManifest(JSON.parse(fs.readFileSync(path.join(dir, "noyau-plugin.json"), "utf8")));
  if (!ok) throw new Error(`examples/plugins/${entry.name}: ${errors.join(" ")}`);
  const icon = manifest.icon?.endsWith(".svg") && fs.existsSync(path.join(dir, manifest.icon)) ? safeIcon(fs.readFileSync(path.join(dir, manifest.icon), "utf8")) : null;
  return { dir: entry.name, id: manifest.id, name: manifest.name, description: manifest.description, icon, types: pluginTypes(summarizeContributes(manifest.contributes)) };
}).sort((a, b) => a.id.localeCompare(b.id));

function pluginsPage(c) {
  const p = PLUGINS_COPY[c.lang] || PLUGINS_COPY.en;
  const pluginsRepo = "https://github.com/getnoyau/noyau-plugins";
  const trustCards = p.trust.map(([title, desc]) => `<div class="card"><h3>${esc(title)}</h3><p>${esc(desc)}</p></div>`).join("\n");
  const examples = PLUGIN_EXAMPLES.map((example) => ({ ...example, ...pluginText(example, c.lang) }));
  const docsHref = ROUTES["doc-plugins-guide"][DOC_LANGS.includes(c.lang) ? c.lang : "en"];
  const catalog = pluginsCatalogHtml({ lang: c.lang, esc, registry: PLUGIN_REGISTRY, examples, docsHref, repoUrl: REPO });
  const stepItems = p.steps.map(([title, desc], i) => `<li><span class="step-n">${i + 1}</span><h3>${esc(title)}</h3><p>${esc(desc)}</p></li>`).join("\n");
  const body = `
<section class="hero"><div class="wrap">
<p class="eyebrow">${esc(p.eyebrow)}</p>
<h1>${esc(p.h1)}</h1>
<p class="lead">${esc(p.lead)}</p>
<div class="actions"><a class="btn primary" href="#publish">${esc(p.ctaPrimary)}</a><a class="btn" href="${pluginsRepo}">${esc(p.ctaSecondary)}</a></div>
</div></section>
<section id="catalog" class="plug-catalog"><div class="wrap">
<h2>${esc(p.catalogTitle)}</h2>
<p class="lead">${esc(p.catalogLead)}</p>
${catalog.catalog}
${catalog.details}
</div></section>
<section><div class="wrap">
<h2>${esc(p.trustTitle)}</h2>
<div class="grid two">${trustCards}</div>
</div></section>
<section id="build" class="plug-catalog"><div class="wrap">
${catalog.build}
</div></section>
<section id="publish"><div class="wrap">
<h2>${esc(p.buildTitle)}</h2>
<p class="lead">${esc(p.buildLead)}</p>
<ol class="home-steps">${stepItems}</ol>
<div class="home-install"><div class="install-box"><div class="cmd"><code>${esc(p.cmd)}</code><button type="button" class="btn primary copy" data-copy="${esc(p.cmd)}" data-copied="${esc(c.install.copied)}">${esc(c.install.copy)}</button></div></div></div>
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
const cssUrl = asset("site.css", `${baseCss}\n${[...hoisted].map(([rule, id]) => `[data-s="${id}"]{${rule}}`).join("\n")}\n`);
for (const [rel, content] of pending.splice(0)) writeNow(rel, content.replaceAll(CSS_MARK, cssUrl));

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
