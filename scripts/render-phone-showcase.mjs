#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Renders the phone clips shown next to each desktop homepage showcase clip, step for step in sync with it.
// Usage: FFMPEG=/path/ffmpeg node scripts/render-phone-showcase.mjs [fr en es de] [home note chat more] (after render-showcase.mjs)
// Output: apps/site/media/sc-m-<clip>-<lang>.mp4
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { chromium } from "@playwright/test";
import sharp from "sharp";
import { SHOWCASE } from "./showcase/texts.mjs";
import { TAGLINES } from "./store-marketing/copy.mjs";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const demo = path.join(root, "dist-site", "demo");
const media = path.join(root, "apps", "site", "media");
const durations = JSON.parse(fs.readFileSync(path.join(root, "apps", "site", "showcase.json"), "utf8"));
// Step times of the desktop clips (written by render-showcase.mjs): the phone clips replay the same steps at the same moments.
const timelineFile = path.join(root, "apps", "site", "showcase-timeline.json");
const timeline = fs.existsSync(timelineFile) ? JSON.parse(fs.readFileSync(timelineFile, "utf8")) : {};
const FFMPEG = process.env.FFMPEG || "ffmpeg";
const MIME = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json" };

function serve(dir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const clean = (req.url || "/").split("?")[0].replace(/^\/demo/, "") || "/";
      let file = path.join(dir, clean === "/" ? "index.html" : clean);
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dir, "index.html");
      res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, base: `http://127.0.0.1:${server.address().port}/demo` }));
  });
}

async function smoothScroll(page, selector, toY, durationMs) {
  await page.evaluate(({ selector, toY, durationMs }) => new Promise((resolve) => {
    const el = selector ? document.querySelector(selector) : document.scrollingElement;
    if (!el) return resolve();
    const from = el.scrollTop;
    const start = performance.now();
    const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
    const step = (now) => {
      const p = Math.min(1, (now - start) / durationMs);
      el.scrollTop = from + (toY - from) * ease(p);
      if (p < 1) requestAnimationFrame(step); else resolve();
    };
    requestAnimationFrame(step);
  }), { selector, toY, durationMs });
}

async function hideChrome(page) {
  await page.addStyleTag({ content: ".demo-banner, .native-demo-bar, .ny-jump-latest, .agent-chat-resync-pill, .task-ticket-suggest { display: none !important; } * { scrollbar-width: none !important; }" }).catch(() => {});
}

// Clip clock: `at(s)` waits until s seconds into the clip, so phone steps land on the desktop clip's step times.
function clock(start) {
  return async (seconds) => { const left = start + seconds * 1000 - Date.now(); if (left > 0) await new Promise((resolve) => setTimeout(resolve, left)); };
}

