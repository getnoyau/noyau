// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi, slowApi } from "./ui-audit.mjs";

// Administration : audit d'ergonomie de chaque section, bureau et téléphone, sombre et clair, FR et EN.
test.use({ serviceWorkers: "block" });
const SECTIONS = ["apercu", "comptes", "securite", "journal", "moteurs", "ollama", "passerelle", "modules", "exterieur", "stockage"];
const CASES = [
  { width: 1280, theme: "noyau", lang: "fr" },
  { width: 1280, theme: "light", lang: "en" },
  { width: 390, theme: "noyau", lang: "en" },
  { width: 390, theme: "light", lang: "fr" },
];

const open = async (browser, { width, theme, lang }) => {
  const phone = width < 760;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, locale: lang === "en" ? "en-US" : "fr-FR", serviceWorkers: "block" });
  const page = await context.newPage();
  await page.addInitScript(({ theme, lang }) => {
    localStorage.setItem("noyau:lang", lang); localStorage.setItem("noyau:demo", "1");
    localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme);
  }, { theme, lang });
  return { context, page };
};
// Exception : les interrupteurs gardent un dessin de 20 px mais leur zone sensible fait 44 px (::before, design/touch.css).
const IGNORE = [".ny-switch"];
const show = (page, id) => page.evaluate((section) => window.dispatchEvent(new CustomEvent("noyau:admin-section", { detail: section })), id);

for (const item of CASES) {
  test(`audit ${item.width} px, ${item.theme}, ${item.lang} : toutes les sections`, async ({ browser }) => {
    const { context, page } = await open(browser, item);
    await page.goto("/?demo=1&view=admin");
    await page.locator(".ny-admin").waitFor();
    const report = [];
    for (const id of SECTIONS) {
      await show(page, id);
      const section = page.locator(`#reglages-${id}`);
      await expect(section).toBeVisible();
      await expect(section.locator(".nysk")).toHaveCount(0, { timeout: 8000 });
      await page.waitForTimeout(200);
      const issues = await auditUi(page, { scope: `#reglages-${id}`, touchMin: item.width < 760 ? 40 : 36, ignore: IGNORE });
      report.push(...issues.map((line) => `${id} · ${line}`));
    }
    expect(report).toEqual([]);
    await context.close();
  });
}

test("chargement : squelettes aux dimensions du contenu, puis retour sur une section sans rechargement", async ({ browser }) => {
  const { context, page } = await open(browser, { width: 1280, theme: "noyau", lang: "fr" });
  await page.goto("/?demo=1&view=admin");
  await page.locator(".ny-admin").waitFor();
  await show(page, "exterieur");
  await expect(page.locator("#reglages-exterieur .xp-card").first()).toBeVisible();
  await show(page, "apercu");
  await show(page, "exterieur");
  // Section déjà vue : les cartes sont là tout de suite, sans squelette.
  await expect(page.locator("#reglages-exterieur .xp-card").first()).toBeVisible({ timeout: 300 });
  await expect(page.locator("#reglages-exterieur .nysk")).toHaveCount(0);
  await context.close();
});

for (const width of [1280, 390]) {
  test(`chargement ${width} px : squelettes sans alerte, aucun « Chargement… » en texte`, async ({ browser }) => {
    const { context, page } = await open(browser, { width, theme: "noyau", lang: "fr" });
    await slowApi(page, 4000);
    // La démo répond sans passer par le réseau : slowApi ne la ralentit pas, sa latence se règle à part.
    await page.addInitScript(() => localStorage.setItem("noyau:demo-latency", "4000"));
    await page.goto("/?demo=1&view=admin");
    await page.locator(".ny-admin").waitFor({ timeout: 20000 });
    const report = [];
    for (const id of ["apercu", "comptes", "moteurs", "exterieur", "stockage"]) {
      await show(page, id);
      await expect(page.locator(`#reglages-${id}`)).toBeVisible();
      if (id === "apercu" || id === "exterieur") await expect(page.locator(`#reglages-${id}`).locator(".nysk, .nysk-bar").first()).toBeVisible();
      report.push(...(await auditUi(page, { scope: `#reglages-${id}`, touchMin: width < 760 ? 40 : 36, ignore: IGNORE })).map((line) => `${id} · ${line}`));
    }
    expect(report).toEqual([]);
    await context.close();
  });
}
