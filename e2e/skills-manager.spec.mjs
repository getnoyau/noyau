// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi, slowApi } from "./ui-audit.mjs";

// Skills manager on a real isolated server: temporary HOME, so the engine folders are disposable.
const SHOTS = process.env.NOYAU_SHOTS_DIR;
let noyau;
test.describe.configure({ mode: "serial", timeout: 120_000 });

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n" });
  for (const dir of [".claude", ".codex", ".gemini"]) await fs.mkdir(path.join(noyau.directory, dir), { recursive: true });
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  await noyau.login(context);
  await noyau.api(context, "POST", "/api/projects", { name: "Site vitrine", rootPath: noyau.directory });
  await noyau.api(context, "POST", "/api/skills/folders", { action: "add", name: "Mise en ligne" });
  await noyau.api(context, "POST", "/api/skills/global/0", { name: "deploy", description: "Met en ligne le site après les tests.", category: "Mise en ligne" });
  await noyau.api(context, "PUT", "/api/skills/global/0/deploy", { content: "---\nname: deploy\ndescription: Met en ligne le site après les tests.\n---\n\n# Déploiement\n\n1. Lancer `npm test`.\n2. Construire.\n3. **Vérifier** la page d'accueil.\n" });
  await noyau.api(context, "POST", "/api/skills/global/0", { name: "relecture", description: "Relit une PR avant fusion." });
  await noyau.api(context, "POST", `/api/skills/${encodeURIComponent("engine:codex")}/0`, { name: "migrations", description: "Écrit une migration SQL réversible." });
  await context.close();
});
test.afterAll(async () => { await noyau?.stop(); });

async function open(browser, viewport) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport, hasTouch: viewport.width < 760 });
  await noyau.login(context);
  const page = await context.newPage();
  await page.goto(`${noyau.url}/?view=skills`);
  return { context, page };
}
const overflow = (page) => page.evaluate(() => document.scrollingElement.scrollWidth - innerWidth);

