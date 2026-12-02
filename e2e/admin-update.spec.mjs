// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import { auditUi } from "./ui-audit.mjs";

// La démo annonce la mineure suivante de la version en cours (src/demo/admin-demo.js).
const CURRENT = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
const [MAJOR, MINOR] = CURRENT.split(".").map(Number);
const NEXT = `${MAJOR}.${MINOR + 1}.0`;

// Administration > Mise à jour (démo) : pastille et bandeau pour l'admin, notes rendues sans HTML, confirmation, progression, jamais pour un membre.
test.use({ serviceWorkers: "block", locale: "fr-FR" });

const prepare = (page, { member = false, theme = "noyau", lang = "fr", latency = 0 } = {}) => page.addInitScript(([asMember, value, language, delay]) => {
  localStorage.setItem("noyau:lang", language); localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:demo-theme", value);
  if (delay) localStorage.setItem("noyau:demo-latency", String(delay));
  window.updateRequests = [];
  // La démo remplace window.fetch : on l'enveloppe pour compter les appels et, pour un membre, retirer le rôle admin.
  let demoFetch = window.fetch;
  const wrapped = async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    if (url.includes("/api/admin/update")) window.updateRequests.push(url);
    const response = await demoFetch(input, init);
    if (!asMember || !/\/api\/(profiles|auth\/session)$/.test(new URL(url, location.href).pathname)) return response;
    const body = await response.json();
    const demote = (profile) => (profile ? { ...profile, primary: false, role: "user" } : profile);
    if (body.profiles) body.profiles = body.profiles.map(demote);
    if (body.profile) body.profile = demote(body.profile);
    return new Response(JSON.stringify(body), { status: response.status, headers: { "content-type": "application/json" } });
  };
  Object.defineProperty(window, "fetch", { configurable: true, get: () => wrapped, set: (value) => { demoFetch = value; } });
}, [member, theme, lang, latency]);

test("admin, bureau : pastille, bandeau, notes de version, mot de passe redemandé, progression puis succès", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepare(page);
  await page.goto("/?demo=1");
  const entry = page.getByRole("button", { name: `Administration · Noyau ${NEXT} disponible` });
  await expect(entry).toBeVisible();
  await expect(entry.locator(".ny-update-pin")).toBeVisible();
  await entry.click();

  const admin = page.locator(".ny-admin");
  const banner = admin.locator(".nyupd-banner");
  await expect(banner).toContainText(`Noyau ${NEXT} disponible`);
  await banner.click();
  const section = admin.locator("#reglages-mise-a-jour");
  await expect(section).toBeInViewport();
  await expect(section).toContainText(`Tu as la ${CURRENT}`);

  const notes = section.locator(".nyupd-notes");
  await expect(notes.getByRole("heading", { name: "Nouveautés" })).toBeVisible();
  await expect(notes.locator("li")).toHaveCount(3);
  await expect(notes).not.toContainText("##");
  const github = section.getByRole("link", { name: "Voir sur GitHub" });
  await expect(github).toHaveAttribute("href", `https://github.com/getnoyau/noyau/releases/tag/v${NEXT}`);
  await expect(github).toHaveAttribute("target", "_blank");
  await expect(github).toHaveAttribute("rel", /noopener/);

  await section.getByRole("button", { name: `Mettre à jour vers ${NEXT}` }).click();
  const confirm = section.getByRole("button", { name: "Confirmer et mettre à jour" });
  await expect(confirm).toBeDisabled();
  await expect(section).toContainText("indisponible une à deux minutes");
  await section.getByLabel("Confirme ton mot de passe").fill("mot-de-passe-demo");
  await confirm.click();

  await expect(section.locator(".nyupd-live")).toHaveText(`Mise à jour vers Noyau ${NEXT} en cours…`);
  await expect(section.locator(".nyupd-steps li")).not.toHaveCount(0);
  await expect(section.getByRole("button", { name: "Vérifier maintenant" })).toBeDisabled();
  await expect(section.getByRole("status")).toContainText(`Noyau ${NEXT} est installé.`, { timeout: 15_000 });
  await expect(section.locator(".nyupd-steps li.done")).toHaveCount(10);
  await expect(section.getByRole("button", { name: "Recharger" })).toBeVisible();
  await expect(section.locator(".nyupd-notes")).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Administration · Noyau ${NEXT} disponible` })).toHaveCount(0);

  const nav = admin.getByRole("navigation", { name: "Sections de l'administration" });
  await nav.getByRole("button", { name: "Journal", exact: true }).click();
  await expect(admin.locator("#reglages-journal")).toContainText(`Noyau mis à jour : ${CURRENT} → ${NEXT}`);
});

test("admin : couper la vérification retire l'annonce, le canal bêta se choisit", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await prepare(page);
  await page.goto("/?demo=1");
  await page.getByRole("button", { name: /^Administration( ·|$)/ }).first().click();
  const nav = page.getByRole("navigation", { name: "Sections de l'administration" });
  await expect(nav.getByRole("img", { name: `Noyau ${NEXT} disponible` })).toBeVisible();
  await nav.getByRole("button", { name: /^Mise à jour/ }).click();
  const section = page.locator("#reglages-mise-a-jour");
  await expect(section).toBeInViewport();
  await section.getByRole("button", { name: "Canal des mises à jour" }).click();
  await page.getByRole("option", { name: "Bêta" }).click();
  await expect(section.getByRole("button", { name: "Canal des mises à jour" })).toHaveText(/Bêta/);
  const toggle = section.getByRole("switch", { name: "Vérifier les nouvelles versions" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(section).toContainText("La vérification des nouvelles versions est coupée.");
  await expect(section.locator(".nyupd-notes")).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Administration · Noyau ${NEXT} disponible` })).toHaveCount(0);
  await expect(nav.getByRole("img", { name: `Noyau ${NEXT} disponible` })).toHaveCount(0);
});

