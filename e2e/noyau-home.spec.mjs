// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

const sizes = [[1280, 900], [390, 844]];
for (const theme of ["dark", "light"]) test(`Noyau Connect admin : appairer, en ligne, couper, désappairer (${theme})`, async ({ page }) => {
  await page.emulateMedia({ colorScheme: theme });
  // Thème posé avant le rendu : sinon l'audit mesure les couleurs en pleine transition.
  await page.addInitScript((value) => { document.documentElement.dataset.theme = value === "light" ? "light" : "noyau"; }, theme);
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height }); await page.goto("/e2e/noyau-home.html?view=panel");
    const panel = page.locator("#noyau-home");
    await expect(panel.getByRole("button", { name: "Appairer avec Noyau Connect" })).toBeVisible();
    expect(await auditUi(page, { scope: "#noyau-home" })).toEqual([]);
    await panel.getByRole("button", { name: "Appairer avec Noyau Connect" }).click();
    await expect(panel.getByLabel("Code d'appairage")).toHaveText("K7QM-4XPA");
    await expect(panel.getByText("3F9A-1C22-77B0-E4D1")).toBeVisible();
    await expect(panel.getByRole("img", { name: /relay\.getnoyau\.com\/pair\?code=K7QM-4XPA/ })).toBeVisible();
    expect(await auditUi(page, { scope: "#noyau-home" })).toEqual([]);
    await expect(page.locator("body")).toHaveJSProperty("scrollWidth", width);
    await page.evaluate(() => window.approvePairing());
    await expect(panel.getByRole("status")).toHaveText("En ligne", { timeout: 8000 });
    await expect(panel.getByText("https://n4k2p9q7r1.noyau-home.example")).toBeVisible();
    await expect(panel.getByRole("img", { name: /#nh-key=Q{43}/ })).toBeVisible();
    await expect(panel.getByText(/Via le navigateur, le relais peut techniquement lire le trafic ; l'application chiffre de bout en bout/)).toBeVisible();
    expect(await auditUi(page, { scope: "#noyau-home" })).toEqual([]);
    await panel.getByRole("button", { name: "Couper l'accès" }).click();
    await expect(panel.getByRole("status")).toHaveText("Coupé");
    await panel.getByRole("button", { name: "Désappairer" }).click();
    await panel.getByRole("button", { name: "Confirmer le désappairage" }).click();
    await expect(panel.getByRole("button", { name: "Appairer avec Noyau Connect" })).toBeVisible();
  }
});

test("app : trouver mon instance via Noyau Connect puis s'y connecter", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/e2e/noyau-home.html?view=app");
  await page.getByRole("button", { name: /Trouver mon instance avec Noyau Connect/ }).click();
  await page.getByLabel("Adresse e-mail du compte Noyau Connect").fill("alice@example.com");
  await page.getByRole("button", { name: "Recevoir un code" }).click();
  await page.getByLabel("Code à 6 chiffres reçu par e-mail").fill("000000"); await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("alert")).toContainText("Code incorrect");
  await page.getByLabel("Code à 6 chiffres reçu par e-mail").fill("123456"); await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByText("alice@example.com · Abonnement actif")).toBeVisible();
  const items = page.locator(".nhf-list strong"); await expect(items).toHaveText(["Maison", "Bureau"]);
  await expect(page.getByRole("button", { name: "Gérer mon compte" })).toBeVisible();
  expect(await auditUi(page, { scope: ".native-welcome" })).toEqual([]);
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);
  await page.getByRole("button", { name: /Maison/ }).click();
  await expect(page.getByText("nm4150n0002.noyau-home.example")).toBeVisible(); await expect(page.getByText("Noyau est accessible")).toBeVisible();
});

