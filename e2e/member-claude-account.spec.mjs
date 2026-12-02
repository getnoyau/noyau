// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

for (const [width, theme] of [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]]) test(`Comptes : un membre connecte son propre compte Claude (${width}px, ${theme})`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 });
  await page.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); window.fixtureMine = { sandboxed: true, connected: false, agents: [{ id: "noyau-agent-m1", name: "Rédaction" }] }; });
  await page.goto(`/e2e/member-claude-account.html?theme=${theme}`);
  const card = page.locator(".member-claude-account");
  await expect(card).toContainText("ne voient pas les comptes de l'administrateur");
  await expect(card).toContainText("« Rédaction »");
  expect(await auditUi(page, { scope: ".member-claude-account" })).toEqual([]);
  await page.screenshot({ path: `.data/e2e-results/recette-comptes-membre-${width}-${theme}.png` });
  await card.getByRole("button", { name: "Connecter mon compte Claude" }).click();
  expect(await page.evaluate(() => window.navigated)).toEqual({ view: "dashboard", session: "noyau-agent-m1" });
});

test("Comptes : sans agent Claude, le bouton ouvre la création d'agent ; connecté, plus de bouton", async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); window.fixtureMine = { sandboxed: true, connected: false, agents: [] }; });
  await page.goto("/e2e/member-claude-account.html");
  await page.getByRole("button", { name: "Connecter mon compte Claude" }).click();
  expect(await page.evaluate(() => window.guideAction)).toBe("agent");
  await page.evaluate(() => { window.fixtureMine = { sandboxed: true, connected: true, agents: [] }; document.dispatchEvent(new Event("visibilitychange")); });
  await expect(page.locator(".member-claude-account")).toContainText("Connecté");
  await expect(page.getByRole("button", { name: "Connecter mon compte Claude" })).toHaveCount(0);
});

test("Comptes : rien pour un compte hors bac à sable", async ({ page }) => {
  await page.addInitScript(() => { window.fixtureMine = { sandboxed: false }; });
  await page.goto("/e2e/member-claude-account.html");
  await page.waitForTimeout(300);
  await expect(page.locator(".member-claude-account")).toHaveCount(0);
});
