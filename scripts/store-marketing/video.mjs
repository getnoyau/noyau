// SPDX-License-Identifier: AGPL-3.0-only
// App Preview (886x1920, 30 fps): three.js intro/outro around real app footage driven frame by frame.
// Needs the store build served on APP (vite preview, port 5361) and an ffmpeg with libx264 (FFMPEG).
// Unset DISPLAY when no X server is reachable, or WebGL fails. node scripts/store-marketing/video.mjs <lang> [maxSeconds]
import fs from "node:fs"; import http from "node:http"; import path from "node:path"; import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { COPY } from "./copy.mjs";
const ROOT = new URL("../../", import.meta.url).pathname.replace(/\/$/, ""), OUT = process.env.STORE_OUT, FFMPEG = process.env.FFMPEG || "ffmpeg";
if (!OUT) throw new Error("STORE_OUT is required");
const lang = process.argv[2] || "fr", LIMIT = Number(process.argv[3] || 99);
const FPS = 30, APP = process.env.APP || "http://localhost:5361", PORT = 5381 + ["fr", "en", "es", "de"].indexOf(lang);
const OUTRO = 26.4, END = 29.6;
const TAG = {
  fr: ["Vos agents IA, dans votre poche.", "Toute votre équipe d'agents IA, au même endroit."],
  en: ["Your AI agents, in your pocket.", "Your whole team of AI agents, in one place."],
  es: ["Tus agentes de IA, en tu bolsillo.", "Todo tu equipo de agentes de IA, en un solo lugar."],
  de: ["Deine KI-Agenten in der Hosentasche.", "Dein ganzes Team aus KI-Agenten an einem Ort."],
}[lang];
const REPLY = { fr: "Parfait, ouvre la PR et préviens-moi.", en: "Great, open the PR and ping me.", es: "Perfecto, abre la PR y avísame.", de: "Super, öffne den PR und sag mir Bescheid." }[lang];
const screens = ["1-accueil", "2-fil", "3-projets", "4-taches", "5-connexion"];
const bounds = [3.0, 8.0, 13.6, 17.6, 22.4, OUTRO];
const segs = screens.map((s, i) => ({ start: bounds[i], end: bounds[i + 1], caption: COPY[s][lang][0], top: s === "2-fil" ? 168 : 0 }));

