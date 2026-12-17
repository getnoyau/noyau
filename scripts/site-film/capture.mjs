// SPDX-License-Identifier: AGPL-3.0-only
// Captures the app states animated by the homepage scenes (apps/site/scenes.mjs) from the demo of a built site.
//   node scripts/build-site.mjs --out .data/site && node scripts/site-film/capture.mjs .data/site [en,fr] [scene,scene]
// Output: apps/site/media/film-<shot>-<lang>.avif, and the place of every element the scenes point at in apps/site/film-boxes.json.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "@playwright/test";
import sharp from "sharp";

const root = path.resolve(import.meta.dirname, "../..");
const siteDir = path.resolve(process.argv[2] || ".data/site");
const langs = (process.argv[3] || "en,fr").split(",");
const picked = process.argv[4]?.split(",");
const boxesFile = path.join(root, "apps/site/film-boxes.json");
const SETTLE_MS = 900, LOAD_MS = 2600;
const DESKTOP = { width: 1200, height: 750, scale: 2.4 }, PHONE = { width: 390, height: 844, scale: 2.4, mobile: true };
// Demo chrome and floating pills are not part of the product.
const CLEAN = ".demo-banner,.demo-tab,.native-demo-bar,.ny-jump-latest,.agent-chat-resync-pill,.task-ticket-suggest{display:none!important}*{caret-color:transparent!important;scrollbar-width:none!important}";
// The night scenes are filmed at 02:40, whatever the hour of the capture.
const NIGHT = () => { const Real = Date, at = new Real(); at.setHours(2, 40); const shift = at - Real.now(); globalThis.Date = class extends Real { constructor(...args) { if (args.length) super(...args); else super(Real.now() + shift); } static now() { return Real.now() + shift; } }; };

const fold = async (page) => { const button = page.locator(".ny-sidebar-fold"); if (await button.isVisible()) { await button.click(); await page.waitForTimeout(400); } };
const toTop = (locator, margin = 90) => locator.first().evaluate((element, px) => { element.style.scrollMarginTop = `${px}px`; element.scrollIntoView({ block: "start" }); }, margin);
// The thread scrolls back down on its own while it fills: frame the message again until it stays.
// An upward wheel is what releases it from following its latest message.
const hold = async (page, locator) => { await page.mouse.move(400, 400); await page.mouse.wheel(0, -300); for (let i = 0; i < 4; i++) { await locator.first().evaluate((element) => element.scrollIntoView({ block: "center" })); await page.waitForTimeout(450); } };

