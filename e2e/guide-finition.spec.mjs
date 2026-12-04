// SPDX-License-Identifier: AGPL-3.0-only
import { waitForAnimations } from "./helpers/settle.mjs";
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// Observe the wizard long enough to catch a delayed home flash.
const HOME_FLASH_WINDOW_MS = 500;

// Guide acceptance: whole tabs, project folder explained, created project preselected, no flash of home, subscription titles.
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
    // Records any passage through home, even a single frame.
    window.homeSeen = false;
    new MutationObserver(() => { if (document.querySelector("[class*='dashboard']")) window.homeSeen = true; }).observe(document, { childList: true, subtree: true });
  }, { theme, lang });
  await page.goto(url);
  return { context, page };
};

// Exception: .ny-guide-sr is screen-reader text, deliberately reduced to 1 px.
const IGNORE = [".ny-guide-sr"];

for (const item of CASES) {
  test(`guide ${item.width} px, ${item.theme}, ${item.lang}: whole tabs, steps without alert`, async ({ browser }) => {
    const { context, page } = await open(browser, item, "/?demo=1&view=setup");
    const tabs = page.locator(".setup-progress button");
    await expect(tabs).toHaveCount(7);
    // The seven steps fit the width, without scrolling.
    expect(await page.locator(".setup-progress").evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    if (item.width >= 760) {
      // No step label cut or truncated.
      const cut = await tabs.evaluateAll((nodes) => nodes.filter((node) => {
        const label = node.querySelector("span");
        return label.scrollWidth > label.clientWidth + 1 || node.scrollWidth > node.clientWidth + 1;
      }).map((node) => node.textContent));
      expect(cut).toEqual([]);
    }
    for (const index of [0, 1, 2, 3, 4, 5, 6]) {
      await tabs.nth(index).click();
      await waitForAnimations(page);
      // Sticky footer on a phone: audit at the bottom of the step, where it no longer covers the content.
      await page.evaluate(() => { for (let node = document.querySelector(".setup-guide"); node; node = node.parentElement) node.scrollTop = node.scrollHeight; });
      expect(await auditUi(page, { scope: ".setup-guide", touchMin: item.width < 760 ? 40 : 24, ignore: IGNORE })).toEqual([]);
    }
    // Accounts: same title / badges layout for each engine, Claude as well as Codex.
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

test("first launch: the wizard opens without showing home, even for a frame", async ({ browser }) => {
  const { context, page } = await open(browser, CASES[0], "/?demo=1&setup=first");
  await expect(page.locator(".setup-guide")).toBeVisible();
  await page.waitForTimeout(HOME_FLASH_WINDOW_MS);
  expect(await page.evaluate(() => window.homeSeen)).toBe(false);
  await context.close();
});

test("control: setup done, home shows (the detector works)", async ({ browser }) => {
  const { context, page } = await open(browser, CASES[0], "/?demo=1");
  await expect.poll(() => page.evaluate(() => window.homeSeen)).toBe(true);
  await context.close();
});

for (const item of [CASES[0], CASES[3]]) {
  test(`guide ${item.width} px: the created project is explained then preselected for the first agent`, async ({ browser }) => {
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
    // The demo already has agents: the sentence still names the next one's project.
    await expect(page.getByText("Le prochain partira dans le projet « Orbit Labs ».", { exact: false })).toBeVisible();
    await page.getByRole("button", { name: "Lancer un agent" }).click();
    const select = page.locator("select#project");
    await expect(select).toBeVisible();
    expect(await select.evaluate((node) => node.selectedOptions[0]?.textContent)).toContain("Orbit Labs");
    await context.close();
  });
}

test("no project: the guide says where the folder will be created", async ({ browser }) => {
  const { context, page } = await open(browser, CASES[0], "/?demo=empty&setup=first");
  await page.locator(".setup-progress button").nth(4).click();
  await expect(page.getByText("Il suffit d'un nom. Noyau crée alors un dossier vide à ce nom dans ~/projects", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Créer mon premier projet" })).toBeVisible();
  await context.close();
});

test("Accounts and engines: subscription titles at the current text size", async ({ browser }) => {
  const { context, page } = await open(browser, CASES[0], "/?demo=1&view=settings&section=moteurs");
  const titles = page.locator(".nysub-item b, .nysub-mode b");
  await expect(titles.first()).toBeVisible();
  const sizes = await titles.evaluateAll((nodes) => [...new Set(nodes.map((node) => getComputedStyle(node).fontSize))]);
  expect(sizes).toEqual(["14px"]);
  await context.close();
});

for (const item of [CASES[0], CASES[1], CASES[4]]) {
  test(`Accounts and engines ${item.width} px, ${item.theme}: subscriptions and account fields without alert`, async ({ browser }) => {
    const { context, page } = await open(browser, item, "/?demo=1&view=settings&section=moteurs");
    await expect(page.locator(".nysub-item").first()).toBeVisible();
    // Toggle cards line up with the subscriptions, without an offset inherited from an old phone rule.
    const left = (selector) => page.locator(selector).first().evaluate((node) => Math.round(node.getBoundingClientRect().left));
    expect(Math.abs((await left(".nysub-mode")) - (await left(".nysub-item")))).toBeLessThanOrEqual(2);
    // Exception: switches keep a 20 px drawing, their hit area is 44 px (::before, design/touch.css).
    expect(await auditUi(page, { scope: "#abonnements", touchMin: item.width < 760 ? 40 : 24, ignore: [".ny-switch"] })).toEqual([]);
    await context.close();
  });
}