for (const theme of ["dark", "light"]) test(`app des stores : abonnement par carte sans prix ni lien de paiement, export et suppression du compte dans l'app (${theme})`, async ({ page }) => {
  await page.emulateMedia({ colorScheme: theme });
  await page.addInitScript((value) => { document.documentElement.dataset.theme = value === "light" ? "light" : "noyau"; }, theme);
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/e2e/noyau-home.html?view=app&store=1");
  await page.getByRole("button", { name: /Trouver mon instance avec Noyau Connect/ }).click();
  await page.getByLabel("Adresse e-mail du compte Noyau Connect").fill("alice@example.com"); await page.getByRole("button", { name: "Recevoir un code" }).click();
  await page.getByLabel("Code à 6 chiffres reçu par e-mail").fill("123456"); await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByText("Abonnement actif")).toBeVisible();
  await expect(page.getByRole("button", { name: "Gérer mon compte" })).toHaveCount(0);
  await expect(page.locator(".native-welcome")).not.toContainText("€");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exporter mes données" }).click();
  expect((await download).suggestedFilename()).toMatch(/^noyau-home-export-\d{4}-\d{2}-\d{2}\.json$/);
  await expect(page.getByRole("status").filter({ hasText: "Export prêt." })).toBeVisible();
  await page.getByRole("button", { name: "Supprimer mon compte Noyau Connect" }).click();
  const confirm = page.getByRole("group", { name: "Supprimer le compte Noyau Connect ?" });
  await expect(confirm).toContainText("Tes machines sont désappairées");
  await expect(confirm).toContainText("Ton abonnement par carte est résilié automatiquement.");
  expect(await auditUi(page, { scope: ".nhf" })).toEqual([]);
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);
  await confirm.getByRole("button", { name: "Annuler" }).click();
  await expect(confirm).toHaveCount(0);
  expect(await page.evaluate(() => window.__homeDeleted)).toBeUndefined();
  await page.getByRole("button", { name: "Supprimer mon compte Noyau Connect" }).click();
  await confirm.getByRole("button", { name: "Supprimer définitivement" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Compte Noyau Connect supprimé." })).toBeVisible();
  await expect(page.getByLabel("Adresse e-mail du compte Noyau Connect")).toBeVisible();
  expect(await page.evaluate(() => window.__homeDeleted)).toBe(true);
});

