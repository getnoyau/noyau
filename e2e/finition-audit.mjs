// SPDX-License-Identifier: AGPL-3.0-only
// Polish audit (read-only): essential flows at 390/768/1024/1440 px, dark and light.
// node e2e/finition-audit.mjs <screenshots-folder> [port>=4700]. Requires a built dist/. Data: demo (Atlas, Orbit) + empty isolated server.
import { chromium } from "@playwright/test";
import { onPageError } from "./helpers/page-errors.mjs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import https from "node:https";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { auditLayout, scrollAllToBottom } from "./mobile-audit.lib.mjs";
import { openProjectFiles } from "./helpers/open-project-files.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

const exec = promisify(execFile);
const OUT = path.resolve(process.argv[2] || "finition-shots");
const PORT = Number(process.argv[3] || 4710);
if (PORT < 4700) throw new Error("port >= 4700 required");
const TOKEN = "isolated-test-only";
const WIDTHS = (process.env.WIDTHS || "390,768,1024,1440").split(",").map(Number);
const THEMES = (process.env.THEMES || "noyau,light").split(",");
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
// Time budgets the audit grants the app before reporting a finding.
const LOGIN_ERROR_BUDGET_MS = 1200;
const COMPOSER_CLEAR_BUDGET_MS = 300;
const REPLY_BUDGET_MS = 2200;
const BACK_BUDGET_MS = 600;
const ESCAPE_CLOSE_BUDGET_MS = 300;
const LOAD_TIMEOUT_MS = 15000;
// The fake CLI streams 12 words at 0.15 s each: one capture mid-stream, one after the end.
const STREAM_MIDPOINT_MS = 700;
const STREAM_END_MS = 2200;
// Leaves the fake CLI time to print its banner before the capture.
const CLI_BANNER_MS = 1500;
await fs.mkdir(OUT, { recursive: true });
const findings = [];
const log = (entry) => { findings.push(entry); };

// Extra checks run in the page: touch targets, overlaps, leftover English.
function extraChecks({ touch }) {
  const W = innerWidth, H = innerHeight, out = [];
  const label = (el) => (el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 30) || [...el.classList].slice(0, 2).join(".") || el.tagName;
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 1 && r.height > 1 && s.visibility !== "hidden" && +s.opacity > 0.05 && r.bottom > 0 && r.top < H && r.right > 0 && r.left < W; };
  const controls = [...document.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea, [role=tab], [role=button], summary")].filter(visible);
  if (touch) {
    const small = controls.filter((el) => { const r = el.getBoundingClientRect(); if (el.matches("input[type=checkbox],input[type=radio]") && el.closest("label")) return false; return (r.width < 40 || r.height < 40) && r.width * r.height < W * H * 0.5; })
      .filter((el) => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return hit && (el.contains(hit) || hit.contains(el)); });
    for (const el of small.slice(0, 12)) { const r = el.getBoundingClientRect(); out.push(`cible < 40 px : « ${label(el)} » ${Math.round(r.width)}×${Math.round(r.height)}`); }
    if (small.length > 12) out.push(`cible < 40 px : … ${small.length - 12} autres`);
  }
  // Control covered by another element (excluding intentional layers: dialogs, menus).
  const overlay = document.querySelector("[role=dialog], .modal, .ny-sheet, [role=menu]");
  for (const el of controls) {
    if (overlay && !overlay.contains(el)) continue;
    const r = el.getBoundingClientRect(); if (r.width < 8 || r.height < 8) continue;
    const pts = [[r.left + r.width / 2, r.top + r.height / 2]];
    const hit = document.elementFromPoint(Math.min(Math.max(pts[0][0], 1), W - 1), Math.min(Math.max(pts[0][1], 1), H - 1));
    if (!hit || el.contains(hit) || hit.contains(el)) continue;
    // Outside the visible area of its scrolling container: clipped, not covered.
    let clipped = false;
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p); if (/auto|scroll|hidden|clip/.test(o.overflowY + o.overflowX)) { const q = p.getBoundingClientRect(); if (r.top + r.height / 2 < q.top || r.top + r.height / 2 > q.bottom) { clipped = true; break; } } }
    if (clipped) continue;
    // Row actions revealed on hover, placed under the clickable row: intentional.
    const row = el.parentElement?.parentElement; if (row && row.contains(hit)) continue;
    if (hit.closest(".ny-tour, .toast, [role=tooltip], .ny-toast, [role=status]")) continue;
    const s = getComputedStyle(hit); if (s.pointerEvents === "none") continue;
    out.push(`recouvert : « ${label(el)} » sous « ${label(hit)} »`);
  }
  // Leftover English in the French UI.
  const EN = /\b(Settings|Save|Cancel|Delete|Loading|Search|Open|Close|Error|Failed|Back|Send|Upload|Download|Retry|Untitled|New agent|Create|Edit|Remove|Rename|Copy|Share|Login|Logout|Sign in|Sign out|Password|Submit|Next|Previous|Done|None|Empty|No results|Today|Yesterday|minutes? ago|hours? ago|ago|Working|Waiting|Idle|Available|Files|Projects|Agents? list|Usage|Quota|Reset|Show more|Show less|View all|Select|Clear|Apply|Confirm|Enabled|Disabled|Default|Theme|Light|Dark|Help|Welcome|Get started|Skip)\b/;
  const seen = new Set();
  for (const el of document.querySelectorAll("button, a, label, h1, h2, h3, h4, span, small, p, strong, b, th, td, li, [placeholder], [aria-label], [title]")) {
    if (!visible(el) || el.closest("pre, code, .xterm, .terminal, .ny-message-body, .markdown, .conversation-text, .ny-turn-text")) continue;
    const texts = [el.getAttribute("placeholder"), el.getAttribute("aria-label"), el.getAttribute("title"), [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(" ")];
    for (const t of texts) { const m = t && t.match(EN); if (m && !seen.has(t.trim())) { seen.add(t.trim()); out.push(`anglais : « ${t.trim().slice(0, 50)} »`); } }
  }
  return [...new Set(out)].slice(0, 40);
}

