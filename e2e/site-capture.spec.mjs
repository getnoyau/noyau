// SPDX-License-Identifier: AGPL-3.0-only
import { waitForAnimations, waitForStableBox } from "./helpers/settle.mjs";
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { seedStorage } from "./helpers/storage.mjs";
import { shiftClock } from "./helpers/clock.mjs";
import { director, encodeClip, recordClip, slowClock } from "../scripts/showcase/film.mjs";

// Allow thread content to settle before framing.
const THREAD_SETTLE_MS = 1500;
// Allow demo story content to finish loading before capture.
const STORY_SETTLE_MS = 2500;
// Allow each demo view to load its capture content.
const VIEW_LOAD_SETTLE_MS = 1800;

// Real app screenshots (demo data) for getnoyau.com, in one command:
//   SITE_CAPTURE=apps/site/media npx playwright test site-capture
// Loops (clip-*.mp4, demo-*.mp4) need ffmpeg with libx264: add FFMPEG=/path/to/ffmpeg. SITE_ONLY=<regex> keeps matching tests.
const dir = process.env.SITE_CAPTURE;
const ffmpeg = process.env.FFMPEG;
test.skip(!dir, "captures only on demand");
test.use({ serviceWorkers: "block", deviceScaleFactor: 2 });
test.describe.configure({ mode: "serial" });
const LANGS = ["en", "fr"];
// Demo chrome and floating pills hidden: they cover the framed content and are not part of the product.
const CLEAN = ".demo-banner,.native-demo-bar,.ny-jump-latest,.agent-chat-resync-pill,.task-ticket-suggest{display:none!important}";

const save = async (page, name, width, clip) => {
  const png = await page.screenshot(clip ? { clip } : {});
  fs.mkdirSync(dir, { recursive: true });
  await sharp(png).resize({ width, withoutEnlargement: true }).webp({ quality: 80 }).toFile(`${dir}/${name}.webp`);
};
const center = async (page, locator) => {
  await expect(locator).toBeVisible();
  await page.waitForTimeout(THREAD_SETTLE_MS);
  await page.addStyleTag({ content: CLEAN });
  // The thread can scroll back down on its own after framing: reframe until the message stays in the middle.
  await expect(async () => {
    await locator.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await waitForStableBox(locator);
    const box = await locator.boundingBox();
    const height = page.viewportSize().height;
    expect(box && box.y > height * 0.15 && box.y + box.height < height * 0.85).toBe(true);
  }).toPass({ timeout: 10000 });
};
// 16:10 rectangle around the union of the given boxes (plus pad), grown to the ratio and kept inside the window.
const frame = async (page, locators, pad = 24) => {
  const boxes = (await Promise.all(locators.map((locator) => locator.first().boundingBox()))).filter(Boolean);
  expect(boxes.length, "framed elements are visible").toBeGreaterThan(0);
  const { width: vw, height: vh } = page.viewportSize();
  let x0 = Math.min(...boxes.map((b) => b.x)) - pad, y0 = Math.min(...boxes.map((b) => b.y)) - pad;
  let x1 = Math.max(...boxes.map((b) => b.x + b.width)) + pad, y1 = Math.max(...boxes.map((b) => b.y + b.height)) + pad;
  let width = Math.min(vw, x1 - x0), height = Math.min(vh, y1 - y0);
  if (width / height > 1.6) height = width / 1.6; else width = height * 1.6;
  if (width > vw) { width = vw; height = vw / 1.6; }
  if (height > vh) { height = vh; width = vh * 1.6; }
  const x = Math.max(0, Math.min(vw - width, (x0 + x1) / 2 - width / 2));
  const y = Math.max(0, Math.min(vh - height, y0));
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
};
const only = (name) => !process.env.SITE_ONLY || new RegExp(process.env.SITE_ONLY).test(name);
const capture = (name, body) => (only(name) ? test(name, body) : test.skip(name, () => {}));
const ready = async (page, url) => {
  await page.goto(url);
  await expect(page.locator("#root")).not.toBeEmpty();
  await page.addStyleTag({ content: CLEAN });
  await page.locator(".ny-loading:not(.is-done)").first().waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(VIEW_LOAD_SETTLE_MS);
};
const t = (lang, en, fr) => (lang === "en" ? en : fr);
// Sidebar folded, so a crop never cuts it in half.
const fold = async (page) => {
  const button = page.locator(".ny-sidebar-fold");
  if (await button.isVisible()) { await button.click(); await waitForAnimations(page); }
};
// The task view reopens the last folder: pick Atlas only when the folder list shows.
const openAtlas = async (page) => {
  const folder = page.locator(".todo-folder-card").filter({ hasText: "Atlas" }).first();
  await folder.or(page.locator(".todo-board-card").first()).first().waitFor();
  if (await folder.isVisible()) await folder.click();
  await page.locator(".task-review-pill").first().waitFor();
};

