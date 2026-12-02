// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// Changing one's own password asks for the current one, right under the new password.
for (const [label, viewport] of [["bureau", { width: 1280, height: 900 }], ["téléphone", { width: 390, height: 844 }]]) {
  for (const theme of ["noyau", "light"]) {
    test(`mot de passe actuel demandé (${label}, ${theme})`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const profile = { id: "owner", name: "Test", theme, primary: true, role: "admin", hasPassword: true };
      await page.route("**/api/**", async (route) => {
        const path = new URL(route.request().url()).pathname;
        let body = {};
        if (path === "/api/auth/session") body = { authenticated: true, profile };
        else if (path === "/api/profiles") body = { profiles: [profile], activeProfileId: profile.id };
        else if (path === "/api/sessions") body = { sessions: [], quotas: {}, assistants: {} };
        else if (path === "/api/projects") body = { projects: [] };
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
      });
      await page.goto("/?view=settings&section=compte");
      const next = page.locator("#account-password");
      await expect(next).toBeVisible({ timeout: 30_000 });
      await expect(page.locator("#account-current-password")).toHaveCount(0);
      await next.fill("nouveau-secret-42");
      const current = page.locator("#account-current-password");
      await expect(current).toBeVisible();
      await expect(current).toHaveAttribute("autocomplete", "current-password");
      const row = page.locator(".setting-field-row", { has: current });
      expect(await auditUi(page, { scope: ".setting-field-row:has(#account-current-password)", ...(viewport.width < 600 ? { touchMin: 40 } : {}) })).toEqual([]);
      await row.screenshot({ path: test.info().outputPath(`current-password-${label}-${theme}.png`) });
    });
  }
}
