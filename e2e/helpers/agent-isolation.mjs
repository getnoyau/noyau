// SPDX-License-Identifier: AGPL-3.0-only
// Shared by the agent isolation specs: a signed-in context and the project window.
import { expect } from "@playwright/test";
import { seedStorage } from "./storage.mjs";

export async function context(browser, server, width, theme) {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height: width < 760 ? 844 : 900 }, hasTouch: width < 760, colorScheme: theme });
  await server.login(ctx);
  await seedStorage(ctx, { lang: null });
  await server.api(ctx, "PATCH", "/api/profiles/admin", { theme: theme === "light" ? "light" : "noyau" });
  return ctx;
}
export const skipAssistant = async (page) => {
  const skip = page.getByRole("button", { name: "Passer l'assistant" });
  if (await skip.isVisible({ timeout: 5_000 }).catch(() => false)) await skip.click();
};

export async function openProjectSettings(page, server, name) {
  await page.goto(`${server.url}/?view=projects`);
  // The sidebar lists the project too, with its agent.
  await page.getByRole("button", { name: new RegExp(`${name}.*\\d module`) }).click({ timeout: 30_000 });
  if (page.viewportSize().width < 760) {
    await page.locator(".pw-head-more:visible").first().click();
    await page.getByRole("button", { name: "Éditer", exact: true }).last().click();
  } else {
    await page.locator(".pw-head-desk", { hasText: "Éditer" }).first().click();
  }
  await expect(page.locator(".project-modal")).toBeVisible();
}
