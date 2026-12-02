// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// Recette du guide : onglets entiers, dossier du projet expliqué, projet créé présélectionné, pas d'accueil fugace, titres d'abonnements.
test.use({ serviceWorkers: "block" });
const CASES = [
  { width: 1280, height: 900, theme: "noyau", lang: "fr" },
  { width: 1032, height: 1376, theme: "light", lang: "en" },
  { width: 768, height: 1024, theme: "light", lang: "fr" },
  { width: 390, height: 844, theme: "noyau", lang: "fr" },
  { width: 390, height: 844, theme: "light", lang: "en" },
];

const open = async (browser, { width, height, theme, lang }, url) => {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: width < 760, hasTouch: width < 1200, locale: lang === "en" ? "en-US" : "fr-FR", serviceWorkers: "block" });
  const page = await context.newPage();
  await page.addInitScript(({ theme, lang }) => {
    localStorage.setItem("noyau:lang", lang); localStorage.setItem("noyau:demo", "1");
    localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme);
    localStorage.setItem("noyau:guide", JSON.stringify({ tourDone: true, tourSeen: true }));
    // Note tout passage de l'accueil, même d'une seule image.
    window.homeSeen = false;
    new MutationObserver(() => { if (document.querySelector("[class*='dashboard']")) window.homeSeen = true; }).observe(document, { childList: true, subtree: true });
  }, { theme, lang });
  await page.goto(url);
  return { context, page };
};

// Exception : .ny-guide-sr est un texte pour lecteur d'écran, volontairement réduit à 1 px.
const IGNORE = [".ny-guide-sr"];

for (const item of CASES) {
  test(`guide ${item.width} px, ${item.theme}, ${item.lang} : onglets entiers, étapes sans alerte`, async ({ browser }) => {
    const { context, page } = await open(browser, item, "/?demo=1&view=setup");
    const tabs = page.locator(".setup-progress button");
    await expect(tabs).toHaveCount(7);
    // Les sept étapes tiennent dans la largeur, sans défilement.
    expect(await page.locator(".setup-progress").evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    if (item.width >= 760) {
      // Aucun libellé d'étape coupé ni tronqué.
      const cut = await tabs.evaluateAll((nodes) => nodes.filter((node) => {
        const label = node.querySelector("span");
        return label.scrollWidth > label.clientWidth + 1 || node.scrollWidth > node.clientWidth + 1;
      }).map((node) => node.textContent));
      expect(cut).toEqual([]);
    }
    for (const index of [0, 1, 2, 3, 4, 5, 6]) {
      await tabs.nth(index).click();
      await page.waitForTimeout(150);
      // Pied collant au téléphone : audit en bas de l'étape, là où il ne recouvre plus le contenu.
      await page.evaluate(() => { for (let node = document.querySelector(".setup-guide"); node; node = node.parentElement) node.scrollTop = node.scrollHeight; });
      expect(await auditUi(page, { scope: ".setup-guide", touchMin: item.width < 760 ? 40 : 24, ignore: IGNORE })).toEqual([]);
    }
    // Comptes : même disposition titre / badges pour chaque moteur, Claude comme Codex.
    await tabs.nth(2).click();
    await expect(page.locator(".setup-engine header").nth(1)).toBeVisible();
    const badges = await page.locator(".setup-body > .setup-engines > .setup-engine header").evaluateAll((nodes) => nodes.map((node) => {
      const title = node.querySelector("strong").getBoundingClientRect();
      const badge = node.querySelector("strong ~ *")?.getBoundingClientRect();
      return badge ? badge.top >= title.bottom - 1 : true;
    }));
    expect(badges.length).toBeGreaterThan(1);
    expect(new Set(badges).size).toBe(1);
    await context.close();
  });
}

test("premier lancement : l'assistant s'ouvre sans montrer l'accueil, même une image", async ({ browser }) => {
  const { context, page } = await open(browser, CASES[0], "/?demo=1&setup=first");
  await expect(page.locator(".setup-guide")).toBeVisible();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.homeSeen)).toBe(false);
  await context.close();
});

test("témoin : installation terminée, l'accueil s'affiche (le détecteur fonctionne)", async ({ browser }) => {
  const { context, page } = await open(browser, CASES[0], "/?demo=1");
  await expect.poll(() => page.evaluate(() => window.homeSeen)).toBe(true);
  await context.close();
});

