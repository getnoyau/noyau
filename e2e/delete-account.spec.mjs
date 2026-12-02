// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// Réglages > Mon compte : « Supprimer mon compte » (App Store 5.1.1(v)), en démo, bureau et téléphone, thème sombre et clair.
test.use({ serviceWorkers: "block", locale: "fr-FR" });
test.setTimeout(90_000);

const CAPTURE = process.env.DELETE_ACCOUNT_CAPTURE || "";
const prepare = (page, theme, lang) => page.addInitScript(([value, language]) => {
  localStorage.setItem("noyau:lang", language); localStorage.setItem("noyau:demo", "1");
  localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:demo-theme", value);
}, [theme, lang]);

for (const [width, theme, lang] of [[1280, "noyau", "fr"], [1280, "light", "fr"], [390, "light", "fr"], [390, "noyau", "en"]]) {
  test(`${width} px, ${theme}, ${lang} : ligne, confirmation, retour à la connexion`, async ({ browser }) => {
    const phone = width < 720;
    const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, locale: lang === "en" ? "en-US" : "fr-FR", serviceWorkers: "block" });
    const page = await context.newPage();
    await prepare(page, theme, lang);
    await page.goto("/?demo=1&view=settings&section=compte");
    const account = page.locator("#reglages-compte");
    const head = account.locator(".nydel-head");
    const exportRow = account.locator(".nyexp-row");
    await exportRow.scrollIntoViewIfNeeded();
    const download = page.waitForEvent("download");
    await exportRow.getByRole("button", { name: lang === "en" ? "Export" : "Exporter" }).click();
    expect((await download).suggestedFilename()).toMatch(/^noyau-export-\d{4}-\d{2}-\d{2}\.json$/);
    await expect(exportRow.getByRole("status")).toHaveText(lang === "en" ? "Export ready." : "Export prêt.");
    await head.scrollIntoViewIfNeeded();
    await expect(head).toContainText(lang === "en" ? "Delete my account" : "Supprimer mon compte");
    expect(await auditUi(page, { scope: "#reglages-compte" })).toEqual([]);
    await head.getByRole("button", { name: lang === "en" ? "Delete…" : "Supprimer…" }).click();
    const confirm = account.locator(".nydel-confirm");
    await expect(confirm).toContainText(lang === "en" ? "Demo: no real data" : "Démo : aucune donnée réelle");
    await confirm.evaluate((node) => node.scrollIntoView({ block: "center" }));
    expect(await auditUi(page, { scope: "#reglages-compte" })).toEqual([]);
    if (CAPTURE) await page.screenshot({ path: `${CAPTURE}/suppression-compte-${width}-${theme}-${lang}.png` });
    await confirm.getByRole("button", { name: lang === "en" ? "Cancel" : "Annuler" }).click();
    await expect(confirm).toHaveCount(0);
    await head.getByRole("button", { name: lang === "en" ? "Delete…" : "Supprimer…" }).click();
    await confirm.getByRole("button", { name: lang === "en" ? "Delete permanently" : "Supprimer définitivement" }).click();
    await expect(page.locator("#reglages-compte")).toHaveCount(0);
    await context.close();
  });
}