test("desktop: sync, edit, rename, trash", async ({ browser }) => {
  const { context, page } = await open(browser, { width: 1280, height: 820 });
  await expect(page.locator(".skills-scopes")).toContainText("Comptes Claude", { timeout: 30_000 }).catch(() => {});
  await expect(page.getByRole("button", { name: /Globaux/ }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".skills-group-toggle", { hasText: "Mise en ligne" })).toBeVisible();

  await page.locator(".skills-item", { hasText: "deploy" }).click();
  await expect(page.locator(".skills-editor-title h2")).toHaveText("deploy");
  const claude = page.locator(".skills-target", { hasText: "Claude" }).first();
  await claude.getByRole("switch").click();
  await expect(claude).toHaveClass(/is-installed/, { timeout: 15_000 });
  const link = path.join(noyau.directory, ".claude", "skills", "deploy");
  expect((await fs.lstat(link)).isSymbolicLink()).toBe(true);
  await page.getByRole("switch", { name: "Activer partout" }).click();
  await expect(page.locator(".skills-target.is-absent")).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/skills-bureau-sync.png` });

  // Description edited in the field: the frontmatter follows, Ctrl+S saves.
  await page.getByLabel("Description").fill("Met en ligne après tests et build.");
  await expect(page.locator(".skills-dirty")).toBeVisible();
  await page.keyboard.press("Control+s");
  await expect(page.locator(".skills-dirty")).toHaveCount(0);
  expect(await fs.readFile(path.join(noyau.directory, "skills", "deploy", "SKILL.md"), "utf8")).toContain("description: Met en ligne après tests et build.");
  await page.getByRole("tab", { name: "Aperçu" }).click();
  await expect(page.locator(".skills-preview strong")).toHaveText("Vérifier");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/skills-bureau-apercu.png` });

  // The link appears in the Claude scope, read-only.
  // Engine scopes are folded under « Moteurs et comptes » by default.
  const advanced = page.locator(".skills-scope-group-toggle");
  if (await advanced.getAttribute("aria-expanded") !== "true") await advanced.click();
  await page.locator(".skills-scope", { hasText: "Claude" }).first().click();
  await page.locator(".skills-item", { hasText: "deploy" }).click();
  await expect(page.locator(".skills-banner")).toContainText("Skill global relié ici");
  await page.getByRole("button", { name: "Ouvrir dans Globaux" }).click();
  await expect(page.locator(".skills-list-head h2")).toHaveText("Globaux");

  // New skill, attached file, rename: the links follow.
  // The top bar has its own « Nouveau » (agent, team, task): aim at the skills page.
  await page.locator("#main-content").getByRole("button", { name: "Nouveau", exact: true }).click();
  await page.getByLabel("Nom du dossier du skill").fill("../evasion");
  await expect(page.getByRole("button", { name: "Créer", exact: true })).toBeDisabled();
  await page.getByLabel("Nom du dossier du skill").fill("changelog");
  await page.getByRole("button", { name: "Créer", exact: true }).click();
  await expect(page.locator(".skills-editor-title h2")).toHaveText("changelog");
  await page.getByRole("tab", { name: /Fichiers/ }).click();
  await page.getByRole("button", { name: "Nouveau fichier" }).click();
  await page.getByLabel("Chemin dans le skill").fill("modeles/entree.md");
  await page.getByRole("button", { name: "Créer", exact: true }).click();
  await page.getByLabel("modeles/entree.md").fill("## Version\n");
  await page.getByRole("button", { name: "Enregistrer le fichier" }).click();
  await expect(page.locator(".skills-toast")).toContainText("Fichier enregistré");
  expect(await fs.readFile(path.join(noyau.directory, "skills", "changelog", "modeles", "entree.md"), "utf8")).toBe("## Version\n");

  await page.locator(".skills-item", { hasText: "deploy" }).click();
  await page.getByRole("button", { name: "Actions du skill" }).click();
  await page.getByRole("menuitem", { name: "Renommer" }).click();
  await page.getByLabel("Nom du dossier du skill").fill("mise-en-ligne");
  await page.getByRole("button", { name: "Renommer", exact: true }).click();
  await expect(page.locator(".skills-editor-title h2")).toHaveText("mise-en-ligne");
  expect((await fs.lstat(path.join(noyau.directory, ".claude", "skills", "mise-en-ligne"))).isSymbolicLink()).toBe(true);
  await expect(fs.lstat(link)).rejects.toThrow();

  // Deletion with confirmation, then restore from the trash.
  await page.getByRole("button", { name: "Actions du skill" }).click();
  await page.getByRole("menuitem", { name: "Supprimer", exact: true }).click();
  await page.getByRole("button", { name: "Mettre à la corbeille" }).click();
  await expect(page.locator(".skills-item", { hasText: "mise-en-ligne" })).toHaveCount(0);
  await page.locator(".skills-scope", { hasText: "Corbeille" }).click();
  await expect(page.locator(".skills-trash-list li")).toHaveCount(1);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/skills-bureau-corbeille.png` });
  await page.getByRole("button", { name: "Restaurer", exact: true }).click();
  await expect(page.locator(".skills-empty")).toContainText("La corbeille est vide");
  expect((await fs.lstat(path.join(noyau.directory, ".claude", "skills", "mise-en-ligne"))).isSymbolicLink()).toBe(true);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await context.close();
});

// Loading: a skeleton shaped like the list, not plain text.
for (const width of [1280, 390]) {
  test(`loading state passes ui-audit at ${width} px`, async ({ browser }) => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height: 820 }, hasTouch: width < 760 });
    await noyau.login(context);
    const page = await context.newPage();
    await slowApi(page, 3000);
    await page.goto(`${noyau.url}/?view=skills`);
    await expect(page.locator(".skills-page-loading")).toBeVisible({ timeout: 30_000 });
    expect(await auditUi(page, { scope: ".skills-page" })).toEqual([]);
    await context.close();
  });
}

// Settings > Skills is a link: it opens the skills manager itself, with no intermediate card page.
for (const width of [1280, 390]) {
  test(`Settings opens the Skills screen directly at ${width} px`, async ({ browser }) => {
    const { context, page } = await open(browser, { width, height: 820 });
    await page.goto(`${noyau.url}/?view=settings`);
    await page.getByRole("button", { name: /^Skills\b/ }).click({ timeout: 30_000 });
    await expect(page.locator(".skills-page")).toBeVisible();
    await expect(page.locator("#reglages-skills")).toHaveCount(0);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/skills-from-settings-${width}.png` });
    await page.getByRole("button", { name: "Retour aux Réglages" }).first().click();
    await expect(page.locator(".skills-page")).toHaveCount(0);
    expect(new URL(page.url()).searchParams.get("view")).toBe("settings");
    if (width < 760) await expect(page.locator(".ny-m-settings-list")).toBeVisible();
    await context.close();
  });
}

