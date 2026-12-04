// SPDX-License-Identifier: AGPL-3.0-only
import { waitForAnimations, waitForStableBox } from "./helpers/settle.mjs";
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import sharp from "sharp";
import { seedStorage } from "./helpers/storage.mjs";

// Allow thread content to settle before framing.
const THREAD_SETTLE_MS = 1500;
// Allow demo story content to finish loading before capture.
const STORY_SETTLE_MS = 2500;
// Allow each demo view to load its capture content.
const VIEW_LOAD_SETTLE_MS = 1800;

// Real app screenshots (demo data) for getnoyau.com: SITE_CAPTURE=apps/site/media npx playwright test site-capture
const dir = process.env.SITE_CAPTURE;
test.skip(!dir, "captures only on demand");
test.use({ serviceWorkers: "block", deviceScaleFactor: 2 });
test.describe.configure({ mode: "serial" });
// Floating pills ("aller au plus récent") hidden: they cover the framed message.
const CLEAN = ".ny-jump-latest,.agent-chat-resync-pill{display:none!important}";

const save = async (page, name, width, clip) => {
  const png = await page.screenshot(clip ? { clip } : {});
  fs.mkdirSync(dir, { recursive: true });
  await sharp(png).resize({ width, withoutEnlargement: true }).webp({ quality: 82 }).toFile(`${dir}/${name}.webp`);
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

for (const lang of ["en", "fr"]) {
  test(`site screenshots, ${lang}`, async ({ page }) => {
    await seedStorage(page, { lang, demo: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?session=demo-helix-api");
    const incident = page.locator(".agent-chat-incident").filter({ hasText: lang === "en" ? "Claude quota reached" : "Quota Claude atteint" }).first();
    // The thread fills then scrolls down on its own: wait for the end of the story before framing.
    await expect(page.locator(".agent-chat-exchange-marker").first()).toBeVisible();
    await page.waitForTimeout(STORY_SETTLE_MS);
    await center(page, incident);
    await save(page, `shot-quota-${lang}`, 1280);
    await center(page, page.locator(".agent-chat-message").filter({ hasText: lang === "en" ? "Picking up where" : "Je reprends là où" }).first());
    await save(page, `shot-memory-${lang}`, 1280);
    await page.locator(".agent-chat-exchange-marker").filter({ hasText: lang === "en" ? "Launch posts" : "Articles de lancement" }).first().click();
    await waitForAnimations(page);
    await save(page, `shot-agents-${lang}`, 1280);
    await page.setViewportSize({ width: 1280, height: 960 });
    await page.goto("/?view=admin&section=comptes");
    const noa = page.locator(".nyadm-list details").filter({ hasText: "Noa" }).first();
    await noa.evaluate((element) => { element.open = true; });
    await center(page, noa.locator("summary"));
    await save(page, `shot-team-${lang}`, 1280);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/?session=demo-helix-api");
    await center(page, page.locator(".agent-chat-message").filter({ hasText: lang === "en" ? "Picking up where" : "Je reprends là où" }).first());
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
for (const lang of ["en", "fr"]) {
  test(`feature page screenshots, ${lang}`, async ({ page }) => {
    test.setTimeout(180000);
    await seedStorage(page, { lang, demo: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    for (const [name, url] of Object.entries(VIEWS)) {
      await page.goto(url);
      await expect(page.locator("#root")).not.toBeEmpty();
      await page.waitForTimeout(VIEW_LOAD_SETTLE_MS);
      await page.addStyleTag({ content: CLEAN });
      await save(page, `shot-${name}-${lang}`, 1280);
    }
  });
}

// Share images (Open Graph, 1200 × 630): site title and real thread screenshot.
for (const [lang, title, line] of [["en", "The command center for your AI agents.", "Claude Code, Codex, Gemini and more, working together on your machine. Free and open source."], ["fr", "Le centre de commande de vos agents IA.", "Claude Code, Codex, Gemini et les autres, ensemble sur votre machine. Libre et gratuit."]]) {
  test(`image de partage, ${lang}`, async ({ page }) => {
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
    await sharp(await page.screenshot()).resize({ width: 1200 }).png({ compressionLevel: 9 }).toFile(`${dir}/og-${lang}.png`);
  });
}

// Home showcase: four screens (overview, conversation, exchanges, open note), on desktop and phone.
const SHOWCASE = { home: "/", chat: "/?session=demo-helix-api", talk: "/?view=map", note: "/?view=notes" };
for (const lang of ["en", "fr"]) {
  test(`vitrine de l'accueil, ${lang}`, async ({ page }) => {
    test.setTimeout(180000);
    await seedStorage(page, { lang, demo: true });
    for (const [suffix, width, height, out] of [["", 1440, 900, 1600], ["-m", 390, 844, 780]]) {
    await page.setViewportSize({ width, height });
    for (const [name, url] of Object.entries(SHOWCASE)) {
      await page.goto(url);
      await expect(page.locator("#root")).not.toBeEmpty();
      await page.waitForTimeout(STORY_SETTLE_MS);
      if (name === "talk") {
        await page.getByRole("tab", { name: "Helix", exact: true }).or(page.getByRole("button", { name: "Helix", exact: true })).first().click();
        await page.locator("button").filter({ hasText: lang === "en" ? /^Exchanges/ : /^Échanges/ }).first().click();
        await page.getByRole("tab", { name: lang === "en" ? "All projects" : "Tous les projets" }).or(page.getByRole("button", { name: lang === "en" ? "All projects" : "Tous les projets" })).first().click();
        await page.waitForTimeout(STORY_SETTLE_MS);
      }
      if (name === "note") {
        await page.getByRole("button", { name: lang === "en" ? /^Atlas launch plan/ : /^Plan de lancement Atlas/ }).first().click();
        await page.waitForTimeout(THREAD_SETTLE_MS);
      }
      await page.addStyleTag({ content: CLEAN });
      await save(page, `hero-${name}${suffix}-${lang}`, out);
    }
    }
  });
}
