#!/usr/bin/env node
// Renders synchronized mobile companion clips (390x844) matching each desktop homepage showcase tab.
// Usage: FFMPEG=/path/ffmpeg node scripts/render-phone-showcase.mjs [fr en es de] [home note chat more]
// Output: apps/site/media/sc-m-<clip>-<lang>.mp4
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { chromium } from "@playwright/test";
import { SHOWCASE } from "./showcase/texts.mjs";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const demo = path.join(root, "dist-site", "demo");
const media = path.join(root, "apps", "site", "media");
const durations = JSON.parse(fs.readFileSync(path.join(root, "apps", "site", "showcase.json"), "utf8"));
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
  await page.addStyleTag({ content: ".demo-banner, .native-demo-bar { display: none !important; } * { scrollbar-width: none !important; }" }).catch(() => {});
}

const SCENES = {
  async home(page, base, lang, targetMs) {
    const t0 = Date.now();
    // Mirror Desktop sc-home: Atlas project while Desktop opens & configures the Agent Team modal (~9.5s), then live team thread!
    await page.goto(`${base}/?view=projects`);
    await hideChrome(page);
    await page.waitForTimeout(1800);
    const atlas = page.locator("main").getByText("Atlas", { exact: true }).first();
    if (await atlas.isVisible().catch(() => false)) {
      await atlas.click().catch(() => {});
      await page.waitForTimeout(1800);
      await smoothScroll(page, ".page", 220, 2200);
      await page.waitForTimeout(1400);
      await smoothScroll(page, ".page", 0, 1400);
    }
    const waitTeam = 10200 - (Date.now() - t0);
    if (waitTeam > 0) await page.waitForTimeout(waitTeam);
    // Team launched on Desktop -> open the live team conversation on Phone in sync
    await page.goto(`${base}/?session=demo-team-1`);
    await page.waitForSelector(".agent-conversation", { timeout: 15000 }).catch(() => {});
    await hideChrome(page);
    await page.evaluate(() => { window.noyauDemoScene?.("team"); }).catch(() => {});
    await page.waitForTimeout(1800);
    await smoothScroll(page, ".agent-chat-stream, .page", 9999, 2600);
    await page.waitForTimeout(1800);
    await smoothScroll(page, ".agent-chat-stream, .page", 9999, 2200);
    const left = targetMs - (Date.now() - t0);
    if (left > 0) await page.waitForTimeout(left);
  },

  async note(page, base, lang, targetMs) {
    const t0 = Date.now();
    const half = Math.floor(targetMs / 2);
    // First half: Tasks view, calm and readable
    await page.goto(`${base}/?view=todos`);
    await hideChrome(page);
    await page.waitForTimeout(2600);
    await smoothScroll(page, ".page", 220, 2600);
    await page.waitForTimeout(2200);
    await smoothScroll(page, ".page", 0, 1800);
    const waitMid = half - (Date.now() - t0);
    if (waitMid > 0) await page.waitForTimeout(waitMid);
    // Second half: Notes view, open Atlas launch plan calmly
    await page.goto(`${base}/?view=notes`);
    await hideChrome(page);
    await page.waitForTimeout(2200);
    const note = page.locator(".nyn-item").filter({ hasText: /(Plan de lancement Atlas|Atlas launch plan|Plan de lanzamiento de Atlas|Atlas-Launchplan)/ }).first();
    if (await note.isVisible().catch(() => false)) {
      await note.click().catch(() => {});
      await page.waitForTimeout(2400);
      await smoothScroll(page, ".nyn-editor, .page", 200, 2600);
    }
    const left = targetMs - (Date.now() - t0);
    if (left > 0) await page.waitForTimeout(left);
  },

  async chat(page, base, lang, targetMs) {
    const t0 = Date.now();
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

  async more(page, base, lang, targetMs) {
    const t0 = Date.now();
    await page.goto(`${base}/?view=projects`);
    await hideChrome(page);
    await page.waitForTimeout(2200);
    await smoothScroll(page, ".page", 240, 1800);
    await page.waitForTimeout(1400);
    await page.goto(`${base}/?view=settings`);
    await hideChrome(page);
    await page.waitForTimeout(1600);
    await smoothScroll(page, ".page", 200, 1400);
    const left = targetMs - (Date.now() - t0);
    if (left > 0) await page.waitForTimeout(left);
  },
};

const ALL_LANGS = ["fr", "en", "es", "de"];
const ALL_CLIPS = ["home", "note", "chat", "more"];
const cli = process.argv.slice(2);
const langs = cli.filter((a) => ALL_LANGS.includes(a));
const clips = cli.filter((a) => ALL_CLIPS.includes(a));
const targetLangs = langs.length ? langs : ALL_LANGS;
const targetClips = clips.length ? clips : ALL_CLIPS;
const LOCALES = { fr: "fr-FR", en: "en-US", es: "es-ES", de: "de-DE" };

const { server, base } = await serve(demo);
const browser = await chromium.launch();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-sc-phone-"));

try {
  for (const lang of targetLangs) {
    for (const clip of targetClips) {
      const dur = Number(durations[clip] || 15);
      const videoDir = path.join(tmp, `${clip}-${lang}`);
      fs.mkdirSync(videoDir, { recursive: true });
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
        if (c === "home" && topic) localStorage.setItem("noyau:demo-team", JSON.stringify({ topic }));
        const inject = () => {
          if (document.getElementById("ny-hide-demo-chrome")) return;
          const st = document.createElement("style");
          st.id = "ny-hide-demo-chrome";
          st.textContent = ".demo-banner, .native-demo-bar, .ny-jump-latest, .agent-chat-resync-pill { display: none !important; } * { scrollbar-width: none !important; }";
          (document.head || document.documentElement).appendChild(st);
        };
        inject();
        document.addEventListener("DOMContentLoaded", inject);
      }, { lang, clip, topic: SHOWCASE[lang]?.home?.topic || "" });
      const page = await ctx.newPage();
      await SCENES[clip](page, base, lang, Math.round((dur + 1.5) * 1000));
      const video = page.video();
      await ctx.close();
      const rawWebm = await video.path();
      const outMp4 = path.join(media, `sc-m-${clip}-${lang}.mp4`);
      // Trim 0.8s initial load flash, clamp to exact desktop clip duration so timelines stay 1:1 synced.
      const res = spawnSync(FFMPEG, [
        "-v", "error", "-y", "-ss", "0.8", "-i", rawWebm,
        "-t", String(dur),
        "-vf", "scale=390:844:force_original_aspect_ratio=increase,crop=390:844,fps=30",
        "-an", "-c:v", "libx264", "-preset", "medium", "-crf", "26",
        "-pix_fmt", "yuv420p", "-movflags", "+faststart", outMp4,
      ], { encoding: "utf8" });
      if (res.status !== 0) throw new Error(`ffmpeg failed for ${clip}-${lang}: ${res.stderr}`);
      const sizeKb = (fs.statSync(outMp4).size / 1024).toFixed(0);
      console.log(`sc-m-${clip}-${lang}.mp4: ${dur}s, ${sizeKb} KB`);
    }
  }
} finally {
  await browser.close();
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