for (const width of [375, 390]) {
  test(`phone ${width} px: scopes → list → editor`, async ({ browser }) => {
    const { context, page } = await open(browser, { width, height: 780 });
    const scope = page.locator(".skills-scope", { hasText: "Globaux" });
    await expect(scope).toBeVisible({ timeout: 30_000 });
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/skills-tel-${width}-portees.png` });
    await scope.tap();
    await expect(page.locator(".skills-list-head h2")).toHaveText("Globaux");
    await expect(page.locator(".skills-sidebar")).toHaveCount(0);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/skills-tel-${width}-liste.png` });
    await page.locator(".skills-item", { hasText: "relecture" }).tap();
    await expect(page.locator(".skills-editor-title h2")).toHaveText("relecture");
    await expect(page.locator(".skills-list")).toHaveCount(0);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    const touch = await page.getByRole("button", { name: "Retour à la liste" }).boundingBox();
    expect(touch.height).toBeGreaterThanOrEqual(40);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/skills-tel-${width}-editeur.png` });
    await page.getByRole("button", { name: "Retour à la liste" }).tap();
    await page.getByRole("button", { name: "Retour aux portées" }).tap();
    await page.locator(".skills-scope-group-toggle").tap();
    await page.locator(".skills-scope", { hasText: "Codex" }).tap();
    await expect(page.locator(".skills-item", { hasText: "migrations" })).toBeVisible();
    await context.close();
  });
}

test("desktop: back through the header, Escape and the browser", async ({ browser }) => {
  const { context, page } = await open(browser, { width: 1280, height: 820 });
  // Arrived from Settings: back returns there.
  await page.goto(`${noyau.url}/?view=settings`);
  await page.getByRole("button", { name: "Skills", exact: true }).click({ timeout: 30_000 });
  await expect(page.locator(".skills-item", { hasText: "relecture" })).toBeVisible({ timeout: 30_000 });
  const back = page.getByRole("button", { name: "Retour aux Réglages" });
  await expect(back).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/skills-bureau-retour.png` });

  // Escape: open skill → closed, then Escape again → Settings.
  await page.locator(".skills-item", { hasText: "relecture" }).click();
  await expect(page.locator(".skills-editor-title h2")).toHaveText("relecture");
  await page.locator(".skills-editor-title h2").click();
  await page.keyboard.press("Escape");
  await expect(page.locator(".skills-editor-title")).toHaveCount(0);
  await expect(page.locator(".skills-page")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".skills-page")).toHaveCount(0);
  await expect(page.locator(".ny-settings")).toBeVisible();
  expect(new URL(page.url()).searchParams.get("view")).toBe("settings");

  // Browser back button: same order.
  await page.getByRole("button", { name: "Skills", exact: true }).click();
  await page.locator(".skills-item", { hasText: "relecture" }).click();
  await expect(page.locator(".skills-editor-title h2")).toHaveText("relecture");
  await page.goBack();
  await expect(page.locator(".skills-editor-title")).toHaveCount(0);
  await page.goBack();
  await expect(page.locator(".ny-settings")).toBeVisible();

  // Header: leaves directly, even with a skill open; an unsaved change is confirmed.
  await page.getByRole("button", { name: "Skills", exact: true }).click();
  await page.locator(".skills-item", { hasText: "relecture" }).click();
  await page.getByLabel("Description").fill("Brouillon");
  await back.click();
  await expect(page.getByRole("dialog", { name: "Abandonner les modifications ?" })).toBeVisible();
  await page.getByRole("button", { name: "Annuler" }).click();
  await expect(page.getByLabel("Description")).toHaveValue("Brouillon");
  await page.goBack();
  await page.getByRole("button", { name: "Abandonner", exact: true }).click();
  await expect(page.locator(".skills-editor-title")).toHaveCount(0);
  await back.click();
  await expect(page.locator(".ny-settings")).toBeVisible();
  await context.close();
});