test("admin, téléphone : pastille sur « Plus » et sur la ligne Administration", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepare(page);
  await page.goto("/?demo=1");
  const more = page.getByRole("button", { name: `Plus · Noyau ${NEXT} disponible` });
  await expect(more.locator(".ny-update-pin")).toBeVisible();
  await more.click();
  const row = page.getByRole("dialog", { name: "Plus" }).getByRole("button", { name: /Administration/ });
  await expect(row).toContainText(`Noyau ${NEXT} disponible`);
  await row.click();
  const entry = page.getByRole("button", { name: /^Mise à jour/ });
  await expect(entry.getByRole("img", { name: `Noyau ${NEXT} disponible` })).toBeVisible();
  await entry.click();
  await expect(page.locator("#reglages-mise-a-jour")).toContainText(`Tu as la ${CURRENT}`);
  await expect(page.getByRole("button", { name: `Mettre à jour vers ${NEXT}` })).toBeVisible();
});

test("membre : ni pastille, ni bandeau, aucune requête vers la mise à jour", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepare(page, { member: true });
  await page.goto("/?demo=1");
  await expect(page.locator(".ny-foot-settings").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Administration/ })).toHaveCount(0);
  await expect(page.locator(".ny-update-pin")).toHaveCount(0);
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => window.updateRequests)).toEqual([]);
});

const SHOTS = process.env.NOYAU_UPDATE_SHOTS || "";
for (const [width, theme, lang] of [[1280, "noyau", "fr"], [1280, "light", "en"], [390, "noyau", "fr"], [390, "light", "fr"]]) {
  test(`audit ${width} px, ${theme}, ${lang} : bandeau, section, confirmation`, async ({ page }) => {
    await page.setViewportSize({ width, height: width > 500 ? 900 : 844 });
    await prepare(page, { theme, lang });
    await page.goto("/?demo=1");
    if (width > 500) await page.locator(".ny-foot-admin").click();
    else { await page.locator(".ny-dock button").last().click(); await page.locator(".ny-sheet-row", { hasText: "Admin" }).click(); }
    const admin = page.locator(".ny-admin");
    if (width > 500) {
      await expect(admin.locator(".nyupd-banner")).toBeVisible();
      expect(await auditUi(page, { scope: ".nyupd-banner" })).toEqual([]);
      if (SHOTS) await admin.locator("#reglages-apercu").screenshot({ path: `${SHOTS}/apercu-${width}-${theme}-${lang}.png` });
      await admin.locator(".nyupd-banner").click();
    } else await page.locator(".ny-m-settings-text", { hasText: lang === "en" ? "Update" : "Mise à jour" }).click();
    const section = page.locator("#reglages-mise-a-jour");
    await expect(section.locator(".nyupd-notes")).toBeVisible();
    expect(await auditUi(page, { scope: "#reglages-mise-a-jour" })).toEqual([]);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/section-${width}-${theme}-${lang}.png`, fullPage: width < 500 });
    await section.locator(".nyupd-actions .nyadm-primary").click();
    await expect(section.locator(".nyupd-confirm")).toBeVisible();
    expect(await auditUi(page, { scope: "#reglages-mise-a-jour" })).toEqual([]);
    if (SHOTS) await section.screenshot({ path: `${SHOTS}/confirmation-${width}-${theme}-${lang}.png` });
    await section.locator(".nyupd-confirm input[type=password]").fill("demo");
    await section.locator(".nyupd-confirm button[type=submit]").click();
    await expect(section.locator(".nyupd-steps li.running")).toBeVisible();
    expect(await auditUi(page, { scope: "#reglages-mise-a-jour" })).toEqual([]);
    if (SHOTS) await section.screenshot({ path: `${SHOTS}/progression-${width}-${theme}-${lang}.png` });
    await expect(section.locator(".nyupd-outcome.ok")).toBeVisible({ timeout: 15_000 });
    expect(await auditUi(page, { scope: "#reglages-mise-a-jour" })).toEqual([]);
    if (SHOTS) await section.screenshot({ path: `${SHOTS}/termine-${width}-${theme}-${lang}.png` });
  });
}

test("chargement : squelette pendant la lecture de l'état", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await prepare(page, { latency: 2500 });
  await page.goto("/?demo=1&view=admin");
  const nav = page.getByRole("navigation", { name: "Sections de l'administration" });
  await nav.getByRole("button", { name: /^Mise à jour/ }).click({ timeout: 20_000 });
  const section = page.locator("#reglages-mise-a-jour");
  await expect(section.locator(".nyadm-card").first()).toBeVisible();
  expect(await auditUi(page, { scope: "#reglages-mise-a-jour" })).toEqual([]);
  await expect(section.locator(".nyupd-notes")).toBeVisible({ timeout: 15_000 });
});
