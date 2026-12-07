#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Homepage showcase clips: the real demo app filmed live (short title, then camera, cursor and real clicks/typing).
// Usage: npm run build:site && FFMPEG=/path/ffmpeg node scripts/render-showcase.mjs [fr en es de] [home note chat phone more]
// Output: apps/site/media/sc-<clip>-<lang>.mp4 + .webp poster, durations in site/showcase.json, step times in site/showcase-timeline.json.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import sharp from "sharp";
import { SHOWCASE } from "./showcase/texts.mjs";
import { director, encodeClip, recordClip, slowClock } from "./showcase/film.mjs";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const media = path.join(root, "apps/site/media");
const siteDir = path.join(root, "dist-site");
const ffmpeg = process.env.FFMPEG || "ffmpeg";
// SLOW: the page runs SLOW times slower and frames are retimed, so a busy machine still yields smooth 30 fps.
// SCALE: the 1440x900 layout is captured at SCALE device pixels per CSS pixel for sharp full-screen playback.
const SLOW = Number(process.env.SHOWCASE_SLOW || 3), SCALE = Number(process.env.SHOWCASE_SCALE || 4 / 3);
const W = 1440, H = 900, PORT = Number(process.env.SHOWCASE_PORT || 5347);
const LANGS = ["fr", "en", "es", "de"], CLIPS = ["home", "note", "chat", "phone", "more"];
const args = process.argv.slice(2);
const langs = args.filter((a) => LANGS.includes(a)); const clips = args.filter((a) => CLIPS.includes(a));
if (!fs.existsSync(path.join(siteDir, "demo/index.html"))) { console.error("dist-site/demo missing: run npm run build:site first."); process.exit(1); }

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json", ".ico": "image/x-icon" };
const server = http.createServer((request, response) => {
  const pathname = decodeURIComponent(new URL(request.url, "http://x").pathname);
  // The phone scene is a standalone page next to this script, not part of the site.
  if (pathname === "/__more/") { response.writeHead(200, { "content-type": "text/html" }); return fs.createReadStream(path.join(root, "scripts/showcase/more.html")).pipe(response); }
  if (pathname === "/__phone/") { response.writeHead(200, { "content-type": "text/html" }); return fs.createReadStream(path.join(root, "scripts/showcase/phone.html")).pipe(response); }
  let file = path.join(siteDir, pathname);
  if (!file.startsWith(siteDir)) return response.writeHead(403).end();
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
  if (!fs.existsSync(file)) return response.writeHead(404).end();
  response.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(response);
});
await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms * SLOW));

