// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";
const shot = (page, name) => {
  if (!process.env.SHOT_DIR) return null;
  return page.screenshot({ path: shotPath(`${name}.png`, process.env.SHOT_DIR) });
};
test.beforeEach(async ({ page }) => {
  await seedStorage(page, { remove: ["noyau:git-panel-settings"] });
});

test("commit, push and open the PR in one click", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/e2e/git-panel.html");
  const panel = page.getByRole("dialog", { name: "Git de Atelier" });
  await panel.getByRole("button", { name: "Commiter", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Commiter et publier" });
  await expect(dialog.getByLabel("Message de commit")).toHaveValue("feat(remises): code promo au paiement et tests");
  await dialog.getByRole("checkbox", { name: "Ouvrir une PR vers main" }).check();
  await expect(dialog.getByLabel("Titre de la PR")).toHaveValue("Code promo au paiement");
  await shot(page, "git-ship");
  await dialog.getByRole("button", { name: "Commiter, pousser, ouvrir la PR" }).click();
  await expect(dialog.getByText("Commit 9f8e7d6 créé.")).toBeVisible();
  await expect(dialog.getByRole("link", { name: /pull\/43/ })).toBeVisible();
  const ship = await page.evaluate(() => window.calls.find(([, url]) => url.endsWith("/ship"))[2]);
  expect(ship).toMatchObject({ push: true, stripCredits: true, watch: true, pr: { title: "Code promo au paiement", base: "main" } });
});

test("linked PR, checks, review and protected merge", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/e2e/git-panel.html?tab=prs");
  const panel = page.getByRole("dialog", { name: "Git de Atelier" });
  await expect(panel.locator(".git-linked-row", { hasText: "#42" })).toContainText("Surveillée");
  await panel.getByRole("searchbox", { name: "Chercher une PR" }).fill("panier");
  await expect(panel.locator(".git-pr-list button")).toHaveCount(1);
  await panel.getByRole("searchbox", { name: "Chercher une PR" }).fill("");
  await panel.locator(".git-linked-main", { hasText: "#42" }).click();
  await expect(panel.getByRole("heading", { name: /Codes promo au paiement/ })).toBeVisible();
  await shot(page, "git-pr-detail");
  await panel.getByRole("button", { name: "Confier à l'agent" }).click();
  await expect(page.getByTestId("sent")).toContainText("test (node 22)");
  await expect(page.getByTestId("sent")).toContainText("gh pr view 42 --comments");
  page.on("dialog", (dialog) => dialog.accept());
  await panel.getByRole("button", { name: "Fusionner", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.calls.find(([, url]) => url.endsWith("/merge"))?.[2]?.expectedHead)).toBe("abc123");
});