// "Built for the job" scenes: each opens the app where the feature is, then names what to frame.
// The same scene is used for the 16:10 still (shot-<key>) and, with FFMPEG, the loop (clip-<key>) and its poster.
const SCENES = {
  // Board of a code project: branches, diff stats, CI, PR and review pills on the cards.
  board: {
    url: "/?view=todos",
    async open(page) {
      await openAtlas(page);
      await fold(page);
    },
    area: (page) => [page.locator(".todo-board-card").first(), page.locator(".todo-board-card").last(), page.locator(".todo-board-column").last()],
    async film(d, page) {
      const card = page.locator(".todo-board-card").filter({ has: page.locator(".task-key-pill", { hasText: /^ATL-15$/ }) }).first();
      const target = page.locator(".todo-board-column").nth(2);
      await d.move(card, { seconds: 0.9, dy: 0.25 }); await d.wait(300);
      // The card goes to "To review" by the same drag the founder would do, from its grip.
      const from = await card.boundingBox(), to = await target.boundingBox();
      const start = { x: from.x + 22, y: from.y + from.height / 2 }, end = { x: to.x + to.width / 2, y: to.y + to.height * 0.75 };
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      // Screenshots never show the browser's native drag image: a lifted copy of the card follows the cursor instead.
      await card.evaluate((el) => {
        const r = el.getBoundingClientRect(), ghost = el.cloneNode(true);
        ghost.id = "drag-ghost";
        Object.assign(ghost.style, { position: "fixed", left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, margin: "0", zIndex: "2147483646", pointerEvents: "none", transform: "rotate(2deg) scale(1.03)", boxShadow: "0 24px 50px rgba(0,0,0,.55)", transition: "none" });
        el.parentElement.append(ghost);
        el.style.opacity = ".35";
      });
      for (let step = 1; step <= 20; step += 1) {
        const x = start.x + (end.x - start.x) * (step / 20), y = start.y + (end.y - start.y) * (step / 20);
        await page.mouse.move(x, y);
        await page.evaluate(([dx, dy]) => { document.getElementById("drag-ghost").style.transform = `translate(${dx}px,${dy}px) rotate(2deg) scale(1.03)`; }, [x - start.x, y - start.y]);
        await d.cursorTo(x, y, 0.03);
      }
      await page.evaluate(() => document.getElementById("drag-ghost")?.remove());
      await page.mouse.up();
      await card.evaluate((el) => { el.style.opacity = ""; }).catch(() => {});
      await expect(target.locator(".task-key-pill", { hasText: /^ATL-15$/ })).toBeVisible();
      await d.wait(1400);
      await d.move(page.locator(".task-review-pill").first(), { seconds: 0.8 }); await d.wait(1600);
    },
  },
  // Plans: the overnight run, its parts and engines.
  plans: {
    url: "/?view=plans",
    // Mid-night, whatever the hour of the capture: the overnight strip shows parts running and now.
    clock: { hours: 2, minutes: 40 },
    async open(page, lang) {
      await page.getByRole("button", { name: t(lang, /Orbit annual plans/, /Plans annuels Orbit/) }).first().click();
      await waitForAnimations(page);
    },
    area: (page) => [page.locator(".npl-list"), page.locator(".npl-live")],
    async film(d, page, lang) {
      const field = page.getByRole("textbox", { name: t(lang, "Describe the job", "Décris le travail") });
      await d.click(field, { seconds: 0.8 });
      await field.fill(t(lang, "Add a CSV export of invoices. Write tests for the export.", "Ajoute un export CSV des factures. Écris les tests de l’export."));
      await d.wait(500);
      await d.click(page.getByRole("button", { name: t(lang, "Propose a plan", "Proposer un plan") }), { seconds: 0.7 });
      await d.wait(1400);
      // Tonight, in the overnight window, then back to the plan running since last night.
      await d.click(page.locator(".npl-modes label").nth(1), { seconds: 0.9 });
      await d.wait(900);
      await d.click(page.getByRole("button", { name: t(lang, "Schedule", "Programmer"), exact: true }), { seconds: 0.9 });
      await d.wait(1200);
      await d.click(page.getByRole("button", { name: t(lang, /Orbit annual plans/, /Plans annuels Orbit/) }).first(), { seconds: 0.9 });
      await d.wait(1800);
    },
  },
  // Code review of a task: findings with severity and place, in the task drawer.
  review: {
    url: "/?view=todos",
    async open(page) {
      await openAtlas(page);
      await fold(page);
      const card = page.locator(".todo-board-card").filter({ has: page.locator(".task-key-pill", { hasText: /^ATL-14$/ }) }).first();
      await card.locator(".task-review-pill").click();
      await page.getByTestId("task-review-drawer").waitFor();
      await waitForAnimations(page);
    },
    // The drawer over the board it belongs to: the whole window.
    area: (page) => [page.locator("main.content")],
    pad: 0,
  },
  // Mission browser: the agent tests the checkout page in its own browser, next to the conversation.
  browser: {
    url: "/?session=demo-atlas-checkout",
    local: { "noyau:workbench-width": "640", "noyau:workbench-pane": "browser" },
    async open(page, lang) {
      await fold(page);
      const tab = page.locator(".agent-workbench").getByRole("tab", { name: /browser|navigateur/i }).first();
      if (await tab.count()) await tab.click();
      const screen = page.getByTestId("mission-browser-screen");
      await screen.locator("img, canvas").first().waitFor();
      // The founder points at the wallet buttons and leaves a note for the agent.
      await page.getByRole("radio", { name: t(lang, "Point at an element", "Désigner un élément") }).click();
      const box = await screen.boundingBox();
      await screen.click({ position: { x: box.width * (944 / 1280), y: box.height * (232 / 800) } });
      await page.getByTestId("mission-browser-annotation").getByRole("textbox").fill(t(lang, "Apple Pay sits too close to Google Pay on iPhone SE", "Apple Pay trop collé à Google Pay sur iPhone SE"));
      await waitForAnimations(page);
    },
    area: (page) => [page.locator("main.content")],
    pad: 0,
  },
  // Multichat: two agents, a note and the calendar side by side.
  multichat: {
    url: "/?view=multichat",
    async open(page) { await page.locator(".multichat-grid .multichat-cell").first().waitFor(); await fold(page); },
    area: (page) => [page.locator(".multichat")],
    pad: 0,
    async film(d, page, lang) {
      const composer = page.locator(".multichat-cell").first().getByLabel(t(lang, "Message to the agent", "Message à l’agent"));
      await d.click(composer, { seconds: 0.9 });
      await composer.fill(t(lang, "Ready for the iPhone test?", "Prêt pour le test iPhone ?"));
      await d.wait(500);
      await composer.press("Enter");
      await d.wait(2600);
      const task = page.locator(".multichat-cell.is-notes input[type=checkbox]").nth(1);
      if (await task.count()) { await d.click(task, { seconds: 0.9 }); }
      await d.wait(1800);
    },
  },
  // Team accounts: who may use which engines, with their limits.
  team: {
    url: "/?view=admin&section=comptes",
    async open(page) {
      // Noa's card open: which engines and projects a member may use.
      await fold(page);
      await page.locator("main").getByText("Noa", { exact: true }).first().click();
      await waitForAnimations(page);
      await page.locator("main").getByText("Noa", { exact: true }).first().evaluate((element) => { element.style.scrollMarginTop = "150px"; element.scrollIntoView({ block: "start" }); });
      await page.waitForTimeout(400);
    },
    area: (page) => [page.locator("main.content")],
    pad: 0,
  },
};

