#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Homepage showcase clips: the real demo app filmed live (short title, then camera, cursor and real clicks/typing).
// Usage: npm run build:site && FFMPEG=/path/ffmpeg node scripts/render-showcase.mjs [fr en es de] [home note chat phone more]
// Output: apps/site/media/sc-<clip>-<lang>.mp4 + .webp poster, durations in site/showcase.json, step times in site/showcase-timeline.json.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { chromium } from "@playwright/test";
import sharp from "sharp";
import { SHOWCASE } from "./showcase/texts.mjs";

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

// Overlay drawn above the app: title card, cursor, highlight rings and callouts. The camera moves <body>.
const OVERLAY_CSS = `
.demo-banner,.native-demo-bar,.ny-jump-latest,.agent-chat-resync-pill,.task-ticket-suggest{display:none!important}
html{background:#070908;overflow:hidden}
body{transform-origin:0 0;transition:transform var(--cam,1s) cubic-bezier(.65,0,.35,1);will-change:transform}
#mo{position:fixed;inset:0;z-index:2147483647;pointer-events:none;font-family:Inter,ui-sans-serif,system-ui,sans-serif;color:#eef3ef}
#mo .veil{position:absolute;inset:0;background:radial-gradient(120% 90% at 50% 40%,rgba(7,9,8,.9),rgba(7,9,8,.97));transition:opacity .9s ease}
#mo .card{position:absolute;left:0;right:0;top:50%;transform:translateY(-50%);text-align:center;padding:0 120px;transition:transform .9s cubic-bezier(.65,0,.35,1),opacity .6s ease}
#mo .kick{display:inline-flex;align-items:center;gap:10px;font:600 15px/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.14em;text-transform:uppercase;color:#b8ff5e;opacity:0;transform:translateY(10px);transition:all .6s cubic-bezier(.2,.8,.2,1)}
#mo .kick i{width:28px;height:2px;background:#b8ff5e;display:inline-block}
#mo h1{margin:22px auto 0;max-width:1080px;font-size:66px;line-height:1.06;letter-spacing:-.035em;font-weight:750}
#mo h1 span{display:inline-block;opacity:0;transform:translateY(26px);transition:opacity .7s cubic-bezier(.2,.8,.2,1),transform .7s cubic-bezier(.2,.8,.2,1);will-change:transform,opacity}
#mo .ex{margin:26px auto 0;max-width:820px;font-size:25px;line-height:1.45;color:#aab4ad;opacity:0;transform:translateY(12px);transition:all .7s cubic-bezier(.2,.8,.2,1)}
#mo.t1 .kick,#mo.t1 h1 span,#mo.t2 .ex{opacity:1;transform:none}
#mo.out .veil{opacity:0}
#mo.out .card{opacity:0;transform:translateY(-62%) scale(.96)}
#mo .lt{position:absolute;left:28px;bottom:26px;display:flex;align-items:center;gap:12px;padding:12px 18px 12px 14px;border-radius:14px;background:rgba(10,13,12,.86);border:1px solid rgba(184,255,94,.28);box-shadow:0 18px 50px rgba(0,0,0,.5);backdrop-filter:blur(10px);opacity:0;transform:translateX(-24px);transition:all .7s cubic-bezier(.2,.8,.2,1)}
#mo .lt b{font:700 13px/1 ui-monospace,monospace;color:#0a0d0c;background:#b8ff5e;border-radius:7px;padding:6px 7px}
#mo .lt span{font-size:19px;font-weight:650;letter-spacing:-.01em}
#mo.out .lt{opacity:1;transform:none}
#mo .cur{position:absolute;left:0;top:0;width:34px;height:34px;opacity:0;transition:transform var(--cd,.8s) cubic-bezier(.45,0,.2,1),opacity .3s;filter:drop-shadow(0 6px 10px rgba(0,0,0,.5))}
#mo .clk{position:absolute;width:56px;height:56px;margin:-28px 0 0 -28px;border-radius:50%;border:3px solid #b8ff5e;animation:clk .6s ease-out forwards}
@keyframes clk{from{transform:scale(.2);opacity:1}to{transform:scale(1.3);opacity:0}}
#mo .ring{position:absolute;border-radius:14px;border:2.5px solid #b8ff5e;box-shadow:0 0 0 6px rgba(184,255,94,.14),0 0 40px rgba(184,255,94,.35);opacity:0;transform:scale(1.06);transition:all .5s cubic-bezier(.2,.8,.2,1)}
#mo .ring.on{opacity:1;transform:none}
#mo .note{position:absolute;max-width:520px;padding:13px 18px;border-radius:12px;background:#b8ff5e;color:#0a0d0c;font-size:21px;font-weight:700;line-height:1.25;letter-spacing:-.01em;box-shadow:0 18px 40px rgba(0,0,0,.45);opacity:0;transform:translateY(12px) scale(.96);transition:all .5s cubic-bezier(.2,.8,.2,1)}
#mo .note.on{opacity:1;transform:none}
`;
const CURSOR = `<svg viewBox="0 0 24 24" width="34" height="34"><path d="M4 2l15 11-6.5 1.2L16 21l-3 1.4-3.4-6.8L4 20z" fill="#fff" stroke="#0a0d0c" stroke-width="1.4" stroke-linejoin="round"/></svg>`;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms * SLOW));