for (const item of [CASES[0], CASES[3]]) {
  test(`guide ${item.width} px : le projet créé est expliqué puis présélectionné pour le premier agent`, async ({ browser }) => {
    const { context, page } = await open(browser, item, "/?demo=1&setup=first");
    await page.locator(".setup-progress button").nth(4).click();
    await page.getByRole("button", { name: "Créer un autre projet" }).click();

    const modal = page.getByRole("heading", { name: "Créer un projet" });
    await expect(modal).toBeVisible();
    await page.getByLabel("Nom").fill("Orbit Labs");
    const folder = page.locator("#project-folder");
    await expect(folder).toHaveAttribute("placeholder", "~/projects/orbit-labs");
    await expect(page.locator(".project-folder-hint")).toContainText("Vide : Noyau crée ~/projects/orbit-labs au premier agent.");
    expect(await auditUi(page, { scope: ".project-modal", touchMin: item.width < 760 ? 40 : 24, ignore: IGNORE })).toEqual([]);
    await folder.fill("orbit");
    await expect(page.locator(".project-folder-hint")).toContainText("Un nom simple est placé dans ton dossier projets");
    await folder.fill("");
    await page.getByRole("button", { name: "Créer le projet" }).click();
    await expect(modal).toHaveCount(0);

    await expect(page.getByText("Projet « Orbit Labs » créé.")).toBeVisible();
    await expect(page.locator(".setup-done-list code").first()).toHaveText("~/projects/orbit-labs");
    await page.locator(".setup-progress button").nth(6).click();
    // La démo a déjà des agents : la phrase nomme quand même le projet du prochain.
    await expect(page.getByText("Le prochain partira dans le projet « Orbit Labs ».", { exact: false })).toBeVisible();
    await page.getByRole("button", { name: "Lancer un agent" }).click();
    const select = page.locator("select#project");
    await expect(select).toBeVisible();
    expect(await select.evaluate((node) => node.selectedOptions[0]?.textContent)).toContain("Orbit Labs");
    await context.close();
  });
}

test("aucun projet : le guide dit où le dossier sera créé", async ({ browser }) => {
  const { context, page } = await open(browser, CASES[0], "/?demo=empty&setup=first");
  await page.locator(".setup-progress button").nth(4).click();
  await expect(page.getByText("Il suffit d'un nom. Noyau crée alors un dossier vide à ce nom dans ~/projects", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Créer mon premier projet" })).toBeVisible();
  await context.close();
});

test("Comptes et moteurs : titres d'abonnements à la taille du texte courant", async ({ browser }) => {
  const { context, page } = await open(browser, CASES[0], "/?demo=1&view=settings&section=moteurs");
  const titles = page.locator(".nysub-item b, .nysub-mode b");
  await expect(titles.first()).toBeVisible();
  const sizes = await titles.evaluateAll((nodes) => [...new Set(nodes.map((node) => getComputedStyle(node).fontSize))]);
  expect(sizes).toEqual(["14px"]);
  await context.close();
});

for (const item of [CASES[0], CASES[1], CASES[4]]) {
  test(`Comptes et moteurs ${item.width} px, ${item.theme} : abonnements et champs de comptes sans alerte`, async ({ browser }) => {
    const { context, page } = await open(browser, item, "/?demo=1&view=settings&section=moteurs");
    await expect(page.locator(".nysub-item").first()).toBeVisible();
    // Les cartes de bascule s'alignent sur les abonnements, sans décalage hérité d'une vieille règle téléphone.
    const left = (selector) => page.locator(selector).first().evaluate((node) => Math.round(node.getBoundingClientRect().left));
    expect(Math.abs((await left(".nysub-mode")) - (await left(".nysub-item")))).toBeLessThanOrEqual(2);
    // Exception : les interrupteurs gardent un dessin de 20 px, leur zone sensible fait 44 px (::before, design/touch.css).
    expect(await auditUi(page, { scope: "#abonnements", touchMin: item.width < 760 ? 40 : 24, ignore: [".ny-switch"] })).toEqual([]);
    await context.close();
  });
}
