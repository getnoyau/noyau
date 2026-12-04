// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

test.use({ serviceWorkers: "block", locale: "fr-FR" });

const profile = { id: "owner", name: "Test", primary: true, hasPassword: true };
const grant = { id: "launch", label: "New model launch: one reset", left: 1, total: 1, usableNow: true, endsAt: "2099-03-09T07:59:00Z", clears: ["five_hour", "seven_day"] };

async function openHome(page, theme) {
  const now = new Date().toISOString();
  const claude = { source: "usage-live", updatedAt: now, fiveHour: { remainingPercent: 60, resetsAt: "2099-01-01T00:00:00Z" }, sevenDay: { remainingPercent: 80, resetsAt: "2099-01-02T00:00:00Z" }, limitResets: { left: 1, grants: [grant] }, limitResetsUpdatedAt: now };
  await page.addInitScript((t) => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:theme", t); }, theme);
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body = {};
    if (path === "/api/auth/session") body = { authenticated: true, profile: { ...profile, theme } };
    else if (path === "/api/profiles") body = { profiles: [{ ...profile, theme }], activeProfileId: profile.id };
    else if (path === "/api/sessions") body = { sessions: [], quotas: { claude }, assistants: { claude: true, codex: false, antigravity: false } };
    else if (path === "/api/projects") body = { projects: [] };
    else if (path === "/api/todos") body = { todos: [] };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/");
}

for (const [width, height] of [[1280, 800], [390, 844]]) {
  for (const theme of ["noyau", "light"]) {
    test(`limit reset chip opens the grant list (${width} ${theme})`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openHome(page, theme);
      const chip = page.getByRole("button", { name: "1 reset dispo", exact: true }).first();
      await expect(chip).toBeVisible();
      await chip.click();
      const dialog = page.getByRole("dialog", { name: "Resets de limite Claude" });
      await expect(dialog).toContainText(grant.label);
      await expect(dialog).toContainText("/rate-limit-options");
      await expect(dialog.getByRole("link", { name: "Voir sur claude.ai" })).toHaveAttribute("href", "https://claude.ai/settings/usage");
      expect(await auditUi(page, { scope: '[role="dialog"]' })).toEqual([]);
      await page.screenshot({ path: test.info().outputPath("dialog.png") });
    });
  }
}