// A finger tap: the element glides into view, a ripple shows where the finger lands, then the real click.
async function tap(page, locator, at, seconds) {
  const target = locator.first();
  await at(Math.max(0, seconds - 0.45));
  await target.evaluate((el) => el.scrollIntoView({ behavior: "smooth", block: "center" })).catch(() => {});
  await at(seconds);
  const box = await target.boundingBox().catch(() => null);
  if (box) {
    await page.evaluate(({ x, y }) => {
      const dot = document.createElement("i");
      dot.style.cssText = `position:fixed;left:${x}px;top:${y}px;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;border:2px solid #b8ff5e;background:rgba(184,255,94,.25);z-index:2147483647;pointer-events:none;transition:transform .5s ease-out,opacity .5s ease-out`;
      document.documentElement.append(dot);
      requestAnimationFrame(() => { dot.style.transform = "scale(1.6)"; dot.style.opacity = "0"; });
      setTimeout(() => dot.remove(), 600);
    }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  }
  await target.click({ force: true, timeout: 4000 }).catch((error) => console.warn(`tap failed: ${error.message.split("\n")[0]}`));
}

const TEAM_LABEL = /^(Équipe|Team|Equipo)$/;
const ATLAS_PLAN = /(Plan de lancement Atlas|Atlas launch plan|Plan de lanzamiento de Atlas|Atlas-Launchplan)/;
const ONE_CLICK = /(Réserver en un clic|Book in one click|Reservar en un clic|Mit einem Klick buchen)/;
// Demo task scene: the card reaches review 6 s and done 8 s after the scene starts (TASK_SCENE_STEPS).
const TASK_REVIEW = 6, TASK_DONE = 8;

const SCENES = {
  // Same steps as the desktop clip, phone-style: the team sheet from the Atlas project, then its exchanges going live.
  async home(page, base, lang, m, begin) {
    await page.goto(`${base}/?view=projects`);
    await hideChrome(page);
    await page.locator("main").getByText("Atlas", { exact: true }).first().click();
    await page.waitForTimeout(1200);
    const at = begin();
    await tap(page, page.locator("main button").filter({ hasText: TEAM_LABEL }), at, m.dialog);
    const dialog = page.locator(".team-launch");
    const topic = dialog.locator("#team-topic");
    await tap(page, topic, at, m.topic);
    await topic.pressSequentially(SHOWCASE[lang].home.topic, { delay: 20 });
    for (const index of [0, 2, 3]) await tap(page, dialog.locator(".team-role").nth(index), at, m[`role${index}`]);
    const cards = dialog.locator(".team-card");
    await tap(page, cards.nth(1).locator(".team-engines button.codex"), at, m.codex);
    await tap(page, cards.nth(2).locator(".team-engines button.antigravity"), at, m.antigravity);
    await tap(page, dialog.locator(".team-advanced summary"), at, m.advanced);
    await tap(page, dialog.locator(".team-segment button").filter({ hasText: /^10/ }), at, m.cap);
    await tap(page, dialog.locator("button[type=submit]"), at, m.launch);
    await tap(page, page.locator(".pw-head-tool"), at, m.map);
    await at(m.team);
    await page.evaluate(() => { window.noyauDemoScene("team"); window.__tick = setInterval(() => window.dispatchEvent(new CustomEvent("noyau:map-refresh")), 400); });
    await at(m.team + 1.2);
    await page.locator(".amap-body").first().evaluate((el) => el.scrollIntoView({ behavior: "smooth", block: "start" })).catch(() => {});
  },

  // The agent's message creates the task, the card crosses the Atlas board, its report, then the launch note.
  async note(page, base, lang, m, begin) {
    await page.goto(`${base}/?session=demo-team-1`);
    await hideChrome(page);
    await page.locator(".agent-conversation").first().waitFor({ timeout: 15000 });
    await page.waitForTimeout(1000);
    const at = begin();
    await at(m.tasks);
    await page.evaluate(() => { window.noyauDemoScene("tasks"); window.__tick = setInterval(() => document.dispatchEvent(new Event("visibilitychange")), 300); });
    await at(m.tasks + 1.2);
    await smoothScroll(page, ".agent-chat-stream", 99999, 600);
    const space = page.locator(".ny-dock button[data-tab=space]");
    const tile = (re) => page.locator(".ny-space-tile").filter({ hasText: re });
    await tap(page, page.locator(".terminal-back"), at, m.tasksNav - 1);
    await tap(page, space, at, m.tasksNav - 0.4);
    await tap(page, tile(/^(Tâches|Tasks|Tareas|Aufgaben)$/), at, m.tasksNav + 0.2);
    await tap(page, page.locator(".todo-folder-name").filter({ hasText: /Atlas/ }), at, m.folder);
    // Follow the card to the zone it moves into.
    const zone = (index) => page.locator(".todo-mobile-zones button").nth(index);
    if (m.tasks + TASK_REVIEW + 0.3 > m.folder) await tap(page, zone(1), at, Math.max(m.folder + 0.8, m.tasks + TASK_REVIEW + 0.3));
    await tap(page, zone(2), at, Math.max(m.folder + 1.6, m.tasks + TASK_DONE + 0.3));
    await at(m.comments - 0.3);
    await page.evaluate(() => clearInterval(window.__tick));
    const card = page.locator(".todo-board-card").filter({ hasText: ONE_CLICK });
    await tap(page, card.locator(".todo-comments-trigger"), at, m.comments);
    await at(m.comments + 0.5);
    await card.locator(".todo-comments-list").first().evaluate((el) => el.scrollIntoView({ behavior: "smooth", block: "center" })).catch(() => {});
    await tap(page, space, at, m.notesNav - 0.4);
    await tap(page, tile(/^(Notes|Notas|Notizen)$/), at, m.notesNav + 0.2);
    await tap(page, page.locator(".nyn-item").filter({ hasText: ATLAS_PLAN }), at, m.note);
  },

  async chat(page, base, lang, m, begin, targetMs) {
    const t0 = Date.now();
    begin(0.8);
    // Mirror Desktop sc-chat 1:1 on the exact same session (demo-atlas-checkout) with demo-scene="deliver".
    // Desktop intro (2.45s) + focus/click composer (1.0s) = 3.45s (+ 0.8s ffmpeg trim = 4.25s from t0).
    await page.goto(`${base}/?session=demo-atlas-checkout`);
    await page.waitForSelector(".agent-conversation textarea", { timeout: 15000 }).catch(() => {});
    await hideChrome(page);
    await smoothScroll(page, ".agent-chat-stream, .page", 9999, 600);
    const waitToType = 4250 - (Date.now() - t0);
    if (waitToType > 0) await page.waitForTimeout(waitToType);
    const composer = page.locator(".agent-conversation textarea").first();
    if (await composer.isVisible().catch(() => false)) {
      await composer.click().catch(() => {});
      await composer.pressSequentially(SHOWCASE[lang].chat.ask, { delay: 26 });
      await page.waitForTimeout(900);
      await composer.press("Enter");
    }
    // Follow the live quota switch incident and delivered reply as they stream in, in sync with Desktop.
    const incident = page.locator(".agent-chat-incident").last();
    await incident.waitFor({ timeout: 9000 }).catch(() => {});
    await smoothScroll(page, ".agent-chat-stream, .page", 9999, 800);
    await page.locator(".agent-conversation").getByText(/57/).last().waitFor({ timeout: 9000 }).catch(() => {});
    await page.waitForTimeout(300);
    await smoothScroll(page, ".agent-chat-stream, .page", 9999, 1000);
    const left = targetMs - (Date.now() - t0);
    if (left > 0) await page.waitForTimeout(left);
  },

};

// "And much more": the App Preview's three.js outro (the Noyau logo gathering, then its tagline), frame by frame.
async function renderMore(lang, dur, dir) {
  const rootServer = http.createServer((req, res) => {
    const file = path.join(root, decodeURIComponent((req.url || "/").split("?")[0]));
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": MIME[path.extname(file)] || (file.endsWith(".mjs") ? "text/javascript" : "application/octet-stream") });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => rootServer.listen(0, "127.0.0.1", resolve));
  const gl = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  try {
    const page = await gl.newPage({ viewport: { width: 443, height: 960 }, deviceScaleFactor: 2 });
    await page.goto(`http://127.0.0.1:${rootServer.address().port}/scripts/store-marketing/director.html`);
    await page.waitForFunction(() => window.ready);
    await page.evaluate(() => document.fonts.ready);
    const OUTRO = 100;
    await page.evaluate((config) => window.setup(config), { segs: [], outro: OUTRO, tagIntro: TAGLINES[lang][0], tagOutro: TAGLINES[lang][1] });
    const frames = Math.round(dur * 30);
    for (let f = 0; f < frames; f++) {
      await page.evaluate((t) => window.render(t, null, null, []), OUTRO + f / 30);
      await page.screenshot({ path: path.join(dir, `${String(f).padStart(5, "0")}.jpg`), type: "jpeg", quality: 92 });
    }
  } finally {
    await gl.close();
    rootServer.close();
  }
  return ["-framerate", "30", "-i", path.join(dir, "%05d.jpg")];
}

const ALL_LANGS = ["fr", "en", "es", "de"];
const ALL_CLIPS = ["home", "note", "chat", "more"];
const cli = process.argv.slice(2);
const langs = cli.filter((a) => ALL_LANGS.includes(a));
const clips = cli.filter((a) => ALL_CLIPS.includes(a));
const targetLangs = langs.length ? langs : ALL_LANGS;
const targetClips = clips.length ? clips : ALL_CLIPS;
const LOCALES = { fr: "fr-FR", en: "en-US", es: "es-ES", de: "de-DE" };

async function recordScene(clip, lang, dur, marks, videoDir) {
  if (clip !== "chat" && !Object.keys(marks).length) throw new Error(`No desktop step times for ${clip}-${lang}: run scripts/render-showcase.mjs ${clip} ${lang} first.`);
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: LOCALES[lang],
    serviceWorkers: "block",
    recordVideo: { dir: videoDir, size: { width: 390, height: 844 } },
  });
  await ctx.addInitScript(({ lang: l, clip: c, topic }) => {
    localStorage.setItem("noyau:demo", "1");
    localStorage.setItem("noyau:lang", l);
    localStorage.setItem("noyau:theme", "noyau");
    sessionStorage.setItem("noyau:demo-tour-seen", "1");
    if (c === "chat") localStorage.setItem("noyau:demo-scene", "deliver");
    // The tasks clip starts from the team's conversation; the home clip launches the team live.
    if (c === "note" && topic) localStorage.setItem("noyau:demo-team", JSON.stringify({ topic }));
    const inject = () => {
      if (document.getElementById("ny-hide-demo-chrome")) return;
      const st = document.createElement("style");
      st.id = "ny-hide-demo-chrome";
      st.textContent = ".demo-banner, .native-demo-bar, .ny-jump-latest, .agent-chat-resync-pill, .task-ticket-suggest { display: none !important; } * { scrollbar-width: none !important; }";
      (document.head || document.documentElement).appendChild(st);
    };
    inject();
    document.addEventListener("DOMContentLoaded", inject);
  }, { lang, clip, topic: SHOWCASE[lang]?.home?.topic || "" });
  const page = await ctx.newPage();
  // The recording starts with the page; the clip starts when the scene calls begin(), once its first screen is ready.
  const videoStart = Date.now();
  let clipStart = 0;
  const begin = (lead = 0) => { clipStart = Date.now() + lead * 1000; return clock(clipStart); };
  await SCENES[clip](page, base, lang, marks, begin, Math.round((dur + 1.5) * 1000));
  await clock(clipStart)(dur + 0.3);
  const video = page.video();
  await ctx.close();
  return ["-ss", ((clipStart - videoStart) / 1000).toFixed(3), "-i", await video.path()];
}

const { server, base } = await serve(demo);
const browser = await chromium.launch();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-sc-phone-"));

try {
  for (const lang of targetLangs) {
    for (const clip of targetClips) {
      const dur = Number(durations[clip] || 15);
      const videoDir = path.join(tmp, `${clip}-${lang}`);
      fs.mkdirSync(videoDir, { recursive: true });
      const marks = timeline[clip]?.[lang] || {};
      let input;
      if (clip === "more") input = await renderMore(lang, dur, videoDir);
      else input = await recordScene(clip, lang, dur, marks, videoDir);
      const outMp4 = path.join(media, `sc-m-${clip}-${lang}.mp4`);
      const size = clip === "more" ? "780:1688" : "390:844";
      const res = spawnSync(FFMPEG, [
        "-v", "error", "-y", ...input,
        "-t", String(dur),
        "-vf", `scale=${size}:force_original_aspect_ratio=increase,crop=${size},fps=30`,
        "-an", "-c:v", "libx264", "-preset", "medium", "-crf", "26",
        "-pix_fmt", "yuv420p", "-movflags", "+faststart", outMp4,
      ], { encoding: "utf8" });
      if (res.status !== 0) throw new Error(`ffmpeg failed for ${clip}-${lang}: ${res.stderr}`);
      // Poster = first frame, so the pane never flashes another screen before the clip plays.
      const still = path.join(videoDir, "poster.png");
      const grab = spawnSync(FFMPEG, ["-v", "error", "-y", "-i", outMp4, "-frames:v", "1", "-vf", "scale=390:844", still], { encoding: "utf8" });
      if (grab.status !== 0) throw new Error(`poster failed for ${clip}-${lang}: ${grab.stderr}`);
      await sharp(still).webp({ quality: 78 }).toFile(path.join(media, `sc-m-${clip}-${lang}.webp`));
      const sizeKb = (fs.statSync(outMp4).size / 1024).toFixed(0);
      console.log(`sc-m-${clip}-${lang}.mp4: ${dur}s, ${sizeKb} KB`);
    }
  }
} finally {
  await browser.close();
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
