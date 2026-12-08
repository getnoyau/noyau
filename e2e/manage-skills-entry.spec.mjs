// SPDX-License-Identifier: AGPL-3.0-only
// Every "Manage skills" / Settings > Skills entry lands on the skills manager, scoped to the agent when there is one.
import { test, expect } from "@playwright/test";
import { seedDemo } from "./helpers/storage.mjs";
import { auditUi } from "./ui-audit.mjs";

test.use({ serviceWorkers: "block" });
const SHOTS = process.env.NOYAU_SHOTS_DIR;
const AGENT = "Paiement en un geste";

async function boot(browser, width, theme, url) {
  const phone = width < 760;
  const context = await browser.newContext({ viewport: { width, height: 812 }, isMobile: phone, hasTouch: phone, serviceWorkers: "block" });
  const page = await context.newPage();
  await seedDemo(page, { theme });
  await page.goto(url);
  return { context, page };
}

async function expectAgentSkills(page) {
  const skills = page.locator(".skills-page");
  await expect(skills).toBeVisible();
  await expect(skills).toContainText(AGENT);
}

for (const theme of ["noyau", "light"]) {
  for (const width of [390, 1280]) {
    test(`thread menu Manage skills opens the agent's skills at ${width}px (${theme})`, async ({ browser }) => {
      const { context, page } = await boot(browser, width, theme, "/?demo=1&session=demo-atlas-checkout");
      // Phone: the toolbar's "Actions du fil"; desktop: the same menu from the agent's row.
      if (width < 760) await page.getByRole("button", { name: "Actions du fil", exact: true }).click();
      else {
        await page.locator(".ny-thread-row", { hasText: AGENT }).first().hover();
        await page.getByRole("button", { name: `Actions du fil ${AGENT}`, exact: true }).first().click();
      }
      await page.getByRole(width < 760 ? "button" : "menuitem", { name: "Gérer les skills", exact: true }).click();
      await expectAgentSkills(page);
      await expect(page.locator(".terminal-toolbar")).toHaveCount(0);
      expect(await auditUi(page, { scope: ".skills-page", touchMin: width < 760 ? 36 : 28 })).toEqual([]);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/manage-skills-${width}-${theme}.png` });
      await context.close();
    });

    test(`Settings > Skills opens the skills manager directly at ${width}px (${theme})`, async ({ browser }) => {
      const { context, page } = await boot(browser, width, theme, "/?demo=1&view=settings");
      await page.getByRole("button", { name: /^Skills\b/ }).click();
      await expect(page.locator(".skills-page")).toBeVisible();
      await expect(page.locator("#reglages-skills")).toHaveCount(0);
      expect(await auditUi(page, { scope: ".skills-page", touchMin: width < 760 ? 36 : 28 })).toEqual([]);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/settings-skills-${width}-${theme}.png` });
      await page.getByRole("button", { name: "Retour aux Réglages" }).first().click();
      await expect(page.locator(".skills-page")).toHaveCount(0);
      expect(new URL(page.url()).searchParams.get("view")).toBe("settings");
      if (width < 760) await expect(page.locator(".ny-m-settings-list")).toBeVisible();
      await context.close();
    });
  }
}

// The phone Agents list is a screen over the page: it used to stay on top, so the tap seemed to do nothing.
test("Agents list long press > Manage skills opens the agent's skills, back returns to the list", async ({ browser }) => {
  const { context, page } = await boot(browser, 390, "noyau", "/?demo=1");
  await page.getByRole("button", { name: /^Agents/ }).click();
  const row = page.locator(".ny-m-thread", { hasText: AGENT });
  await row.dispatchEvent("contextmenu");
  await page.getByRole("menuitem", { name: "Gérer les skills" }).click();
  await expectAgentSkills(page);
  await expect(page.locator(".ny-m-thread")).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/manage-skills-from-list-390.png` });
  await page.getByRole("button", { name: "Retour à l'accueil" }).first().click();
  await expect(page.locator(".skills-page")).toHaveCount(0);
  await expect(page.locator(".ny-m-thread", { hasText: AGENT })).toBeVisible();
  await context.close();
});