// Keyboard focus: the first N Tab stops must show a visible outline.
async function focusCheck(page, stops = 12) {
  const issues = [];
  await page.evaluate(() => document.activeElement?.blur());
  for (let i = 0; i < stops; i++) {
    await page.keyboard.press("Tab");
    const info = await page.evaluate(() => {
      const el = document.activeElement; if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      const ring = (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) || /\dpx/.test(s.boxShadow) && s.boxShadow !== "none";
      const r = el.getBoundingClientRect();
      return { ring, label: (el.getAttribute("aria-label") || el.textContent || el.tagName).trim().replace(/\s+/g, " ").slice(0, 30), off: r.bottom < 0 || r.top > innerHeight || r.width < 1 };
    });
    if (!info) continue;
    if (!info.ring) issues.push(`focus invisible : « ${info.label} »`);
    if (info.off) issues.push(`focus hors écran / invisible : « ${info.label} »`);
  }
  return [...new Set(issues)];
}

function ready(port) {
  return new Promise((resolve) => {
    const request = https.get({ hostname: "127.0.0.1", port, path: "/version.json", rejectUnauthorized: false, timeout: 500 }, (response) => { response.resume(); resolve(response.statusCode === 200); });
    request.on("error", () => resolve(false));
    request.on("timeout", () => request.destroy());
  });
}