function director(page, t, index) {
  // Clip times (s) of key steps: the phone companion clip replays the same steps at the same moments.
  const marks = {};
  let cam = { s: 1, x: 0, y: 0 }, cursor = { x: W * 0.62, y: H * 0.7 };
  const ev = (fn, arg) => page.evaluate(fn, arg);
  // Rect in screen space -> rect in page space, so camera math ignores the current transform.
  const pageRect = (r) => ({ x: (r.x - cam.x) / cam.s, y: (r.y - cam.y) / cam.s, width: r.width / cam.s, height: r.height / cam.s });
  const box = async (locator) => { const r = await locator.first().boundingBox(); if (!r) throw new Error(`no box for ${locator}`); return r; };
  const api = {
    marks,
    start: 0,
    mark(name) { marks[name] = Math.round(((Date.now() / 1000 - api.start) / SLOW) * 100) / 100; },
    async mount() {
      await page.addStyleTag({ content: OVERLAY_CSS });
      await ev(({ t, index, cursor }) => {
        const mo = document.createElement("div"); mo.id = "mo";
        const words = t.title.split(" ").map((w, i) => `<span style="transition-delay:${0.12 + i * 0.07}s">${w}</span>`).join(" ");
        mo.innerHTML = `<div class="veil"></div><div class="card"><p class="kick"><i></i>${String(index + 1).padStart(2, "0")} · ${t.kick}<i></i></p><h1>${words}</h1></div><div class="cur">${cursor}</div>`;
        document.documentElement.append(mo);
      }, { t, index, cursor: CURSOR });
      await api.camera({ s: 0.9, x: W * 0.05, y: H * 0.05 }, 0);
      await ev(([x, y]) => { const c = document.querySelector("#mo .cur"); c.style.setProperty("--cd", "0s"); c.style.transform = `translate(${x}px,${y}px)`; }, [cursor.x, cursor.y]);
    },
    async intro() {
      await wait(150); await ev(() => document.getElementById("mo").classList.add("t1"));
      await wait(1500); await ev(() => document.getElementById("mo").classList.add("out"));
      await api.camera({ s: 1, x: 0, y: 0 }, 0.8);
      await ev(() => { document.querySelector("#mo .cur").style.opacity = 1; });
    },
    async camera(next, seconds = 1.1) {
      cam = { ...next };
      await ev(({ s, x, y, d }) => { document.body.style.setProperty("--cam", `${d}s`); document.body.style.transform = `translate(${x}px,${y}px) scale(${s})`; }, { ...cam, d: seconds });
      await wait(seconds * 1000 + 80);
    },
    // Frame a page region (with margin) at most at maxScale, kept inside the viewport.
    async focus(locator, { scale = 1.5, seconds = 1.1, pad = 80 } = {}) {
      const r = pageRect(await box(locator));
      const s = Math.max(1, Math.min(scale, W / (r.width + pad * 2), H / (r.height + pad * 2)));
      const x = Math.min(0, Math.max(W - W * s, W / 2 - (r.x + r.width / 2) * s));
      const y = Math.min(0, Math.max(H - H * s, H / 2 - (r.y + r.height / 2) * s));
      await api.camera({ s, x, y }, seconds);
    },
    reset(seconds = 1) { return api.camera({ s: 1, x: 0, y: 0 }, seconds); },
    async move(locator, { seconds = 0.8, dx = 0.5, dy = 0.5 } = {}) {
      const r = await box(locator);
      cursor = { x: r.x + r.width * dx - 4, y: r.y + r.height * dy - 3 };
      await ev(({ x, y, d }) => { const c = document.querySelector("#mo .cur"); c.style.setProperty("--cd", `${d}s`); c.style.transform = `translate(${x}px,${y}px)`; }, { ...cursor, d: seconds });
      await wait(seconds * 1000 + 60);
    },
    async click(locator, options = {}) {
      await api.move(locator, options);
      if (options.mark) api.mark(options.mark);
      await ev(({ x, y }) => { const k = document.createElement("i"); k.className = "clk"; k.style.left = `${x + 4}px`; k.style.top = `${y + 3}px`; document.getElementById("mo").append(k); setTimeout(() => k.remove(), 700); }, cursor);
      await locator.first().click({ force: true });
    },
    // Ring around an element plus a callout; returns a remover.
    async note(locator, text, { side = "below", hold = 2200, pad = 8 } = {}) {
      const r = await box(locator);
      await ev(({ r, text, side, pad, W, H }) => {
        const mo = document.getElementById("mo");
        const ring = document.createElement("div"); ring.className = "ring";
        Object.assign(ring.style, { left: `${r.x - pad}px`, top: `${r.y - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
        const n = document.createElement("div"); n.className = "note"; n.textContent = text;
        mo.append(n); if (side !== "top") mo.append(ring);
        const nb = n.getBoundingClientRect();
        let x = Math.min(Math.max(16, r.x), W - nb.width - 16), y = side === "above" ? r.y - pad - nb.height - 14 : side === "left" ? r.y : r.y + r.height + pad + 14;
        // "top": a caption centred at the top of the frame, for regions that fill the screen.
        if (side === "top") { x = (W - nb.width) / 2; y = 28; }
        if (side === "left") x = Math.max(16, r.x - pad - nb.width - 16);
        if (side === "right") { x = Math.min(W - nb.width - 16, r.x + r.width + pad + 16); y = r.y; }
        if (side !== "top" && y + nb.height > H - 90) y = Math.max(16, r.y - pad - nb.height - 14);
        Object.assign(n.style, { left: `${x}px`, top: `${Math.max(16, y)}px` });
        requestAnimationFrame(() => { ring.classList.add("on"); n.classList.add("on"); });
      }, { r, text, side, pad, W, H });
      await wait(hold);
    },
    async clear(ms = 450) {
      await ev(() => document.querySelectorAll("#mo .ring,#mo .note").forEach((el) => { el.classList.remove("on"); setTimeout(() => el.remove(), 500); }));
      await wait(ms);
    },
    async type(locator, text) { await locator.first().pressSequentially(text, { delay: 55 * SLOW }); },
    wait,
  };
  return api;
}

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
      // Slow clock: Date, performance, timers and rAF all run at 1/SLOW speed from page start.
      await context.addInitScript((k) => {
        const realNow = performance.now.bind(performance), realDate = Date.now, t0 = realNow(), d0 = realDate();
        const vnow = () => t0 + (realNow() - t0) / k;
        performance.now = vnow;
        const RealDate = Date;
        class SlowDate extends RealDate { constructor(...a) { if (a.length) super(...a); else super(d0 + (realNow() - t0) / k); } static now() { return d0 + (realNow() - t0) / k; } }
        globalThis.Date = SlowDate;
        const st = setTimeout, si = setInterval, raf = requestAnimationFrame;
        globalThis.setTimeout = (fn, ms = 0, ...a) => st(fn, ms * k, ...a);
        globalThis.setInterval = (fn, ms = 0, ...a) => si(fn, ms * k, ...a);
        globalThis.requestAnimationFrame = (fn) => raf(() => fn(vnow()));
      }, SLOW);
      const page = await context.newPage();
      await page.goto(`http://127.0.0.1:${PORT}${SCENES[key].url}`);
      await page.locator(key === "phone" ? ".phone" : key === "more" ? ".wall" : "#root").waitFor();
      await wait(2600);
      if (SCENES[key].prepare) { await SCENES[key].prepare(page); await wait(900); }
      const d = director(page, t, CLIPS.indexOf(key));
      await d.mount();
      await wait(400);
      // Live capture: frames carry their own timestamps, encoded at 30 fps afterwards.
      const cdp = await context.newCDPSession(page);
      await cdp.send("Animation.enable");
      await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 / SLOW });
      const frames = [];
      // Screenshot loop, not screencast: headless screencast frames stay at CSS size, screenshots keep the device scale.
      let capturing = true;
      const loop = (async () => {
        while (capturing) {
          const before = Date.now();
          const shot = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 92, optimizeForSpeed: true, clip: { x: 0, y: 0, width: W, height: H, scale: SCALE } }).catch(() => null);
          if (shot) frames.push({ data: shot.data, at: (before + Date.now()) / 2000 });
        }
      })();
      const start = Date.now() / 1000;
      d.start = start;
      await SCENES[key].run(d, page, t, lang);
      const end = Date.now() / 1000;
      // Stop the loop before retiming: a shot still in flight would keep real time and freeze the clip for minutes.
      capturing = false; await loop;
      while (frames.length > 1 && frames.at(-1).at > end) frames.pop();
      for (const frame of frames) frame.at = start + (frame.at - start) / SLOW;
      const clipEnd = start + (end - start) / SLOW;
      await context.close();
      const dir = path.join(tmpRoot, `${key}-${lang}`); fs.mkdirSync(dir);
      const list = [];
      frames.forEach((frame, i) => {
        const name = path.join(dir, `${String(i).padStart(5, "0")}.jpg`);
        fs.writeFileSync(name, Buffer.from(frame.data, "base64"));
        const next = frames[i + 1]?.at ?? clipEnd;
        list.push(`file '${name}'`, `duration ${Math.max(0.001, next - frame.at).toFixed(4)}`);
      });
      list.push(`file '${path.join(dir, `${String(frames.length - 1).padStart(5, "0")}.jpg`)}'`);
      fs.writeFileSync(path.join(dir, "list.txt"), list.join("\n"));
      const out = path.join(media, `sc-${key}-${lang}.mp4`);
      const run = spawnSync(ffmpeg, ["-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", path.join(dir, "list.txt"), "-vf", "fps=30,format=yuv420p", "-c:v", "libx264", "-preset", "slow", "-tune", "animation", "-crf", "20", "-movflags", "+faststart", "-an", out], { stdio: "inherit" });
      if (run.status) throw new Error(`ffmpeg failed for ${key}-${lang}`);
      // Poster = first frame (veil, no text yet): a drawn title on the poster would show twice once the clip starts.
      const poster = frames[0];
      await sharp(Buffer.from(poster.data, "base64")).webp({ quality: 80 }).toFile(path.join(media, `sc-${key}-${lang}.webp`));
      fs.rmSync(dir, { recursive: true, force: true });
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
