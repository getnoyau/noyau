// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

test.use({ serviceWorkers: "block", locale: "fr-FR" });
for (const width of [1280, 390]) for (const theme of ["noyau", "light"]) {
  test(`Claude limit reset guidance at ${width}px in ${theme}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 850 });
    await page.addInitScript((theme) => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:theme", theme); }, theme);
    const profile = { id: "owner", name: "Test", primary: true, theme, hasPassword: true };
    const updatedAt = new Date().toISOString();
    const endsAt = new Date(Date.now() + 86400000).toISOString();
    const quota = { source: "usage-live", updatedAt, fiveHour: { remainingPercent: 12, resetsAt: endsAt },
      limitResets: { left: 1, grants: [{ id: "launch", label: "Fable launch", left: 1, usableNow: true, endsAt }] } };
    const account = { connected: true, identityKnown: true, checkedAt: updatedAt };
    const claudeAccounts = theme === "light" ? [{ ...account, id: "primary" }, { ...account, id: "second", name: "Team", quota }] : [];
    await page.route("**/api/**", (route) => {
      const body = ({
        "/api/auth/session": { authenticated: true, profile },
        "/api/profiles": { profiles: [profile], activeProfileId: profile.id },
        "/api/sessions": { sessions: [], assistants: { claude: true }, quotas: { claude: quota, claudeAccounts } },
        "/api/projects": { projects: [] }, "/api/todos": { todos: [], folders: [] },
        "/api/modules": { modules: [], proposals: [] },
      })[new URL(route.request().url()).pathname] || {};
      return route.fulfill({ json: body });
    });
    await page.goto("/");
    const scope = width === 390 ? ".mobile-home-quotas" : ".quota-board";
    const chip = page.locator(scope).getByRole("button", { name: "1 reset dispo", exact: true });
    await chip.scrollIntoViewIfNeeded();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    // Desktop: a compact badge beside the plan, like the plan badge; phone: a full-width touch row.
    expect((await chip.boundingBox()).height).toBeGreaterThanOrEqual(width === 390 ? 40 : 18);
    if (width !== 390) await expect(chip).toHaveText("1");
    expect(await auditUi(page, { scope })).toEqual([]);
    await page.locator(scope).screenshot({ path: testInfo.outputPath("quotas.png") });
    await chip.click();
    const dialog = page.getByRole("dialog", { name: "Resets de limite Claude" });
    await expect(dialog).toContainText("Fable launch");
    await expect(dialog).toContainText("Valable jusqu’au");
    await expect(dialog).toContainText("Utilisable maintenant");
    await expect(dialog).toContainText("/rate-limit-options");
    await expect(dialog).toContainText("/limit-reset");
    await expect(dialog.getByRole("link")).toHaveAttribute("href", "https://claude.ai/settings/usage");
    await dialog.getByRole("button", { name: "Copier la commande" }).click();
    await expect(dialog.getByRole("status")).toHaveText("Copié");
    await expect(page.getByRole("dialog")).toHaveCount(1);
    expect(await auditUi(page, { scope: "[role=dialog]" })).toEqual([]);
    await dialog.screenshot({ path: testInfo.outputPath("guidance.png") });
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });
}