// Isolated server: temporary HOME, tmux, data and fake CLIs; never touches the noyau service.
async function startServer() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-finition-"));
  const binary = path.join(directory, "fake-claude");
  await fs.writeFile(binary, '#!/bin/sh\nprintf "Claude Code (faux CLI de test)\\n> "\nwhile IFS= read -r line; do for w in Je regarde le projet Atlas puis je reponds point par point. Fini.; do printf "%s " "$w"; sleep 0.15; done; printf "\\n> "; done\n', { mode: 0o700 });
  await fs.writeFile(path.join(directory, "access-token"), TOKEN);
  await fs.writeFile(path.join(directory, "profiles.json"), JSON.stringify({ admin: { name: "Alex", primary: true, theme: "noyau", setupPending: false } }));
  for (const dir of [".claude", ".codex", "atlas"]) await fs.mkdir(path.join(directory, dir), { recursive: true });
  const bin = path.join(directory, "bin");
  await fs.mkdir(bin);
  await fs.symlink(process.execPath, path.join(bin, "node"));
  const env = { ...process.env, PATH: `${bin}:/usr/bin:/bin`, HOME: directory, TMUX_TMPDIR: directory, NOYAU_WORKSPACE_ROOT: directory, NOYAU_POWER: "off", NOYAU_DATA_DIR: directory, NOYAU_TOKEN: TOKEN, NOYAU_URL: `https://127.0.0.1:${PORT}`, PORT: String(PORT), HOST: "127.0.0.1", NOYAU_HTTPS_PORT: String(PORT + 1), CLAUDE_BIN: binary, CODEX_BIN: binary, NODE_ENV: "production", NOYAU_MEMORY_GUARD: "off", NOYAU_STORAGE_MAINTENANCE: "off" };
  for (const key of ["TMUX", "TMUX_PANE", "NOYAU_TLS_CERT", "NOYAU_TLS_KEY", "CLAUDE_CONFIG_DIR", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"]) delete env[key];
  const server = spawn(process.execPath, ["apps/server/index.js"], { cwd: process.cwd(), env, stdio: ["ignore", "ignore", "pipe"] });
  let errors = ""; server.stderr.on("data", (c) => { errors = (errors + c).slice(-4000); });
  for (let i = 0; i < 120 && !(await ready(PORT)); i++) { if (server.exitCode !== null) throw new Error(errors); await new Promise((r) => setTimeout(r, 250)); }
  return {
    url: `https://127.0.0.1:${PORT}`, directory,
    async stop() { server.kill("SIGTERM"); await new Promise((r) => setTimeout(r, 800)); server.kill("SIGKILL"); await exec("tmux", ["kill-server"], { env }).catch(() => {}); await fs.rm(directory, { recursive: true, force: true }); },
  };
}

const server = await startServer();
const browser = await chromium.launch();
let shotCount = 0;

async function newPage({ width, theme, demo, token }) {
  const touch = width <= 768;
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height: width <= 390 ? 844 : width <= 768 ? 1024 : width <= 1024 ? 768 : 900 }, hasTouch: touch, isMobile: width <= 390, locale: "fr-FR", serviceWorkers: "block" });
  await seedStorage(context, { theme, demo, demoTheme: demo ? theme : undefined, local: { "noyau:guide": JSON.stringify({ tourSeen: true, tourDone: true }) } });
  // The UI and the terminal WebSocket authenticate by cookie, as after a real login.
  if (token) await context.addCookies(authCookies);
  const page = await context.newPage();
  const consoleErrors = [];
  onPageError(page, (e) => consoleErrors.push(`exception : ${e.message.slice(0, 120)}`));
  page.on("console", (m) => { if (m.type() === "error" && !/status of 401/.test(m.text())) consoleErrors.push(`console : ${m.text().slice(0, 120)}`); });
  page.on("response", async (r) => { if (r.status() >= 400 && r.url().includes("/api/")) consoleErrors.push(`HTTP ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}${r.status() === 400 ? ` « ${(await r.text().catch(() => "")).slice(0, 120)} »` : ""}`); });
  return { context, page, touch, consoleErrors };
}

async function check(ctx, { screen, width, theme }, { focus = false, scroll = false } = {}) {
  const { page, touch, consoleErrors } = ctx;
  await waitForAnimations(page);
  const file = `${String(++shotCount).padStart(3, "0")}-${screen}-${width}-${theme === "light" ? "clair" : "sombre"}.png`;
  await page.screenshot({ path: path.join(OUT, file) });
  const issues = [...await page.evaluate(auditLayout, { safe: 0 }), ...await page.evaluate(extraChecks, { touch })];
  if (scroll) { await scrollAllToBottom(page); issues.push(...await page.evaluate(auditLayout, { safe: 0, phase: "bottom" })); }
  if (focus) issues.push(...await focusCheck(page));
  issues.push(...consoleErrors.splice(0));
  for (const issue of new Set(issues)) log({ screen, width, theme, issue, file });
  return file;
}