for (const theme of ["dark", "light"]) test(`app des stores : abonnement par achat intégré, restauration, liens légaux (${theme})`, async ({ page }) => {
  await page.emulateMedia({ colorScheme: theme });
  await page.addInitScript((value) => { document.documentElement.dataset.theme = value === "light" ? "light" : "noyau"; }, theme);
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/e2e/noyau-home.html?view=app&store=1&iap=1");
  await page.getByRole("button", { name: /Trouver mon instance avec Noyau Connect/ }).click();
  await page.getByLabel("Adresse e-mail du compte Noyau Connect").fill("alice@example.com"); await page.getByRole("button", { name: "Recevoir un code" }).click();
  await page.getByLabel("Code à 6 chiffres reçu par e-mail").fill("123456"); await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByText("Abonnement inactif")).toBeVisible();
  await expect(page.getByRole("button", { name: /Mensuel.*14 jours gratuits, puis 7,49 € \/ mois/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Annuel.*75,00 €/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Annuel.*gratuits/ })).toHaveCount(0);
  expect(await auditUi(page, { scope: ".nhf" })).toEqual([]);
  await expect(page.locator("body")).toHaveJSProperty("scrollWidth", 390);
  await page.getByRole("button", { name: "Restaurer les achats" }).click();
  await expect(page.getByRole("alert")).toHaveText("Aucun abonnement à restaurer sur ce compte store.");
  await page.getByRole("button", { name: "Conditions d'utilisation" }).click();
  await expect(page).toHaveTitle("https://getnoyau.com/terms");
  await page.getByRole("button", { name: /Annuel/ }).click();
  await expect(page.getByText("Abonnement actif")).toBeVisible();
  expect(await page.evaluate(() => window.__purchased)).toBe("yearly");
  await expect(page.getByRole("button", { name: /Mensuel/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Gérer l'abonnement" }).click();
  await expect(page).toHaveTitle("https://apps.apple.com/account/subscriptions");
  await page.getByRole("button", { name: "Supprimer mon compte Noyau Connect" }).click();
  const confirm = page.getByRole("group", { name: "Supprimer le compte Noyau Connect ?" });
  await expect(confirm).toContainText("résilie-le aussi dans les réglages de l'App Store");
  expect(await auditUi(page, { scope: ".nhf" })).toEqual([]);
});

test("Noyau Connect admin : chargement en squelette, captures", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addInitScript(() => { window.__slowNoyauHome = true; });
  await page.goto("/e2e/noyau-home.html?view=panel");
  await expect(page.locator("#noyau-home, .xp-detail.nh")).toBeVisible();
  if (process.env.NH_SHOTS) for (const [width, height] of [[1280, 900], [390, 844]]) {
    await page.setViewportSize({ width, height }); await page.goto("/e2e/noyau-home.html?view=panel");
    await page.getByRole("button", { name: "Appairer avec Noyau Connect" }).click(); await expect(page.getByLabel("Code d'appairage")).toBeVisible();
    await page.screenshot({ path: `${process.env.NH_SHOTS}/nh-pairing-${width}.png` });
    await page.evaluate(() => window.approvePairing()); await expect(page.getByText("En ligne")).toBeVisible({ timeout: 8000 });
    await page.screenshot({ path: `${process.env.NH_SHOTS}/nh-online-${width}.png` });
    await page.goto("/e2e/noyau-home.html?view=app&store=1"); await page.getByRole("button", { name: /Trouver mon instance/ }).click();
    await page.screenshot({ path: `${process.env.NH_SHOTS}/nh-app-email-${width}.png` });
  }
  expect(await auditUi(page, { scope: ".native-welcome, #noyau-home, .xp" })).toEqual([]);
});

for (const theme of ["dark", "light"]) test(`app : état du chiffrement de bout en bout avec une machine Noyau Connect (${theme})`, async ({ page }) => {
  await page.emulateMedia({ colorScheme: theme });
  await page.addInitScript((value) => { document.documentElement.dataset.theme = value === "light" ? "light" : "noyau"; }, theme);
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height }); await page.goto("/e2e/noyau-home.html?view=app&server=https://maison.home.getnoyau.com");
    const status = page.locator(".nh-e2e-status");
    await expect(status).toHaveAttribute("data-state", "pending");
    await expect(page.getByText("Noyau est accessible")).toBeVisible();
    await page.waitForTimeout(300); // the "Se connecter" button fades to its accent color once the probe succeeds
    await page.evaluate(() => window.homeE2e({ status: "e2e", fingerprint: "ABCD EF01 2345 6789 ABCD EF01 2345 6789" }));
    await expect(status).toContainText("Chiffré de bout en bout"); await expect(status).toContainText("ABCD EF01 2345 6789");
    expect(await auditUi(page, { scope: ".native-welcome" })).toEqual([]);
    await page.evaluate(() => window.homeE2e({ status: "error", code: "key-mismatch", presentedKey: "A".repeat(43) }));
    const trust = page.getByRole("button", { name: "Faire confiance à la nouvelle clé" });
    await expect(trust).toBeDisabled();
    await expect(status).toContainText("Nouvelle empreinte présentée");
    const shown = (await status.locator("code").last().textContent()).replace(/\s/g, "");
    await page.getByLabel("Début de l'empreinte de la machine").fill("0000 0000");
    await expect(trust).toBeDisabled();
    expect(await auditUi(page, { scope: ".native-welcome" })).toEqual([]);
    if (process.env.NH_SHOTS) await page.screenshot({ path: `${process.env.NH_SHOTS}/nh-newkey-${theme}-${width}.png` });
    await page.getByLabel("Début de l'empreinte de la machine").fill(shown.slice(0, 8).toLowerCase());
    await expect(trust).toBeEnabled();
    await page.evaluate(() => window.homeE2e({ status: "error", code: "unavailable" }));
    await expect(page.getByRole("button", { name: "Continuer sans chiffrement pendant 24 h" })).toBeVisible();
    expect(await auditUi(page, { scope: ".native-welcome" })).toEqual([]);
    await page.getByRole("button", { name: "Continuer sans chiffrement pendant 24 h" }).click();
    await expect(status).toHaveAttribute("data-state", "plain");
    await expect(status).toContainText("Noyau Connect peut techniquement lire le trafic");
    expect(await auditUi(page, { scope: ".native-welcome" })).toEqual([]);
    await expect(page.locator("body")).toHaveJSProperty("scrollWidth", width);
    await page.getByRole("button", { name: "Réessayer le chiffrement de bout en bout" }).click();
    await expect(status).not.toHaveAttribute("data-state", "plain");
    await page.evaluate(() => localStorage.clear());
  }
});

test("app : une machine ordinaire n'affiche pas l'état Noyau Connect", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/e2e/noyau-home.html?view=app&server=https://192.168.1.20:4242");
  await expect(page.getByText("Noyau est accessible")).toBeVisible();
  await expect(page.locator(".nh-e2e-status")).toHaveCount(0);
});
