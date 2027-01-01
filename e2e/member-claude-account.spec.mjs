// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";

for (const [width, theme] of [[1280, "noyau"]]) test(`Comptes: a member connects their own Claude account (${width}px, ${theme})`, async ({ page }) => {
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