// One short scene per clip: title, then a few live moves, each with a one-line callout.
const SCENES = {
  // 1. A team launched from "New agent" → "A team", then the same team writing to each other on the project map.
  home: { url: "/demo/?view=projects", async prepare(page) {
    await page.locator("main").getByText("Atlas", { exact: true }).first().click();
  }, async run(d, page, t) {
    await d.intro();
    await d.click(page.locator(".ny-new-button").first(), { seconds: 0.5 });
    await d.wait(200);
    await d.click(page.getByRole("menuitem").nth(1), { seconds: 0.4, mark: "dialog" });
    await d.wait(350);
    const dialog = page.locator(".team-launch");
    await d.focus(dialog, { scale: 1.3, seconds: 0.6, pad: 20 });
    const topic = dialog.locator("#team-topic");
    await d.click(topic, { seconds: 0.4, mark: "topic" });
    await topic.pressSequentially(t.topic, { delay: 20 * SLOW });
    for (const index of [0, 2, 3]) { await d.click(dialog.locator(".team-role").nth(index), { seconds: 0.28, mark: `role${index}` }); await d.wait(40); }
    const cards = dialog.locator(".team-card");
    await d.click(cards.nth(1).locator(".team-engines button.codex"), { seconds: 0.35, mark: "codex" });
    await d.click(cards.nth(2).locator(".team-engines button.antigravity"), { seconds: 0.35, mark: "antigravity" });
    await d.note(dialog.locator(".team-board"), t.notes[0], { side: "above", hold: 1100 });
    await d.clear(200);
    await d.click(dialog.locator(".team-advanced summary"), { seconds: 0.35, mark: "advanced" });
    await d.click(dialog.locator(".team-segment button").filter({ hasText: /^10/ }), { seconds: 0.35, mark: "cap" });
    await d.note(dialog.locator(".team-cap-row"), t.notes[1], { hold: 900 });
    await d.clear(200);
    await d.click(dialog.locator("button[type=submit]"), { seconds: 0.4, mark: "launch" });
    await d.wait(400);
    await d.reset(0.4);
    await d.click(page.locator(".pw-head-tool").filter({ hasText: /^(Carte|Map|Mapa|Karte)$/ }).first(), { seconds: 0.5, mark: "map" });
    await d.wait(400);
    await d.click(page.getByRole("button", { name: /^(Échanges|Exchanges|Intercambios|Austausch|Nachrichten)$/ }), { seconds: 0.5 });
    d.mark("team");
    await page.evaluate(() => { window.noyauDemoScene("team"); window.__tick = setInterval(() => window.dispatchEvent(new CustomEvent("noyau:map-refresh")), 400); });
    const body = page.locator(".amap-body");
    await d.focus(body, { scale: 1.2, seconds: 0.6, pad: 0 });
    await d.note(body, t.notes[2], { side: "top", hold: 2600 });
    await d.clear(200);
    await d.note(body, t.notes[3], { side: "top", hold: 2600 });
  } },
  // 2. The agent creates the task from its conversation, the task moves across the board, its report, then the notes.
  note: { url: "/demo/?session=demo-team-1", team: true, async run(d, page, t) {
    await d.intro();
    d.mark("tasks");
    await page.evaluate(() => { window.noyauDemoScene("tasks"); window.__tick = setInterval(() => document.dispatchEvent(new Event("visibilitychange")), 300); });
    const pill = page.locator(".agent-conversation .agent-chat-todo-ref").last();
    await d.focus(page.locator(".agent-conversation .agent-chat-messages, .agent-conversation").first(), { scale: 1.25, seconds: 0.6, pad: 60 });
    await pill.waitFor({ timeout: 15000 });
    await d.note(pill, t.notes[0], { side: "below", hold: 1700 });
    await d.clear(200);
    await d.reset(0.5);
    const navItem = (re) => page.locator(".ny-sidebar a, .ny-sidebar button").filter({ hasText: re }).first();
    await d.click(navItem(/^(Tâches|Tasks|Tareas|Aufgaben)$/), { seconds: 0.5, mark: "tasksNav" });
    const folder = page.locator(".todo-folder-name").filter({ hasText: /Atlas/ }).first();
    await folder.waitFor({ timeout: 15000 });
    await d.click(folder, { seconds: 0.5, mark: "folder" });
    const board = page.locator(".todo-board");
    await board.waitFor({ timeout: 15000 });
    await d.wait(300);
    const card = () => page.locator(".todo-board-card").filter({ hasText: /(Réserver en un clic|Book in one click|Reservar en un clic|Mit einem Klick buchen)/ }).first();
    await d.focus(board, { scale: 1.2, seconds: 0.6, pad: 10 });
    await d.note(board, t.notes[1], { side: "top", hold: 3600 });
    await d.clear(200);
    await page.evaluate(() => clearInterval(window.__tick));
    await d.click(card().locator(".todo-comments-trigger"), { seconds: 0.5, mark: "comments" });
    await d.wait(400);
    await d.focus(card(), { scale: 1.5, seconds: 0.6, pad: 40 });
    await d.note(card().locator(".todo-comments-list"), t.notes[2], { side: "left", hold: 1800 });
    await d.clear(200);
    await d.reset(0.5);
    await d.click(navItem(/^(Notes|Notas|Notizen)$/), { seconds: 0.5, mark: "notesNav" });
    const note = page.locator(".nyn-item").filter({ hasText: /(Plan de lancement Atlas|Atlas launch plan|Plan de lanzamiento de Atlas|Atlas-Launchplan)/ }).first();
    await note.waitFor({ timeout: 15000 });
    await d.click(note, { seconds: 0.5, mark: "note" });
    await d.wait(600);
    const editor = page.locator(".nyn-editor").first();
    await d.focus(editor, { scale: 1.2, seconds: 0.6, pad: 30 });
    await d.note(editor, t.notes[3], { side: "top", hold: 2400 });
  } },
  // 3. The conversation: a one-line request, a quota switch, the tested result, then the terminal and the skills.
  chat: { url: "/demo/?session=demo-atlas-checkout", scene: "deliver", async run(d, page, t) {
    await d.intro();
    const composer = page.locator(".agent-conversation textarea").first();
    await d.focus(composer, { scale: 1.4, seconds: 0.6, pad: 240 });
    await d.click(composer, { seconds: 0.4 });
    await composer.pressSequentially(t.ask, { delay: 26 * SLOW });
    await d.note(composer, t.notes[0], { side: "above", hold: 900 });
    await composer.press("Enter");
    await d.clear(200);
    await d.reset(0.5);
    const incident = page.locator(".agent-chat-incident").last();
    await incident.waitFor({ timeout: 9000 * SLOW });
    await d.wait(200);
    await d.note(incident, t.notes[1], { side: "above", hold: 1400 });
    await d.clear(200);
    await page.locator(".agent-conversation").getByText(/57/).last().waitFor({ timeout: 9000 * SLOW });
    await d.wait(300);
    // Frame the whole delivered reply (files + tests); the callout goes below it, over the idle composer.
    await d.note(page.locator(".agent-conversation .agent-chat-markdown").filter({ hasText: /57/ }).last(), t.notes[2], { side: "below", hold: 1600 });
    await d.clear(200);
    await d.click(page.locator(".agent-chat-toggle").first(), { seconds: 0.5 });
    await d.wait(500);
    const term = page.locator(".terminal-page .xterm").first();
    await d.note(term, t.notes[3], { side: "top", hold: 1700 });
    await d.clear(200);
    await d.click(page.locator(".ny-tmenu-trigger").first(), { seconds: 0.5 });
    await d.wait(300);
    await d.click(page.getByRole("menuitem", { name: /(Gérer les skills|Manage skills|Gestionar skills|Skills verwalten)/ }).or(page.getByRole("button", { name: /(Gérer les skills|Manage skills|Gestionar skills|Skills verwalten)/ })).first(), { seconds: 0.5 });
    await d.wait(600);
    await d.click(page.locator(".skills-scope").first(), { seconds: 0.5 });
    await d.wait(400);
    const list = page.locator(".skills-main, .skills-list").first();
    await d.note(list, t.notes[4], { side: "top", hold: 2200 });
  } },
  phone: { url: "/__phone/", async run(d, page, t, lang) {
    const tabLabels = {
      fr: { tab1: "Accueil & statut live", tab2: "Agents & projets", tab3: "Notes & tâches" },
      en: { tab1: "Live dashboard", tab2: "Agents & projects", tab3: "Notes & tasks" },
      es: { tab1: "Panel en directo", tab2: "Agentes y proyectos", tab3: "Notas y tareas" },
      de: { tab1: "Live-Dashboard", tab2: "Agenten & Projekte", tab3: "Notizen & Aufgaben" },
    }[lang] || {};
    await page.evaluate((ui) => window.fill(ui), { ...t.ui, ...tabLabels });
    await d.intro();
    await page.evaluate(() => { document.querySelector("#mo .cur").style.opacity = 0; });
    const step = (cls) => page.evaluate((c) => document.body.classList.add(c), cls);
    const clearStep = (...cls) => page.evaluate((list) => list.forEach((c) => document.body.classList.remove(c)), cls);
    // Quick Lockscreen + Notification + Dynamic Island beat
    await step("s-lock"); await d.wait(1100);
    await step("s-notif"); await d.wait(1200);
    await step("s-island"); await d.wait(1200);
    await clearStep("s-island", "s-notif", "s-lock");
    // Open the real Noyau Mobile App inside the phone frame and walk through its 3 core bottom-bar tabs
    const frame = page.frameLocator("#app-frame");
    await page.evaluate(() => {
      const doc = document.getElementById("app-frame")?.contentDocument;
      if (doc && !doc.getElementById("ny-hide-chrome")) {
        const st = doc.createElement("style");
        st.id = "ny-hide-chrome";
        st.textContent = ".demo-banner, .native-demo-bar { display: none !important; } * { scrollbar-width: none !important; }";
        (doc.head || doc.documentElement).appendChild(st);
      }
    }).catch(() => {});
    await step("s-app");
    await step("s-tab1");
    await d.wait(2200);
    const dock = frame.locator(".ny-dock.ny-pill-bar > button");
    if ((await dock.count().catch(() => 0)) >= 2) {
      await clearStep("s-tab1");
      await dock.nth(1).click().catch(() => {});
      await step("s-tab2");
      await d.wait(2200);
    }
    if ((await dock.count().catch(() => 0)) >= 3) {
      await clearStep("s-tab2");
      await dock.nth(2).click().catch(() => {});
      await step("s-tab3");
      await d.wait(2200);
    }
  } },
  // 5. Everything else, as a wall of features, then the end card.
  more: { url: "/__more/", async run(d, page, t) {
    await page.evaluate((more) => window.fill(more), t);
    await d.intro();
    await page.evaluate(() => { document.querySelector("#mo .cur").style.opacity = 0; });
    const step = (cls) => page.evaluate((c) => document.body.classList.add(c), cls);
    await step("s-title"); await d.wait(300);
    await step("s-grid"); await d.wait(3800);
    await step("s-end"); await d.wait(2600);
  } },
};

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-showcase-"));
// Keep durations of clips not rendered in this run.
const durationsFile = path.join(root, "apps/site/showcase.json");
const durations = fs.existsSync(durationsFile) ? JSON.parse(fs.readFileSync(durationsFile, "utf8")) : {};
const renderedKeys = new Set();
const timelineFile = path.join(root, "apps/site/showcase-timeline.json");
const timeline = fs.existsSync(timelineFile) ? JSON.parse(fs.readFileSync(timelineFile, "utf8")) : {};
const browser = await chromium.launch();
try {
  for (const lang of langs.length ? langs : LANGS) {
    for (const key of clips.length ? clips : CLIPS) {
      const t = SHOWCASE[lang][key];
      const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: SCALE, serviceWorkers: "block", reducedMotion: "no-preference" });
      await context.addInitScript(({ lang: value, team, scene }) => { localStorage.setItem("noyau:lang", value); localStorage.setItem("noyau:demo", "1"); sessionStorage.setItem("noyau:demo-tour-seen", "1"); if (team) localStorage.setItem("noyau:demo-team", JSON.stringify({ topic: team })); if (scene) localStorage.setItem("noyau:demo-scene", scene); }, { lang, team: SCENES[key].team ? t.topic || SHOWCASE[lang].home.topic : null, scene: SCENES[key].scene || null });
      await context.addInitScript(slowClock, SLOW);
      const page = await context.newPage();
      await page.goto(`http://127.0.0.1:${PORT}${SCENES[key].url}`);
      await page.locator(key === "phone" ? ".phone" : key === "more" ? ".wall" : "#root").waitFor();
      await wait(2600);
      if (SCENES[key].prepare) { await SCENES[key].prepare(page); await wait(900); }
      const d = director(page, t, CLIPS.indexOf(key), { W, H, SLOW });
      await d.mount();
      await wait(400);
      const { frames, start, clipEnd } = await recordClip({ context, page, W, H, SCALE, SLOW, run: async (begin) => { d.start = begin; await SCENES[key].run(d, page, t, lang); } });
      await context.close();
      const out = path.join(media, `sc-${key}-${lang}.mp4`);
      encodeClip({ frames, clipEnd, dir: path.join(tmpRoot, `${key}-${lang}`), out, ffmpeg });
      // Poster = first frame (veil, no text yet): a drawn title on the poster would show twice once the clip starts.
      const poster = frames[0];
      await sharp(Buffer.from(poster.data, "base64")).webp({ quality: 80 }).toFile(path.join(media, `sc-${key}-${lang}.webp`));
      if (Object.keys(d.marks).length) { timeline[key] ||= {}; timeline[key][lang] = d.marks; }
      if (!renderedKeys.has(key)) { renderedKeys.add(key); durations[key] = 0; }
      durations[key] = Math.max(durations[key], Math.round((clipEnd - start) * 10) / 10);
      const introFps = frames.filter((f) => f.at - start < 2).length / 2;
      const size = await sharp(Buffer.from(frames.at(-1).data, "base64")).metadata();
      console.log(`sc-${key}-${lang}: ${(clipEnd - start).toFixed(1)} s, ${frames.length} frames ${size.width}x${size.height} (title ${introFps.toFixed(0)} fps), ${(fs.statSync(out).size / 1e6).toFixed(2)} MB`);
    }
  }
  fs.writeFileSync(durationsFile, `${JSON.stringify(durations, null, 2)}\n`);
  fs.writeFileSync(timelineFile, `${JSON.stringify(timeline, null, 2)}\n`);
} finally {
  await browser.close();
  server.close();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