test("phone: browser back and Back button go up the stack", async ({ browser }) => {
  const { context, page } = await open(browser, { width: 390, height: 780 });
  await page.locator(".skills-scope", { hasText: "Globaux" }).tap({ timeout: 30_000 });
  await page.locator(".skills-item", { hasText: "relecture" }).tap();
  await expect(page.locator(".skills-editor-title h2")).toHaveText("relecture");
  await page.goBack();
  await expect(page.locator(".skills-list-head h2")).toHaveText("Globaux");
  await page.goBack();
  await page.locator(".skills-scope-group-toggle").tap();
  await expect(page.locator(".skills-scope", { hasText: "Codex" })).toBeVisible();
  await page.locator(".skills-scope", { hasText: "Codex" }).tap();
  await expect(page.locator(".skills-item", { hasText: "migrations" })).toBeVisible();
  await page.getByRole("button", { name: "Retour aux portées" }).tap();
  const exit = page.getByRole("button", { name: "Retour aux Réglages" });
  expect((await exit.boundingBox()).height).toBeGreaterThanOrEqual(40);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/skills-tel-retour.png` });
  await exit.tap();
  await expect(page.locator(".skills-page")).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get("view")).toBe("settings");
  await context.close();
});

test("empty scope: create or import, readable menu", async ({ browser }) => {
  // A still-empty scope offers to create or import, without the import menu overlapping.
  const root = path.join(noyau.directory, "projet-vide");
  await fs.mkdir(root, { recursive: true });
  const { context, page } = await open(browser, { width: 1440, height: 900 });
  await noyau.api(context, "POST", "/api/projects", { name: "Projet vide", rootPath: root });
  await page.reload();
  await page.locator(".skills-scope", { hasText: "Projet vide" }).click({ timeout: 30_000 });
  const empty = page.locator(".skills-empty");
  await expect(empty.getByRole("button", { name: "Créer un skill" })).toBeVisible();
  await expect(empty.getByRole("button", { name: "Importer un zip" })).toBeVisible();
  expect(await page.locator(".skills-scope").first().evaluate((node) => getComputedStyle(node).fontSize)).toBe("13px");
  await page.getByRole("button", { name: "Importer ou ranger" }).click();
  const item = page.getByRole("menuitem", { name: "Nouveau dossier de rangement" });
  const box = await item.boundingBox();
  expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest("[role=menuitem]")?.textContent, [box.x + box.width / 2, box.y + box.height / 2])).toBe("Nouveau dossier de rangement");
  expect(box.height).toBeLessThan(40);
  await context.close();
});

test("engines and accounts: logos at their size, centered", async ({ browser }) => {
  const { context, page } = await open(browser, { width: 1280, height: 820 });
  await expect(page.getByRole("button", { name: /Globaux/ }).first()).toBeVisible({ timeout: 30_000 });
  const toggle = page.locator(".skills-scopes").getByRole("button", { name: /Moteurs et comptes/ }).first();
  if (await toggle.count()) await toggle.click();
  const icons = page.locator(".skills-scope-icon.brand");
  await expect(icons.first()).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/skills-engines.png` });
  for (const icon of await icons.all()) {
    const [box, svg] = await Promise.all([icon.boundingBox(), icon.locator("svg").boundingBox()]);
    expect(svg.width).toBeGreaterThanOrEqual(12);
    expect(Math.abs(svg.x + svg.width / 2 - (box.x + box.width / 2))).toBeLessThan(1.5);
    expect(Math.abs(svg.y + svg.height / 2 - (box.y + box.height / 2))).toBeLessThan(1.5);
  }
  await context.close();
});