for (const lang of LANGS) {
  capture(`built-for-the-job stills, ${lang}`, async ({ page }) => {
    test.setTimeout(240000);
    for (const [key, scene] of Object.entries(SCENES)) {
      // A scene with its own clock gets its own page: init scripts would carry the clock into the next scenes.
      const shot = scene.clock ? await page.context().newPage() : page;
      await seedStorage(shot, { lang, demo: true, tourSeen: true, local: scene.local || {} });
      if (scene.clock) await shot.addInitScript(shiftClock, scene.clock);
      await shot.setViewportSize({ width: 1440, height: 900 });
      await ready(shot, scene.url);
      await scene.open(shot, lang);
      await shot.waitForTimeout(600);
      await save(shot, `shot-${key}-${lang}`, 1200, await frame(shot, scene.area(shot), scene.pad ?? 24));
      if (scene.clock) await shot.close();
    }
  });
}

// Cockpit: a conversation full window, agent chips on top, tool chips in the thread, side panel open.
for (const lang of LANGS) {
  capture(`cockpit, ${lang}`, async ({ page }) => {
    await seedStorage(page, { lang, demo: true, tourSeen: true, local: { "noyau:workbench-pane": "overview" } });
    await page.setViewportSize({ width: 1440, height: 900 });
    await ready(page, "/?session=demo-atlas-checkout");
    await page.waitForTimeout(STORY_SETTLE_MS);
    await save(page, `shot-cockpit-${lang}`, 1600);
  });
}

