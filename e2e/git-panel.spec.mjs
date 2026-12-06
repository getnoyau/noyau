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

test("diff per turn, all turns, branch, commits and settings", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/e2e/git-panel.html");
  const panel = page.getByRole("dialog", { name: "Git de Atelier" });
  await expect(panel.getByRole("tab", { name: "Par tour" })).toHaveAttribute("aria-selected", "true");
  await expect(panel.locator(".git-context")).toContainText("Tour 2");
  await expect(panel.locator(".git-file")).toHaveCount(2);
  await expect(panel.locator(".git-section-label")).toHaveText("Fichiers générés");
  await panel.getByLabel("Tour", { exact: true }).selectOption("all");
  await expect(panel.locator(".git-context")).toContainText("Tous les tours depuis");
  await expect(panel.locator(".git-file")).toHaveCount(4);
  await shot(page, "git-diff-turns");
  await panel.getByRole("tab", { name: "Branche" }).click();
  await expect(panel.locator(".git-file")).toHaveCount(5);
  await panel.getByRole("button", { name: "Vue côte à côte" }).click();
  await expect(panel.locator(".git-code.split").first()).toBeVisible();
  await expect(panel.locator(".git-del .word, .git-add .word").first()).toBeVisible();
  await shot(page, "git-diff-split");
  await panel.getByRole("button", { name: "Réglages du diff" }).click();
  await panel.getByRole("switch", { name: "Ignorer les espaces" }).check();
  await expect.poll(() => page.evaluate(() => window.calls.some(([, url]) => url.includes("ws=1")))).toBe(true);
  await panel.getByRole("switch", { name: "Couleurs pour daltoniens" }).check();
  await expect(panel).toHaveClass(/palette-colorblind/);
  await page.keyboard.press("Escape");
  await expect(panel.locator(".git-menu")).toHaveCount(0);
  await panel.getByRole("tab", { name: "Commits" }).click();
  await expect(panel.locator(".git-context")).toContainText("codes promo de base");
});

test("line remarks to the composer, search and seen file", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/e2e/git-panel.html");
  const panel = page.getByRole("dialog", { name: "Git de Atelier" });
  await panel.getByRole("tab", { name: "Non commité" }).click();
  const cart = panel.locator(".git-file", { hasText: "cart.js" });
  await cart.getByRole("button", { name: /Commenter la ligne 4/ }).first().click();
  await cart.getByRole("button", { name: /Commenter la ligne 6/ }).first().click({ modifiers: ["Shift"] });
  await cart.getByPlaceholder("Remarque pour l'agent sur ces lignes").fill("Garde la boucle, plus lisible.");
  await page.keyboard.press("Control+Enter");
  await expect(panel.locator(".git-review-count")).toContainText("1 remarque");
  await shot(page, "git-review-comment");
  await panel.getByRole("button", { name: "Dans le composeur" }).click();
  await expect(page.getByTestId("composer")).toContainText("Relecture du diff :");
  await expect(page.getByTestId("composer")).toContainText("src/cart.js:4-6");
  await expect(page.getByTestId("composer")).toContainText("Garde la boucle");
  await page.keyboard.press("Control+f");
  await panel.getByRole("searchbox", { name: "Chercher dans le diff" }).fill("applyCode");
  await page.keyboard.press("Enter");
  await expect(panel.locator(".hit.current")).toHaveCount(1);
  await page.keyboard.press("Escape");
  const readme = panel.locator(".git-file").first();
  await readme.getByRole("checkbox", { name: "Vu" }).check();
  await expect(readme).toHaveClass(/collapsed/);
});

test("common-base drawer: right edge, Escape closes the search first then the panel, Tab stays inside", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/e2e/git-panel.html");
  const panel = page.getByRole("dialog", { name: "Git de Atelier" });
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await expect(panel).toHaveClass(/ny-modal--drawer/);
  await expect(panel).toHaveAttribute("aria-modal", "true");
  await expect.poll(async () => { const box = await panel.boundingBox(); return [Math.round(box.x + box.width), Math.round(box.height)]; }).toEqual([1440, 900]);
  for (let i = 0; i < 15; i += 1) {
    await page.keyboard.press("Tab");
    expect(await panel.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press("Control+f");
  await expect(panel.getByRole("searchbox", { name: "Chercher dans le diff" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel.getByRole("searchbox", { name: "Chercher dans le diff" })).toHaveCount(0);
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "Branche" }).click();
  await page.keyboard.press("Escape");
  await expect(panel.getByRole("menu")).toHaveCount(0);
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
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

test("phone: full-screen panel, file picker", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/e2e/git-panel.html");
  const panel = page.getByRole("dialog", { name: "Git de Atelier" });
  const box = await panel.boundingBox();
  expect(Math.round(box.width)).toBe(390);
  await expect(panel.locator(".git-tree")).toBeHidden();
  await expect(panel.getByLabel("Aller au fichier")).toBeVisible();
  await shot(page, "git-mobile");
  const overflow = await page.evaluate(() => document.querySelector(".git-panel").scrollWidth - document.querySelector(".git-panel").clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("gh missing: clear explanation", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/e2e/git-panel.html?tab=prs&gh=missing");
  await expect(page.getByText("GitHub CLI absent")).toBeVisible();
});

for (const [width, theme] of [[1280, "noyau"], [390, "light"]]) test(`gh signed out: one button signs in to GitHub in a window (${width}px, ${theme})`, async ({ page }) => {
  const { auditUi } = await import("./ui-audit.mjs");
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`/e2e/git-panel.html?tab=prs&gh=signed-out&theme=${theme}`);
  const callout = page.locator(".git-callout");
  await expect(callout).not.toContainText(/gh auth|terminal/);
  expect(await auditUi(page, { scope: ".git-callout" })).toEqual([]);
  await callout.getByRole("button", { name: "Se connecter à GitHub" }).click();
  const dialog = page.getByRole("dialog", { name: "Connexion à GitHub" });
  await expect(dialog.getByText("ABCD-1234")).toBeVisible();
  expect(await auditUi(page, { scope: ".sign-in-modal" })).toEqual([]);
  expect(await page.evaluate(() => window.logins[0])).toEqual(["POST", "github", "main"]);
});

test("absolute paths coming from the thread (noyau:open-diff)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/e2e/git-panel.html?path=/home/demo/atelier/test/discount.test.js");
  const panel = page.getByRole("dialog", { name: "Git de Atelier" });
  await expect(panel.locator('.git-file[data-path="test/discount.test.js"]')).toBeInViewport();
  const open = (path) => page.evaluate((value) => window.dispatchEvent(new CustomEvent("noyau:open-diff", { detail: { sessionId: "demo", path: value } })), path);
  await open("/home/demo/atelier/src/cart.js");
  await expect(panel.getByRole("tab", { name: "Fichiers" })).toHaveAttribute("aria-selected", "true");
  await expect(panel.locator(".git-viewer-bar")).toContainText("cart.js");
  await open("/etc/hosts");
  await expect(panel).toContainText("Ce fichier est hors du dépôt.");
  // Same request twice, panel open: it goes back to the PR each time.
  const openPr = () => page.evaluate(() => window.dispatchEvent(new CustomEvent("noyau:open-diff", { detail: { sessionId: "demo", tab: "prs", pr: 42 } })));
  for (let round = 0; round < 2; round += 1) {
    await openPr();
    await expect(panel.getByRole("heading", { name: /Codes promo/ })).toBeVisible();
    await panel.getByRole("tab", { name: "Diff" }).click();
    await expect(panel.getByRole("tab", { name: "Pull requests" })).toHaveAttribute("aria-selected", "false");
  }
});