async function timed(label, meta, fn, budget = 1500) {
  const start = Date.now();
  await fn();
  const ms = Date.now() - start;
  console.log(`mesure ${meta.theme} ${meta.width} ${label} : ${ms} ms (budget ${budget} ms)`);
  if (ms > budget) log({ ...meta, screen: label, issue: `lenteur : ${ms} ms (budget ${budget} ms)`, file: "" });
  return ms;
}

const step = async (name, fn) => { if (ONLY && !ONLY.test(name)) return; try { await fn(); } catch (error) { log({ screen: name, width: "", theme: "", issue: `parcours bloqué : ${error.message.split("\n")[0].slice(0, 160)}`, file: "" }); } };

// Session token for the « real server » part.
async function realToken() {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await ctx.newPage();
  await page.goto(`${server.url}/version.json`);
  // The session lives in the HttpOnly cookie only: "token" here just marks a signed-in context.
  const token = await page.evaluate(async (secret) => (await fetch("/api/auth", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: secret }) })).ok, TOKEN);
  authCookies = await ctx.cookies();
  await ctx.close();
  return token;
}
let authCookies = [];
const token = await realToken();

for (const theme of THEMES) for (const width of WIDTHS) {
  const meta = { width, theme };
  const phone = width < 760;
  const demoGo = async (ctx, query = "") => { await ctx.page.goto(`${server.url}/?demo=1${query}`); await ctx.page.locator(".content").first().waitFor({ timeout: 15000 }); };

  // 1. Login (real server, no token): screen, wrong password, sign-in.
  await step("connexion", async () => {
    const ctx = await newPage({ width, theme });
    await ctx.page.goto(server.url);
    await ctx.page.locator("#token").waitFor({ timeout: 15000 });
    await check(ctx, { screen: "connexion", ...meta }, { focus: true });
    await ctx.page.locator("#token").fill("mauvais-mot-de-passe");
    await ctx.page.keyboard.press("Enter");
    await ctx.page.waitForFunction(() => /incorrect|invalide|erron|refus|Non autoris/i.test(document.body.innerText), null, { timeout: LOGIN_ERROR_BUDGET_MS }).catch(() => {});
    await check(ctx, { screen: "connexion-erreur", ...meta });
    const errorShown = await ctx.page.evaluate(() => /incorrect|invalide|erron|refus|Non autoris/i.test(document.body.innerText));
    if (!errorShown) log({ screen: "connexion-erreur", ...meta, issue: "mauvais mot de passe : aucun message d'erreur lisible", file: "" });
    await ctx.page.locator("#token").fill(TOKEN);
    await timed("connexion→accueil", meta, async () => { await ctx.page.keyboard.press("Enter"); await ctx.page.locator(".content").first().waitFor({ timeout: 15000 }); }, 2500);
    await check(ctx, { screen: "accueil-vide", ...meta });
    await ctx.context.close();
  });

  // 2. Home and agent list (demo).
  await step("agents", async () => {
    const ctx = await newPage({ width, theme, demo: true });
    await timed("accueil", meta, () => demoGo(ctx), 2500);
    await check(ctx, { screen: "accueil", ...meta }, { focus: !phone, scroll: true });
    if (phone) {
      await demoGo(ctx);
      await ctx.page.getByRole("button", { name: /^(Fils|Agents)( ·.*)?$/ }).first().click();
      await check(ctx, { screen: "liste-agents", ...meta });
      await ctx.page.keyboard.press("Escape");
    }
    await ctx.context.close();
  });

  // 3. Open an agent, type, send, read the reply, terminal, back.
  await step("fil", async () => {
    const ctx = await newPage({ width, theme, demo: true });
    await demoGo(ctx);
    if (phone) await ctx.page.getByRole("button", { name: /^(Fils|Agents)( ·.*)?$/ }).first().click();
    // On the phone the home stays in the DOM under the Threads screen: target the list.
    const row = phone ? ctx.page.locator('.ny-m-threads [data-thread-id="demo-atlas-checkout"]').first() : ctx.page.getByText("Paiement en un geste").locator("visible=true").first();
    await timed("ouvrir un agent", meta, async () => { await row.click(); await ctx.page.locator('[data-tour="composer"]').first().waitFor({ timeout: 10000 }); }, 1500);
    await check(ctx, { screen: "fil", ...meta }, { focus: !phone });
    const composer = ctx.page.locator('[data-tour="composer"] textarea, [data-tour="composer"] [contenteditable=true]').first();
    await composer.click();
    await composer.fill("Peux-tu résumer l'état du tunnel de paiement Atlas ?");
    await check(ctx, { screen: "fil-ecrire", ...meta });
    await ctx.page.keyboard.press("Enter");
    await ctx.page.waitForFunction((el) => (el.value ?? el.textContent).trim() === "", await composer.elementHandle(), { timeout: COMPOSER_CLEAR_BUDGET_MS }).catch(() => {});
    await check(ctx, { screen: "fil-envoye", ...meta });
    const cleared = await composer.evaluate((el) => (el.value ?? el.textContent).trim() === "");
    if (!cleared) log({ screen: "fil-envoye", ...meta, issue: "Entrée n'envoie pas (texte resté dans la saisie)", file: "" });
    await ctx.page.getByText("Bien reçu. Je m'en occupe").first().waitFor({ timeout: REPLY_BUDGET_MS }).catch(() => {});
    await check(ctx, { screen: "fil-reponse", ...meta });
    const replied = await ctx.page.getByText("Bien reçu. Je m'en occupe").count();
    if (!replied) log({ screen: "fil-reponse", ...meta, issue: "réponse de l'agent non affichée 2,5 s après l'envoi (pas de rafraîchissement sans flux)", file: "" });
    const toggle = ctx.page.locator('[data-tour="view-toggle"]').first();
    if (await toggle.isVisible().catch(() => false)) {
      await toggle.click();
      await check(ctx, { screen: "fil-terminal", ...meta });
      await toggle.click();
    } else log({ screen: "fil", ...meta, issue: "bascule Terminal/Conversation introuvable à cette largeur", file: "" });
    const before = ctx.page.url();
    await ctx.page.goBack();
    await ctx.page.locator(".terminal-page").first().waitFor({ state: "hidden", timeout: BACK_BUDGET_MS }).catch(() => {});
    if (ctx.page.url().startsWith(server.url)) await check(ctx, { screen: "fil-retour", ...meta });
    if (!ctx.page.url().startsWith(server.url)) log({ screen: "fil-retour", ...meta, issue: "retour navigateur sort de Noyau : ouvrir un agent ne crée pas d'entrée d'historique", file: "" });
    // History keeps a sentinel entry at the same URL: check that the thread is closed, not that the URL changed.
    else if (await ctx.page.locator(".terminal-page").first().isVisible().catch(() => false)) log({ screen: "fil-retour", ...meta, issue: `retour navigateur ne quitte pas le fil (${new URL(ctx.page.url()).search})`, file: "" });
    await ctx.context.close();
  });

  // 4. Project files from the thread.
  await step("fichiers", async () => {
    const ctx = await newPage({ width, theme, demo: true });
    await demoGo(ctx, "&session=demo-atlas-checkout");
    await openProjectFiles(ctx.page);
    await ctx.page.locator(".agent-project-files-modal").first().waitFor({ timeout: LOAD_TIMEOUT_MS }).catch(() => {});
    await check(ctx, { screen: "fichiers", ...meta }, { focus: !phone });
    await ctx.page.keyboard.press("Escape");
    await ctx.page.locator(".agent-project-files-modal").first().waitFor({ state: "detached", timeout: ESCAPE_CLOSE_BUDGET_MS }).catch(() => {});
    const stillOpen = await ctx.page.locator(".agent-project-files-modal").count();
    if (stillOpen) log({ screen: "fichiers", ...meta, issue: "Échap ne ferme pas la fenêtre Fichiers", file: "" });
    await ctx.context.close();
  });

  // 5. Quotas.
  await step("quotas", async () => {
    const ctx = await newPage({ width, theme, demo: true });
    await demoGo(ctx);
    const anchor = ctx.page.locator('[data-tour="quotas"]:visible').first();
    if (await anchor.count()) { await anchor.click(); await check(ctx, { screen: "quotas", ...meta }); await ctx.page.keyboard.press("Escape"); }
    else log({ screen: "quotas", ...meta, issue: "accès aux quotas introuvable à cette largeur", file: "" });
    await demoGo(ctx, "&usage=1");
    await check(ctx, { screen: "usage", ...meta });
    await ctx.context.close();
  });

  // 6. Projets, projet ouvert, retour.
  await step("projets", async () => {
    const ctx = await newPage({ width, theme, demo: true });
    await demoGo(ctx, "&view=projects");
    await check(ctx, { screen: "projets", ...meta }, { focus: !phone, scroll: true });
    await ctx.page.locator(".content").getByText("Atlas").first().click();
    await check(ctx, { screen: "projet-atlas", ...meta }, { scroll: true });
    await ctx.page.goBack(); await waitForAnimations(ctx.page);
    if (!ctx.page.url().startsWith(server.url)) log({ screen: "projet-retour", ...meta, issue: "retour navigateur sort de Noyau : ouvrir un projet ne crée pas d'entrée d'historique", file: "" });
    else await check(ctx, { screen: "projet-retour", ...meta });
    await ctx.context.close();
  });

  // 7. Settings: each section.
  await step("reglages", async () => {
    const ctx = await newPage({ width, theme, demo: true });
    await demoGo(ctx, "&view=settings");
    await check(ctx, { screen: "reglages", ...meta }, { focus: !phone });
    const ids = await ctx.page.evaluate(() => [...new Set([...document.querySelectorAll("[data-section]")].map((el) => el.dataset.section))]);
    const sections = ids.length ? ids : ["apparence", "machine", "notifications", "fils", "aide"];
    for (const id of sections) {
      await demoGo(ctx, `&view=settings&section=${id}`);
      if (phone) { const row = ctx.page.locator(`.ny-m-settings-row[data-section="${id}"]`); if (await row.count()) await row.click(); }
      await check(ctx, { screen: `reglages-${id}`, ...meta }, { scroll: true });
    }
    await ctx.context.close();
  });

  // 8. Skills (real server: empty manager, then one skill).
  await step("skills", async () => {
    const ctx = await newPage({ width, theme, token });
    await ctx.page.goto(`${server.url}/?view=skills`);
    await ctx.page.locator(".content").first().waitFor({ timeout: 15000 });
    await ctx.page.locator(".skills-scopes").first().waitFor({ timeout: LOAD_TIMEOUT_MS }).catch(() => {});
    await check(ctx, { screen: "skills", ...meta }, { focus: !phone, scroll: true });
    await ctx.context.close();
  });

  // 9. Guide : visite, centre d'aide.
  await step("guide", async () => {
    const ctx = await newPage({ width, theme, demo: true });
    await seedStorage(ctx.page, { lang: null, remove: ["noyau:guide"] });
    await demoGo(ctx, "&tour=welcome");
    await ctx.page.locator(".ny-tour-bubble").waitFor({ timeout: 8000 });
    await check(ctx, { screen: "guide-etape1", ...meta });
    for (let i = 0; i < 3; i++) await ctx.page.locator(".ny-tour-bubble").getByRole("button", { name: "Suivant" }).click();
    await check(ctx, { screen: "guide-etape4", ...meta });
    await ctx.page.locator(".ny-tour-bubble").getByRole("button", { name: "Passer la visite" }).click();
    const help = ctx.page.locator('[data-tour="help"]:visible').first();
    if (await help.count()) { await help.click(); await check(ctx, { screen: "aide", ...meta }); }
    else log({ screen: "aide", ...meta, issue: "bouton d'aide « ? » invisible à cette largeur", file: "" });
    await ctx.context.close();
  });

  // 10. Agent creation (real server), then streaming terminal.
  await step("creation", async () => {
    const ctx = await newPage({ width, theme, token });
    await ctx.page.goto(server.url);
    await ctx.page.locator(".content").first().waitFor({ timeout: 15000 });
    // The first-login guide can cover the button on first open.
    const skipGuide = ctx.page.getByRole("button", { name: /Passer l.assistant/i });
    await skipGuide.waitFor({ state: "visible", timeout: 3000 }).catch(() => {});
    if (await skipGuide.isVisible().catch(() => false)) await skipGuide.click();
    const button = ctx.page.locator('[data-tour="new-agent"]:visible').first();
    try { await button.click(); } catch (error) {
      await ctx.page.screenshot({ path: path.join(OUT, `creation-clic-echec-${width}-${theme}.png`) });
      throw error;
    }
    await ctx.page.locator('[role="menuitem"][data-new="agent"]:visible, [role="dialog"]:visible').first().waitFor({ timeout: LOAD_TIMEOUT_MS }).catch(() => {});
    await check(ctx, { screen: "creation-menu", ...meta });
    const item = ctx.page.locator('[role="menuitem"][data-new="agent"]:visible').first();
    if (await item.count()) await item.click();
    const dialog = ctx.page.locator("[role=dialog]:visible, .modal:visible").first();
    await dialog.waitFor({ timeout: 8000 });
    await check(ctx, { screen: "creation-agent", ...meta }, { focus: true });
    const name = dialog.locator("input[type=text], input:not([type])").first();
    if (await name.count()) await name.fill("Atlas revue");
    const submit = dialog.getByRole("button", { name: /^(Lancer|Créer|Démarrer)/ }).last();
    await timed("création d'agent", meta, async () => { await submit.click(); await ctx.page.locator(".terminal-page, .xterm").first().waitFor({ timeout: 20000 }); }, 4000);
    await ctx.page.waitForTimeout(CLI_BANNER_MS);
    await check(ctx, { screen: "agent-cree", ...meta });
    const toggle = ctx.page.locator('[data-tour="view-toggle"]').first();
    if (await toggle.isVisible().catch(() => false) && /Terminal/.test(await toggle.innerText())) await toggle.click();
    await waitForAnimations(ctx.page);
    await ctx.page.locator(".xterm").first().click().catch(() => {});
    await ctx.page.keyboard.type("bonjour");
    await ctx.page.keyboard.press("Enter");
    await ctx.page.waitForTimeout(STREAM_MIDPOINT_MS);
    await check(ctx, { screen: "terminal-streaming", ...meta });
    await ctx.page.waitForTimeout(STREAM_END_MS);
    await check(ctx, { screen: "terminal-fin", ...meta });
    await ctx.page.goBack(); await waitForAnimations(ctx.page);
    if (!ctx.page.url().startsWith(server.url)) log({ screen: "terminal-retour", ...meta, issue: "retour navigateur sort de Noyau depuis l'agent créé", file: "" });
    else await check(ctx, { screen: "terminal-retour", ...meta });
    await ctx.context.close();
  });

  // 11. Palette de commandes (bureau).
  if (!phone) await step("palette", async () => {
    const ctx = await newPage({ width, theme, demo: true });
    await demoGo(ctx);
    await ctx.page.keyboard.press("Control+k");
    await ctx.page.locator(".palette-backdrop > *").first().waitFor({ timeout: LOAD_TIMEOUT_MS }).catch(() => {});
    await check(ctx, { screen: "palette", ...meta });
    await ctx.page.keyboard.type("zzzz-rien");
    await check(ctx, { screen: "palette-vide", ...meta });
    await ctx.context.close();
  });
  console.log(`done ${theme} ${width} : ${findings.length} findings`);
}

await browser.close();
await server.stop();
await fs.writeFile(path.join(OUT, "findings.json"), JSON.stringify(findings, null, 1));
console.log(`${findings.length} findings, ${shotCount} screenshots in ${OUT}`);
