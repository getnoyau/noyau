// SPDX-License-Identifier: AGPL-3.0-only
import { waitForAnimations } from "./helpers/settle.mjs";
import { test, expect } from "@playwright/test";

// Git panel screenshots in the demo app: GIT_CAPTURE=<dossier> npx playwright test git-capture
const dir = process.env.GIT_CAPTURE;
test.skip(!dir, "screenshots only on request");
test.setTimeout(120000);
test.use({ serviceWorkers: "block", locale: "fr-FR" });

for (const width of [1440, 390]) for (const theme of ["noyau", "light"]) test(`Git panel ${width} ${theme}`, async ({ page }) => {
  await page.setViewportSize({ width, height: width > 500 ? 900 : 844 });
  await page.addInitScript((value) => { localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:demo", "1"); localStorage.removeItem("noyau:git-panel-settings"); }, theme);
  const shot = async (name) => {
    await waitForAnimations(page);
    await page.screenshot({ path: `${dir}/git-${width}-${theme}-${name}.png` });
  };
  await page.goto(`/?demo=1&session=demo-atlas-checkout&theme=${theme}`);
  const more = page.getByRole("button", { name: "Actions du fil" });
  const changes = page.getByRole("button", { name: "Changements de l'agent" }).first();
  await expect(more.or(changes).first()).toBeVisible();
  if (await more.isVisible()) await more.click();
  await changes.click();
  const panel = page.locator(".git-panel");
  await expect(panel.locator(".git-file").first()).toBeVisible();
  await panel.getByLabel("Tour", { exact: true }).selectOption("all");
  await expect(panel.locator(".git-context")).toContainText("Tous les tours");
  await shot("1-diff-tours");
  await panel.getByRole("tab", { name: "Branche" }).click();
  if (width > 500) await panel.getByRole("button", { name: "Vue côte à côte" }).click();
  const cart = panel.locator(".git-file", { hasText: "cart.js" });
  await cart.getByRole("button", { name: /Commenter la ligne 10/ }).last().click();
  await cart.getByPlaceholder("Remarque pour l'agent sur ces lignes").fill("Un test pour la fusion des lignes identiques, s'il te plaît.");
  await page.keyboard.press("Control+Enter");
  await shot("2-diff-branche-remarque");
  await panel.getByRole("button", { name: "Commiter", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Commiter et publier" }).getByLabel("Message de commit")).toHaveValue(/code promo/);
  await page.getByRole("dialog", { name: "Commiter et publier" }).getByRole("checkbox", { name: /Ouvrir une PR/ }).check();
  await shot("3-commit-push-pr");
  await page.getByRole("dialog", { name: "Commiter et publier" }).getByRole("button", { name: "Annuler" }).click();
  await panel.getByRole("tab", { name: "Pull requests" }).click();
  await shot("4-pr-liste");
  await panel.locator(".git-linked-main", { hasText: "#42" }).click();
  await expect(panel.getByRole("heading", { name: /Codes promo/ })).toBeVisible();
  await shot("5-pr-detail");
  await panel.getByRole("tab", { name: "Fichiers" }).first().click();
  await panel.getByRole("option", { name: /cart\.js/ }).click();
  await shot("6-fichier");
});
