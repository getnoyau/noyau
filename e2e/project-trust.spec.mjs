// SPDX-License-Identifier: AGPL-3.0-only
// SEC-04: the admin switch Trusted project in the project dialog and the isolation card in Administration > Security,
// on an isolated server, at desktop and phone widths, both themes.
import fs from "node:fs/promises";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { seedStorage } from "./helpers/storage.mjs";

let noyau;
test.describe.configure({ mode: "serial", timeout: 180_000 });
test.beforeAll(async () => { test.setTimeout(120_000); noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n" }); });
test.afterAll(async () => { await noyau?.stop(); });

async function context(browser, width, theme) {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height: width < 760 ? 844 : 860 }, hasTouch: width < 760, colorScheme: theme });
  await noyau.login(ctx);
  await seedStorage(ctx, { lang: null, theme: theme === "light" ? "light" : "noyau" });
  return ctx;
}

for (const width of [1280, 390]) for (const theme of ["dark", "light"]) test(`trusted project ${width} ${theme}`, async ({ browser }) => {
  const ctx = await context(browser, width, theme);
  const name = `Isolé ${width} ${theme}`;
  const folder = path.join(noyau.directory, `trust-${width}-${theme}`);
  await fs.mkdir(folder, { recursive: true });
  const { project } = await noyau.api(ctx, "POST", "/api/projects", { name, rootPath: folder });
  expect(project.trustedCommands).toBe(false);

  const page = await ctx.newPage();
  await page.goto(`${noyau.url}/?view=projects${theme === "light" ? "&theme=light" : ""}`);
  const skip = page.getByRole("button", { name: "Passer l'assistant" });
  if (await skip.isVisible({ timeout: 5_000 }).catch(() => false)) await skip.click();
  await page.getByText(name, { exact: true }).first().click({ timeout: 30_000 });
  if (width < 760) {
    await page.locator(".pw-head-more:visible").first().click();
    await page.getByRole("button", { name: "Éditer", exact: true }).last().click();
  } else {
    await page.locator(".pw-head-desk", { hasText: "Éditer" }).first().click();
  }
  const modal = page.locator(".project-modal");
  await expect(modal).toBeVisible();
  const toggle = modal.getByRole("switch", { name: "Projet de confiance : commandes sans isolation" });
  await expect(toggle).not.toBeChecked();
  // The strict sandbox row shares the trust row style: aim at the row of this switch.
  await expect(modal.locator(".project-trust-row", { has: page.getByRole("switch", { name: "Projet de confiance : commandes sans isolation" }) }).locator("small")).toContainText(/isolés|sans isolation/);
  await toggle.scrollIntoViewIfNeeded();
  await waitForAnimations(page);
  await page.screenshot({ path: shotPath(`project-trust-${width}-${theme}.png`) });
  const touchMin = width < 760 ? 40 : 36;
  const before = await auditUi(page, { scope: ".project-modal", touchMin });
  await toggle.click();
  await expect(toggle).toBeChecked();
  const after = await noyau.api(ctx, "GET", "/api/projects");
  expect(after.projects.find((item) => item.id === project.id).trustedCommands).toBe(true);
  expect(before).toEqual([]);

  await page.goto(`${noyau.url}/?view=admin&section=securite`);
  const card = page.locator(".command-sandbox-card");
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card.locator(".nyadm-badge")).toBeVisible();
  await card.scrollIntoViewIfNeeded();
  await waitForAnimations(page);
  await page.screenshot({ path: shotPath(`command-sandbox-card-${width}-${theme}.png`) });
  expect(await auditUi(page, { scope: ".command-sandbox-card", touchMin })).toEqual([]);
  await ctx.close();
});
