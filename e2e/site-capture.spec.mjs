// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import sharp from "sharp";

// Captures réelles de l'app (données de démo) pour getnoyau.com : SITE_CAPTURE=site/media npx playwright test site-capture
const dir = process.env.SITE_CAPTURE;
test.skip(!dir, "captures seulement sur demande");
test.use({ serviceWorkers: "block", deviceScaleFactor: 2 });
test.describe.configure({ mode: "serial" });
// Pastilles flottantes (« aller au plus récent ») masquées : elles cachent le message cadré.
const CLEAN = ".ny-jump-latest,.agent-chat-resync-pill{display:none!important}";

const save = async (page, name, width, clip) => {
  const png = await page.screenshot(clip ? { clip } : {});
  fs.mkdirSync(dir, { recursive: true });
  await sharp(png).resize({ width, withoutEnlargement: true }).webp({ quality: 82 }).toFile(`${dir}/${name}.webp`);
};
const center = async (page, locator) => {
  await expect(locator).toBeVisible();
  await page.waitForTimeout(1500);
  await page.addStyleTag({ content: CLEAN });
  // Le fil peut redescendre seul après un cadrage : recadrer jusqu'à ce que le message reste au milieu.
  await expect(async () => {
    await locator.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(600);
    const box = await locator.boundingBox();
    const height = page.viewportSize().height;
    expect(box && box.y > height * 0.15 && box.y + box.height < height * 0.85).toBe(true);
  }).toPass({ timeout: 10000 });
};

for (const lang of ["en", "fr"]) {
  test(`captures du site, ${lang}`, async ({ page }) => {
    await page.addInitScript((value) => { localStorage.setItem("noyau:lang", value); localStorage.setItem("noyau:demo", "1"); }, lang);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?session=demo-helix-api");
    const incident = page.locator(".agent-chat-incident").filter({ hasText: lang === "en" ? "Claude quota reached" : "Quota Claude atteint" }).first();
    // Le fil se remplit puis descend tout seul : attendre la fin de l'histoire avant de cadrer.
    await expect(page.locator(".agent-chat-exchange-marker").first()).toBeVisible();
    await page.waitForTimeout(2500);
    await center(page, incident);
    await save(page, `shot-quota-${lang}`, 1280);
    await center(page, page.locator(".agent-chat-message").filter({ hasText: lang === "en" ? "Picking up where" : "Je reprends là où" }).first());
    await save(page, `shot-memory-${lang}`, 1280);
    await page.locator(".agent-chat-exchange-marker").filter({ hasText: lang === "en" ? "Launch posts" : "Articles de lancement" }).first().click();
    await page.waitForTimeout(900);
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

// Pages fonctions : une vue de l'app par sujet, cadrée à 1280 × 800.
const VIEWS = {
  home: "/", engines: "/?view=admin&section=moteurs", switch: "/?view=settings&section=moteurs", map: "/?view=map",
  log: "/?view=admin&section=journal", notify: "/?view=settings&section=notifications", remote: "/?view=admin&section=exterieur",
  tasks: "/?view=todos", notes: "/?view=notes", calendar: "/?view=calendar", plugins: "/?view=admin&section=modules",
  gateway: "/?view=admin&section=passerelle", security: "/?view=admin&section=securite", storage: "/?view=admin&section=stockage",
};
for (const lang of ["en", "fr"]) {
  test(`captures des pages fonctions, ${lang}`, async ({ page }) => {
    test.setTimeout(180000);
    await page.addInitScript((value) => { localStorage.setItem("noyau:lang", value); localStorage.setItem("noyau:demo", "1"); }, lang);
    await page.setViewportSize({ width: 1280, height: 800 });
    for (const [name, url] of Object.entries(VIEWS)) {
      await page.goto(url);
      await expect(page.locator("#root")).not.toBeEmpty();
      await page.waitForTimeout(1800);
      await page.addStyleTag({ content: CLEAN });
      await save(page, `shot-${name}-${lang}`, 1280);
    }
  });
}

// Images de partage (Open Graph, 1200 × 630) : titre du site et capture réelle du fil.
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

// Vitrine de l'accueil : quatre écrans (vue d'ensemble, conversation, échanges, note ouverte), au bureau et au téléphone.
const SHOWCASE = { home: "/", chat: "/?session=demo-helix-api", talk: "/?view=map", note: "/?view=notes" };
for (const lang of ["en", "fr"]) {
  test(`vitrine de l'accueil, ${lang}`, async ({ page }) => {
    test.setTimeout(180000);
    await page.addInitScript((value) => { localStorage.setItem("noyau:lang", value); localStorage.setItem("noyau:demo", "1"); }, lang);
    for (const [suffix, width, height, out] of [["", 1440, 900, 1600], ["-m", 390, 844, 780]]) {
    await page.setViewportSize({ width, height });
    for (const [name, url] of Object.entries(SHOWCASE)) {
      await page.goto(url);
      await expect(page.locator("#root")).not.toBeEmpty();
      await page.waitForTimeout(2500);
      if (name === "talk") { await page.getByRole("button", { name: "Helix", exact: true }).first().click(); await page.locator("button").filter({ hasText: lang === "en" ? /^Exchanges/ : /^Échanges/ }).first().click(); await page.getByRole("button", { name: lang === "en" ? "All projects" : "Tous les projets" }).first().click(); await page.waitForTimeout(2500); }
      if (name === "note") { await page.getByRole("button", { name: lang === "en" ? /^Atlas launch plan/ : /^Plan de lancement Atlas/ }).first().click(); await page.waitForTimeout(1500); }
      await page.addStyleTag({ content: CLEAN });
      await save(page, `hero-${name}${suffix}-${lang}`, out);
    }
    }
  });
}