const MIME = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".woff2": "font/woff2", ".jpg": "image/jpeg", ".png": "image/png" };
const server = http.createServer((q, r) => { const u = decodeURIComponent(q.url.split("?")[0]), f = u.startsWith("/work/") ? path.join(OUT, u.slice(5)) : path.join(ROOT, u); if (!(f.startsWith(ROOT) || f.startsWith(OUT)) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(r); }).listen(PORT, "127.0.0.1");

const work = `${OUT}/work-${lang}`; fs.rmSync(work, { recursive: true, force: true }); fs.mkdirSync(`${work}/app`, { recursive: true }); fs.mkdirSync(`${work}/frames`);
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const director = await browser.newPage({ viewport: { width: 443, height: 960 }, deviceScaleFactor: 2 });
director.on("pageerror", (e) => console.log("director error", e.message));
await director.goto(`http://127.0.0.1:${PORT}/scripts/store-marketing/director.html`); await director.waitForFunction(() => window.ready); await director.evaluate(() => document.fonts.ready);
await director.evaluate((c) => window.setup(c), { segs, outro: OUTRO, tagIntro: TAG[0], tagOutro: TAG[1] });

const locales = { fr: "fr-FR", en: "en-US", es: "es-ES", de: "de-DE" };
const ctxOpts = { viewport: { width: 443, height: 960 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: locales[lang], serviceWorkers: "block" };
const native = () => {
  window.CapacitorCustomPlatform = { name: "ios", plugins: {} };
  window.Capacitor = { PluginHeaders: [{ name: "NoyauPairing", methods: [{ name: "browse", rtype: "promise" }] }], nativePromise: async () => ({ servers: [{ id: "a1b2c3d4e5f6", name: "MacBook Pro", host: "192.168.1.8", port: 4243 }] }) };
};
const ctx = await browser.newContext(ctxOpts); await ctx.addInitScript(native);
let app = await ctx.newPage();
const still = async () => { await app.addStyleTag({ content: "*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}.native-demo-bar{display:none!important}" }).catch(() => {}); await app.waitForTimeout(500); };
const scroller = () => app.evaluate(() => { window.__sc = [...document.querySelectorAll("*")].filter((e) => { const s = getComputedStyle(e); return /(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 20; }).sort((a, b) => b.clientHeight - a.clientHeight)[0] || document.scrollingElement; return window.__sc.scrollHeight - window.__sc.clientHeight; });
const scrollTo = (y) => app.evaluate((v) => { window.__sc.scrollTop = v; }, y);
const center = async (loc) => { try { const b = await loc.first().boundingBox({ timeout: 2000 }); return b && { x: b.x + b.width / 2, y: b.y + b.height / 2 }; } catch { return null; } };
const ease = (p) => { p = Math.max(0, Math.min(1, p)); return p < .5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2; };

const ripples = []; const tap = (pt, t) => pt && ripples.push({ ...pt, t });
let state = {}, n = 0, src = null, prevSrc = null;
const enter = {
  async 0() {
    await app.goto(`${APP}/`); await app.evaluate(() => localStorage.setItem("noyau:demo", "1")); await app.goto(`${APP}/`);
    await app.locator(".content").waitFor(); await still(); state.max = await scroller();
    tap(await center(app.getByText(/Paiement en un geste|One-tap checkout/)), 7.45);
  },
  async 1() {
    await app.goto(`${APP}/?session=demo-atlas-checkout`); await app.locator(".agent-chat-compose").first().waitFor(); await still();
    await scroller(); await app.evaluate(() => { window.__sc.scrollTop = 1e6; });
    state.box = app.locator(".agent-chat-compose textarea").first(); state.typed = -1;
    tap(await center(state.box), 8.75);
    tap(await center(app.locator(".agent-chat-compose button").last()), 12.6);
    tap(await center(app.getByRole("link", { name: /Projets|Projects|Proyectos|Projekte/ }).or(app.getByRole("button", { name: /^(Projets|Projects|Proyectos|Projekte)$/ }))), 13.25);
  },
  async 2() {
    await app.goto(`${APP}/?view=projects`); await app.waitForTimeout(800); await still(); state.max = await scroller();
    tap(await center(app.getByRole("link", { name: /Tâches|Tasks|Tareas|Aufgaben/ }).or(app.getByRole("button", { name: /^(Tâches|Tasks|Tareas|Aufgaben)$/ }))), 17.25);
  },
  async 3() {
    await app.goto(`${APP}/?view=todos`); await app.waitForTimeout(600);
    await app.getByRole("button", { name: /^(All tasks|Toutes les tâches|Todas las tareas|Alle Aufgaben)/ }).first().click(); await still();
    state.tab = app.getByRole("button", { name: /tester|test|prüfen|probar|revis/i }).first(); state.clicked = false;
    tap(await center(state.tab), 19.9);
  },
  async 4() {
    const fresh = await browser.newContext(ctxOpts); await fresh.addInitScript(native); app = await fresh.newPage(); await app.goto(`${APP}/`);
    await app.locator(".native-welcome__connect").waitFor(); await still();
    tap(await center(app.getByText("MacBook Pro")), 24.6);
  },
};
const update = {
  async 0(t) { const y = Math.round(Math.min(state.max, 430) * (ease((t - 3.6) / 2.0) - ease((t - 6.0) / 1.2))); if (y === state.y) return false; state.y = y; await scrollTo(y); return true; },
  async 1(t) { const k = Math.max(0, Math.min(REPLY.length, Math.floor((t - 9.0) / 3.0 * REPLY.length))); if (k === state.typed) return false; state.typed = k; await state.box.fill(REPLY.slice(0, k)); return true; },
  async 2(t) { const y = Math.round(Math.min(state.max, 160) * ease((t - 14.6) / 2.0)); if (y === state.y) return false; state.y = y; await scrollTo(y); return true; },
  async 3(t) { if (t < 20.1 || state.clicked) return false; state.clicked = true; await state.tab.click().catch(() => {}); await still(); return true; },
  async 4() { return false; },
};

const frames = Math.round(Math.min(END, LIMIT) * FPS); let seg = -1;
for (let f = 0; f < frames; f++) {
  const t = f / FPS;
  const want = t < OUTRO ? Math.max(0, bounds.findLastIndex((b) => t >= b)) : 4;
  let dirty = false;
  if (want !== seg && t < OUTRO) { prevSrc = src; seg = want; state = {}; await enter[seg](); dirty = true; }
  if (t < OUTRO && await update[seg](t)) dirty = true;
  if (dirty || !src) { n++; src = `work-${lang}/app/${n}.jpg`; await app.screenshot({ path: `${OUT}/${src}`, type: "jpeg", quality: 94 }); }
  await director.evaluate(([t, a, b, r]) => window.render(t, a, b, r), [t, `/work/${src}`, prevSrc && `/work/${prevSrc}`, ripples]);
  await director.screenshot({ path: `${work}/frames/${String(f).padStart(5, "0")}.jpg`, type: "jpeg", quality: 95 });
  if (f % 90 === 0) console.log(lang, "frame", f, "/", frames);
}
await browser.close(); server.close();
const out = `${OUT}/preview-${lang}.mp4`;
execFileSync(FFMPEG, ["-v", "error", "-y", "-framerate", String(FPS), "-i", `${work}/frames/%05d.jpg`, "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100",
  "-shortest", "-c:v", "libx264", "-profile:v", "high", "-level", "4.0", "-pix_fmt", "yuv420p", "-preset", "slow", "-crf", "16", "-maxrate", "11M", "-bufsize", "16M", "-r", "30",
  "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart", out]);
fs.rmSync(work, { recursive: true, force: true }); console.log("written", out);