// Homepage layers cut from the app at 2x (crop-<name>): the usage popover and the review drawer.
const crop = async (page, name, box) => save(page, `crop-${name}`, Math.round(box.width * 2), { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) });
for (const lang of LANGS) {
  capture(`homepage layers, ${lang}`, async ({ page }) => {
    test.setTimeout(120000);
    await seedStorage(page, { lang, demo: true, tourSeen: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    // Usage popover of the top bar, down to its second account.
    await ready(page, "/");
    await page.locator(".nyq-trigger").first().click();
    const panel = page.locator(".nyq-panel");
    await expect(panel.locator(".nyq-account").nth(1)).toBeVisible();
    await waitForAnimations(page);
    const top = await panel.boundingBox(), second = await panel.locator(".nyq-account").nth(1).boundingBox();
    await crop(page, `quota-${lang}`, { x: top.x, y: top.y, width: top.width, height: second.y + second.height - top.y });
    // Review drawer: verdict, reviewer and the first finding.
    await ready(page, SCENES.review.url);
    await SCENES.review.open(page);
    const drawer = page.locator(".task-review-drawer");
    const box = await drawer.boundingBox(), finding = await drawer.locator(".task-review-finding").first().boundingBox();
    await crop(page, `review-${lang}`, { x: box.x, y: box.y, width: box.width, height: finding.y + finding.height + 6 - box.y });
  });
}

for (const lang of LANGS) {
  capture(`site screenshots, ${lang}`, async ({ page }) => {
    await seedStorage(page, { lang, demo: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?session=demo-helix-api");
    const incident = page.locator(".agent-chat-incident").filter({ hasText: t(lang, "Claude quota reached", "Quota Claude atteint") }).first();
    // The thread fills then scrolls down on its own: wait for the end of the story before framing.
    await expect(page.locator(".agent-chat-exchange-marker").first()).toBeVisible();
    await page.waitForTimeout(STORY_SETTLE_MS);
    await center(page, incident);
    await save(page, `shot-quota-${lang}`, 1280);
    await center(page, page.locator(".agent-chat-message").filter({ hasText: t(lang, "Picking up where", "Je reprends là où") }).first());
    await save(page, `shot-memory-${lang}`, 1280);
    await page.locator(".agent-chat-exchange-marker").filter({ hasText: t(lang, "Launch posts", "Articles de lancement") }).first().click();
    await waitForAnimations(page);
    await save(page, `shot-agents-${lang}`, 1280);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/?session=demo-helix-api");
    await center(page, page.locator(".agent-chat-message").filter({ hasText: t(lang, "Picking up where", "Je reprends là où") }).first());
    await save(page, `shot-phone-${lang}`, 780);
  });
}

// Feature pages: one app view per topic, framed at 1280 × 800.
const VIEWS = {
  home: "/", engines: "/?view=admin&section=moteurs", switch: "/?view=settings&section=moteurs", map: "/?view=map",
  log: "/?view=admin&section=journal", notify: "/?view=settings&section=notifications", remote: "/?view=admin&section=exterieur",
  tasks: "/?view=todos", notes: "/?view=notes", calendar: "/?view=calendar", plugins: "/?view=admin&section=modules",
  gateway: "/?view=admin&section=passerelle", security: "/?view=admin&section=securite", storage: "/?view=admin&section=stockage",
};
for (const lang of LANGS) {
  capture(`feature page screenshots, ${lang}`, async ({ page }) => {
    test.setTimeout(180000);
    await seedStorage(page, { lang, demo: true, tourSeen: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    for (const [name, url] of Object.entries(VIEWS)) {
      await ready(page, url);
      await save(page, `shot-${name}-${lang}`, 1280);
    }
  });
}

// Home showcase: four screens (overview, conversation, exchanges, open note), on desktop and phone.
const SHOWCASE = { home: "/", chat: "/?session=demo-helix-api", talk: "/?view=map", note: "/?view=notes" };
for (const lang of LANGS) {
  capture(`home showcase, ${lang}`, async ({ page }) => {
    test.setTimeout(180000);
    await seedStorage(page, { lang, demo: true, tourSeen: true });
    for (const [suffix, width, height, out] of [["", 1440, 900, 1600], ["-m", 390, 844, 780]]) {
      await page.setViewportSize({ width, height });
      for (const [name, url] of Object.entries(SHOWCASE)) {
        await page.goto(url);
        await expect(page.locator("#root")).not.toBeEmpty();
        await page.waitForTimeout(STORY_SETTLE_MS);
        if (name === "talk") {
          await page.getByRole("tab", { name: "Helix", exact: true }).or(page.getByRole("button", { name: "Helix", exact: true })).first().click();
          await page.locator("button").filter({ hasText: t(lang, /^Exchanges/, /^Échanges/) }).first().click();
          await page.getByRole("tab", { name: t(lang, "All projects", "Tous les projets") }).or(page.getByRole("button", { name: t(lang, "All projects", "Tous les projets") })).first().click();
          await page.waitForTimeout(STORY_SETTLE_MS);
        }
        if (name === "note") {
          await page.getByRole("button", { name: t(lang, /^Atlas launch plan/, /^Plan de lancement Atlas/) }).first().click();
          await page.waitForTimeout(THREAD_SETTLE_MS);
        }
        await page.addStyleTag({ content: CLEAN });
        await save(page, `hero-${name}${suffix}-${lang}`, out);
      }
    }
  });
}

// Generic share image (Open Graph, 1200 × 630): the site's own hero title and lead, and the home screenshot.
// Page images come from scripts/og-images.mjs.
for (const lang of LANGS) {
  capture(`share image, ${lang}`, async ({ page }) => {
    const { title, lead: line } = (await import(`../apps/site/i18n/${lang}.mjs`)).default.home.hero;
    const logo = fs.readFileSync("docs/brand/logo-dark.svg", "utf8").replace(/<title>.*?<\/title>/, "");
    const shot = fs.readFileSync(`${dir}/hero-home-${lang}.webp`).toString("base64");
    await page.setViewportSize({ width: 1200, height: 630 });
    await page.goto("/e2e/admin-center.html");
    await page.setContent(`<style>@font-face{font-family:Inter;src:url(/fonts/inter-latin-wght-normal.woff2)}body{margin:0;width:1200px;height:630px;overflow:hidden;background:radial-gradient(circle at 85% 10%,rgba(184,255,94,.16),transparent 55%),#0a0d0c;color:#e8ede9;font-family:Inter,sans-serif;position:relative}
.t{position:absolute;left:72px;top:72px;width:560px}.b{display:flex;align-items:center;gap:14px;font-size:30px;font-weight:700}.b svg{width:52px;height:52px}
h1{font-size:56px;line-height:1.06;letter-spacing:-.035em;margin:56px 0 24px}p{font-size:25px;line-height:1.4;color:#a3ada6;margin:0}
img{position:absolute;left:680px;top:90px;width:820px;border-radius:18px;border:2px solid rgba(232,237,233,.2)}</style>
<div class="t"><div class="b">${logo}Noyau</div><h1>${title}</h1><p>${line}</p></div><img src="data:image/webp;base64,${shot}">`);
    await page.evaluate(() => document.fonts.ready);
    await sharp(await page.screenshot()).resize({ width: 1200 }).png({ compressionLevel: 9, palette: true, quality: 90 }).toFile(`${dir}/og-${lang}.png`);
  });
}

// Smooth scroll of the thread, on the page clock so the film retimes it like everything else.
const glide = (locator, seconds = 1) => locator.evaluate((element, ms) => new Promise((resolve) => {
  let scroller = element.parentElement;
  while (scroller && !(scroller.scrollHeight > scroller.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
  // A reader's upward wheel releases the thread from following its latest message.
  scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -1, bubbles: true }));
  const from = scroller.scrollTop, distance = element.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 16, start = performance.now();
  const step = (now) => {
    const p = Math.min(1, Math.max(0, (now - start) / ms));
    scroller.scrollTop = from + distance * (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2);
    if (p < 1) requestAnimationFrame(step); else resolve();
  };
  requestAnimationFrame(step);
}), seconds * 1000);

// Loops (6 to 12 s, muted H.264 + webp poster): the scene filmed live with a cursor, no title card or callouts.
// The app runs SLOW times slower and frames are retimed, so a busy machine still yields smooth 30 fps.
const SLOW = 3;
const LOOPS = {
  cockpit: { url: "/?session=demo-atlas-checkout", width: 1440, height: 900, out: 1280, crf: 23,
    async film(d, page, lang) {
      const composer = page.getByLabel(t(lang, "Message to the agent", "Message à l’agent")).first();
      await d.click(composer, { seconds: 0.9 });
      await d.type(composer, t(lang, "Run the iPhone payment test again", "Relance le test de paiement sur iPhone"));
      await composer.press("Enter");
      await d.wait(5200);
    } },
  // Phone: filmed at 2x with taps instead of a mouse pointer.
  phone: { url: "/?session=demo-helix-api", width: 390, height: 844, scale: 2, out: 780, crf: 24, touch: true,
    async film(d, page, lang) {
      await d.wait(1200);
      const composer = page.getByLabel(t(lang, "Message to the agent", "Message à l’agent")).first();
      await d.click(composer, { seconds: 0.8 });
      await d.type(composer, t(lang, "Status?", "On en est où ?"));
      await composer.press("Enter");
      await d.wait(5000);
    } },
  // Accounts and memory page (demo-<lang>): the agent moves to the next account, then to Codex, and its memory is still there.
  memory: { url: "/?session=demo-helix-api", width: 1280, height: 800, scale: 2, out: 1280, crf: 18, file: "demo",
    async open(page) {
      await glide(page.locator(".agent-chat-incident").first(), 0.1);
      await page.waitForTimeout(THREAD_SETTLE_MS);
    },
    async film(d, page, lang) {
      await d.move(page.locator(".agent-chat-incident").first(), { seconds: 0.8, dx: 0.6, dy: 0.7 }); await d.wait(900);
      await glide(page.locator(".agent-chat-incident").nth(1), 0.9); await d.wait(1100);
      await d.click(page.locator(".ny-tmenu-trigger"), { seconds: 0.7 }); await d.wait(250);
      await d.click(page.getByText(t(lang, "Agent memory", "Mémoire de l’agent"), { exact: true }), { seconds: 0.6 }); await d.wait(1300);
      await d.click(page.locator(".ny-mem-tab").nth(2), { seconds: 0.6 }); await d.wait(400);
      await d.click(page.locator(".ny-mem-modal").getByText(t(lang, "Handoff from Claude to Codex", "Passation de Claude à Codex")), { seconds: 0.5 }); await d.wait(1500);
    } },
  ...Object.fromEntries(["board", "plans", "multichat"].map((key) => [key, { ...SCENES[key], width: 1440, height: 900, out: 1200, crf: 23, still: true }])),
};
for (const lang of LANGS) {
  for (const [key, loop] of Object.entries(LOOPS)) {
    const name = `loop ${key}, ${lang}`;
    if (!ffmpeg || !only(name)) { test.skip(name, () => {}); continue; }
    test(name, async ({ browser }) => {
      test.setTimeout(300000);
      const context = await browser.newContext({ viewport: { width: loop.width, height: loop.height }, deviceScaleFactor: loop.scale || 1, serviceWorkers: "block", reducedMotion: "no-preference", baseURL: test.info().project.use.baseURL });
      await seedStorage(context, { lang, demo: true, tourSeen: true, local: loop.local || {} });
      if (loop.clock) await context.addInitScript(shiftClock, loop.clock);
      await context.addInitScript(slowClock, SLOW);
      const page = await context.newPage();
      await page.goto(loop.url);
      await expect(page.locator("#root")).not.toBeEmpty();
      await page.addStyleTag({ content: CLEAN });
      await page.waitForTimeout(STORY_SETTLE_MS * SLOW);
      if (loop.open) await loop.open(page, lang);
      // Stills framed on a region are filmed on that same region, so the poster and the still match.
      const area = loop.still ? await frame(page, loop.area(page), loop.pad ?? 24) : null;
      const d = director(page, null, 0, { W: loop.width, H: loop.height, SLOW });
      await d.mount();
      if (loop.touch) await page.addStyleTag({ content: "#mo .cur{visibility:hidden}" });
      const { frames, start, clipEnd } = await recordClip({ context, page, W: loop.width, H: loop.height, SCALE: loop.scale || 1, SLOW, area, run: async (begin) => { d.start = begin; await loop.film(d, page, lang); } });
      await context.close();
      const file = `${loop.file || `clip-${key}`}-${lang}`, out = path.join(dir, `${file}.mp4`);
      encodeClip({ frames, clipEnd, dir: fs.mkdtempSync(path.join(os.tmpdir(), "noyau-loop-")), out, ffmpeg, crf: loop.crf, width: loop.out });
      await sharp(Buffer.from(frames[0].data, "base64")).resize({ width: loop.out }).webp({ quality: 78 }).toFile(path.join(dir, `${file}.webp`));
      const seconds = clipEnd - start, size = fs.statSync(out).size;
      console.log(`${file}: ${seconds.toFixed(1)} s, ${(size / 1e6).toFixed(2)} MB`);
      expect(seconds).toBeGreaterThanOrEqual(6);
      expect(seconds).toBeLessThanOrEqual(12.5);
      expect(size).toBeLessThan(1.5e6);
    });
  }
}
