// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";

// The card loads its state asynchronously: time it gets to (wrongly) appear.
const NO_CARD_WINDOW_MS = 300;

for (const [width, theme] of [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]]) test(`Comptes: a member connects their own Claude account (${width}px, ${theme})`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 });
  await seedStorage(page);
  await page.addInitScript(() => { window.fixtureMine = { sandboxed: true, connected: false, agents: [{ id: "noyau-agent-m1", name: "Rédaction" }] }; });
  await page.goto(`/e2e/member-claude-account.html?theme=${theme}`);
  const card = page.locator(".member-claude-account");
  await expect(card).toContainText("À connecter une fois pour tous tes agents Claude.");
  // Isolation and connection details sit behind the info tip since the concise settings pass.
  await card.getByRole("button", { name: "Détails" }).click();
  await expect(page.getByText("ne voient pas les comptes de l'administrateur")).toBeVisible();
  await expect(page.getByText("« Rédaction »")).toBeVisible();
  await page.keyboard.press("Escape");
  expect(await auditUi(page, { scope: ".member-claude-account" })).toEqual([]);
  await page.screenshot({ path: shotPath(`recette-comptes-membre-${width}-${theme}.png`) });
  await card.getByRole("button", { name: "Connecter mon compte Claude" }).click();
  expect(await page.evaluate(() => window.navigated)).toEqual({ view: "dashboard", session: "noyau-agent-m1" });
});

test("Comptes: without a Claude agent, the button opens agent creation; once connected, no button", async ({ page }) => {
  await seedStorage(page);
  await page.addInitScript(() => { window.fixtureMine = { sandboxed: true, connected: false, agents: [] }; });
  await page.goto("/e2e/member-claude-account.html");
  await page.getByRole("button", { name: "Connecter mon compte Claude" }).click();
  expect(await page.evaluate(() => window.guideAction)).toBe("agent");
  await page.evaluate(() => { window.fixtureMine = { sandboxed: true, connected: true, agents: [] }; document.dispatchEvent(new Event("visibilitychange")); });
  await expect(page.locator(".member-claude-account")).toContainText("Connecté");
  await expect(page.getByRole("button", { name: "Connecter mon compte Claude" })).toHaveCount(0);
});

test("Comptes: nothing for a non-sandbox account", async ({ page }) => {
  await page.addInitScript(() => { window.fixtureMine = { sandboxed: false }; });
  await page.goto("/e2e/member-claude-account.html");
  await page.waitForTimeout(NO_CARD_WINDOW_MS);
  await expect(page.locator(".member-claude-account")).toHaveCount(0);
});