// Each scene opens the app, then calls shot(name, { element: locator }) at each state.
const SCENES = {
  home: { url: "", async run({ page, shot }) {
    await shot("home", { agents: page.locator(".ny-sidebar").first() });
  } },
  tasks: { url: "?view=todos", async run({ page, shot, t }) {
    await fold(page);
    await page.locator(".todo-folder-card").filter({ hasText: "Atlas" }).first().click();
    await page.waitForTimeout(700);
    const card = page.locator(".todo-board-card").first(), doing = page.locator(".todo-board-column").nth(1), input = page.getByPlaceholder(t(/^Add to Atlas/, /^Ajouter dans Atlas/)).first(), add = page.getByRole("button", { name: t("Add", "Ajouter"), exact: true }).first();
    const board = page.locator(".todo-board").first();
    const pill = page.locator(".todo-board-card").filter({ has: page.locator(".task-key-pill", { hasText: /^ATL-14$/ }) }).first().locator(".task-review-pill");
    // The add field on top, the columns below it.
    const reframe = () => toTop(input, 110);
    await reframe();
    await shot("tasks-1", { input, add, board });
    await input.fill(t("One-click refund", "Rembourser en un clic"));
    await shot("tasks-2", { input, add });
    await add.click();
    await page.locator(".todo-board-card").nth(3).waitFor();
    await page.evaluate(() => document.activeElement?.blur());
    await reframe();
    await shot("tasks-3", { card, handle: card.locator(".todo-board-drag-handle"), board });
    await card.locator(".todo-board-drag-handle").dragTo(doing, { targetPosition: { x: 120, y: 60 } });
    await page.mouse.move(5, 740);
    await reframe();
    await shot("tasks-4", { card: doing.locator(".todo-board-card").first(), review: page.locator(".todo-board-column").nth(2).locator(".todo-board-card").first(), pill, board });
    await pill.click();
    await page.getByTestId("task-review-drawer").waitFor();
    await shot("tasks-5", { drawer: page.locator(".task-review-drawer"), first: page.getByTestId("task-review-drawer").getByText(/^(BLOCKER|BLOQUANT)$/i).first().locator("xpath=..") });
  } },
  flows: { url: "?view=playbooks", async run({ page, shot, t }) {
    await fold(page);
    const pick = page.getByText(t("Ship to the App Store", "Publier sur l'App Store")).first();
    await shot("flows-1", { card: pick.locator("xpath=ancestor::*[.//img or .//svg][1]"), name: pick });
    await pick.click();
    await page.waitForTimeout(600);
    const apply = page.getByRole("button", { name: t("Apply to project", "Appliquer au projet") });
    await shot("flows-2", { apply });
    await apply.click();
    await page.waitForTimeout(1200);
    await shot("flows-3", { phases: page.getByText(/^0\s?%$/).first().locator("xpath=../.."), start: page.getByRole("button", { name: t(/Start|Launch/, /Lancer les agents/) }).first() });
  } },
  night: { url: "?view=plans", night: true, async run({ page, shot, t }) {
    await fold(page);
    const input = page.locator("main textarea").first(), send = page.locator(".npl-send").first();
    // The card already lights up around the field: a second outline inside it only adds noise to a zoom.
    await page.addStyleTag({ content: "main textarea{outline:none!important}" });
    await shot("night-1", { input, send });
    await input.fill(t("Add a CSV export of invoices, write its tests and update the docs", "Ajoute un export CSV des factures, écris ses tests et mets à jour la doc"));
    await shot("night-2", { input, send });
    await input.fill("");
    await page.locator(".npl-row").filter({ hasText: /Orbit/ }).first().click();
    await page.evaluate(() => document.activeElement?.blur());
    await shot("night-3", { night: page.locator(".npl-night"), report: page.locator(".npl-summary-head").locator("xpath=.."), row: page.locator(".npl-row").filter({ hasText: /Orbit/ }).first() });
  } },
  quota: { url: "?session=demo-helix-api", async run({ page, shot, t }) {
    await fold(page);
    const incident = page.locator(".agent-chat-incident").first(), next = page.locator(".agent-chat-message").filter({ hasText: t("Picking up where", "Je reprends là où") }).first();
    await page.locator(".agent-chat-exchange-marker").first().waitFor();
    await hold(page, incident);
    await shot("quota-1", { incident });
    await hold(page, next);
    await shot("quota-2", { next, incident });
  } },
  usage: { url: "", async run({ page, shot }) {
    await page.locator(".nyq-trigger").click();
    await shot("quota-3", { panel: page.getByText(/7 (derniers jours|days|last days)|Last 7 days/).first().locator("xpath=ancestor::*[contains(.,'Codex')][1]"), trigger: page.locator(".nyq-trigger") });
  } },
  team: { url: "?view=projects", async run({ page, shot, t }) {
    await page.locator("main").getByText("Atlas", { exact: true }).first().click();
    await page.locator(".ny-new-button").first().click();
    await page.getByRole("menuitem").nth(1).click();
    const dialog = page.locator(".team-launch"), topic = dialog.locator("#team-topic"), launch = dialog.locator("button[type=submit]");
    await topic.waitFor();
    await page.evaluate(() => document.activeElement?.blur());
    const roles = { role0: dialog.locator(".team-role").nth(0), role2: dialog.locator(".team-role").nth(2), role3: dialog.locator(".team-role").nth(3) };
    await shot("talk-1", { dialog, topic, ...roles });
    await topic.fill(t("One-click booking", "Réserver en un clic"));
    for (const role of Object.values(roles)) await role.click();
    await shot("talk-2", { dialog, topic, launch });
  } },
  talk: { url: "?view=map", async run({ page, shot, t }) {
    await fold(page);
    await page.getByText("Helix", { exact: true }).last().click();
    await page.locator("button").filter({ hasText: t(/^Exchanges/, /^Échanges/) }).first().click();
    await page.getByText(t("All projects", "Tous les projets")).first().click();
    await page.waitForTimeout(1500);
    const list = page.getByText(t("All projects", "Tous les projets")).first().locator("xpath=ancestor::*[contains(.,'→')][1]");
    await shot("talk-3", { map: page.locator(".amap-body"), list, first: page.locator(".amap-exchange").first() });
  } },
  notes: { url: "?view=notes", async run({ page, shot, t }) {
    await fold(page);
    await page.locator(".nyn-item").filter({ hasText: t("Atlas launch plan", "Plan de lancement Atlas") }).first().click();
    await page.waitForTimeout(500);
    const last = page.locator(".nyn-editor").getByText(t(/announcement/i, "Préparer l'annonce")).last(), editor = page.locator(".nyn-editor").first();
    await shot("notes-1", { editor, last });
    await last.click(); await page.keyboard.press("End"); await page.keyboard.press("Enter"); await page.keyboard.type(t("Record the demo", "Enregistrer la démo"));
    await page.evaluate(() => document.activeElement?.blur());
    await shot("notes-2", { editor, added: page.locator(".nyn-editor").getByText(t("Record the demo", "Enregistrer la démo")).last() });
  } },
  vault: { url: "?view=notes", async run({ page, shot, t }) {
    await fold(page);
    await page.getByText(t("Import and export", "Importer et exporter")).first().click();
    await page.getByText("Obsidian", { exact: true }).first().click();
    await shot("notes-3", { dialog: page.getByRole("dialog").first(), sync: page.getByText(t("Sync a vault", "Synchroniser un coffre")).first().locator("xpath=..") });
  } },
  plugins: { url: "?view=admin&section=modules", async run({ page, shot, t }) {
    await fold(page);
    const catalog = page.getByText(t(/^Catalog/, /^Catalogue/)).first(), installed = page.locator("main button").filter({ hasText: t(/^Installed/, /^Installés/) }).first();
    await catalog.click();
    await toTop(catalog, 150);
    const card = (name) => page.getByText(name).first().locator("xpath=ancestor::*[.//button or .//*[contains(@class,'ny-switch')]][1]");
    await shot("plugins-1", { installed, budget: page.getByText("noyau-budget").first().locator("xpath=../.."), calendar: card("noyau-calendar"), groceries: card("noyau-groceries") });
    await installed.click();
    await toTop(installed, 150);
    const toggle = card("noyau-budget").locator(".ny-switch").first();
    await shot("plugins-2", { toggle, card: card("noyau-budget") });
    await toggle.click();
    await shot("plugins-3", { toggle, card: card("noyau-budget"), toast: page.getByText(t(/without a restart|no restart/i, /sans redémarrage/)).first().locator("xpath=../..") });
  } },
  people: { url: "?view=admin&section=comptes", async run({ page, shot, t }) {
    await fold(page);
    const ok = page.getByRole("button", { name: t("Approve", "Valider"), exact: true }).first(), main = page.locator("main");
    await shot("people-1", { ok, request: ok.locator("xpath=../..") });
    const rights = main.getByText(t("Access", "Droits"), { exact: true }).first().locator("xpath=ancestor::*[.//*[contains(@class,'ny-switch')]][1]").locator(".ny-switch");
    const reframe = () => main.getByText(t("Access", "Droits"), { exact: true }).first().evaluate((element) => { let box = element.parentElement; while (box && !(box.scrollHeight > box.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement; (box || document.scrollingElement).scrollTop += element.getBoundingClientRect().top - 400; });
    await reframe();
    const marks = { agents: rights.nth(0), vault: rights.nth(4), ok };
    await shot("people-2", marks);
    await marks.agents.click();
    await marks.vault.click();
    await reframe();
    await shot("people-3", marks);
    await ok.click();
    await page.mouse.move(5, 740);
    await main.getByText(/^(Utilisateurs|Users)$/).first().evaluate((element) => element.scrollIntoView({ block: "center" }));
    await shot("people-4", { list: main.getByText("Orbit", { exact: true }).last().locator("xpath=ancestor::*[contains(.,'Sam')][1]") });
  } },
  ask: { url: "?session=demo-atlas-tests", async run({ page, shot }) { await fold(page); await shot("phone-desk-1", {}); await page.getByRole("button", { name: /^(Yes|Oui)$/ }).first().click(); await page.waitForTimeout(2600); await shot("phone-desk-2", {}); } },
  phone: { url: "", phone: true, async run({ page, shot, t, open }) {
    await shot("phone-1", { reply: page.getByText(t("Reply", "Répondre"), { exact: true }).first() });
    await open("?session=demo-atlas-tests");
    const yes = page.getByRole("button", { name: /^(Yes|Oui)$/ }).first();
    await shot("phone-2", { yes });
    await yes.click();
    await page.waitForTimeout(2600);
    await shot("phone-3", {});
  } },
};

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".webp": "image/webp", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const server = http.createServer((request, response) => {
  let file = path.join(siteDir, decodeURIComponent(new URL(request.url, "http://x").pathname));
  if (!file.startsWith(siteDir)) return response.writeHead(403).end();
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
  if (!fs.existsSync(file)) return response.writeHead(404).end();
  response.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(response);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}/demo/`;
const boxes = fs.existsSync(boxesFile) ? JSON.parse(fs.readFileSync(boxesFile, "utf8")) : {};
const browser = await chromium.launch();
let failed = 0;
const film = async (lang, key) => {
  const scene = SCENES[key], size = scene.phone ? PHONE : DESKTOP;
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale, isMobile: !!size.mobile, hasTouch: !!size.mobile, serviceWorkers: "block", reducedMotion: "reduce" });
  await context.addInitScript((value) => { localStorage.setItem("noyau:lang", value); localStorage.setItem("noyau:demo", "1"); sessionStorage.setItem("noyau:demo-tour-seen", "1"); }, lang);
  if (scene.night) await context.addInitScript(NIGHT);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const open = async (url) => { await page.goto(base + url); await page.waitForTimeout(LOAD_MS); await page.addStyleTag({ content: CLEAN }); };
  const shot = async (name, marks) => {
    await page.waitForTimeout(SETTLE_MS);
    const found = {};
    for (const [mark, locator] of Object.entries(marks)) {
      const box = await locator.first().boundingBox({ timeout: 2500 }).catch(() => null);
      if (box) found[mark] = [box.x, box.y, box.width, box.height].map(Math.round); else { failed++; console.error(`${lang} ${name}: no "${mark}"`); }
    }
    await sharp(await page.screenshot()).avif({ quality: 58, effort: 4, chromaSubsampling: "4:4:4" }).toFile(path.join(root, `apps/site/media/film-${name}-${lang}.avif`));
    (boxes[lang] ||= {})[name] = found;
  };
  try { await open(scene.url); await scene.run({ page, shot, open, t: (en, fr) => (lang === "fr" ? fr : en) }); } catch (error) { failed++; console.error(`${lang} ${key}: ${error.message.split("\n").slice(0, 4).join(" ")}`); await page.screenshot({ path: path.join(siteDir, `../film-error-${key}-${lang}.png`) }).catch(() => {}); }
  await context.close();
};
for (const key of Object.keys(SCENES).filter((name) => !picked || picked.includes(name))) await Promise.all(langs.map((lang) => film(lang, key)));
await browser.close();
server.close();
const sorted = Object.fromEntries(Object.keys(boxes).sort().map((lang) => [lang, Object.fromEntries(Object.keys(boxes[lang]).sort().map((name) => [name, boxes[lang][name]]))]));
fs.writeFileSync(boxesFile, `${JSON.stringify(sorted).replace(/("[a-z0-9-]+":\{)/g, "\n$1")}\n`);
process.exitCode = failed ? 1 : 0;
