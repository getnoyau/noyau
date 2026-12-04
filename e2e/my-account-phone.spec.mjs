// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// Allow the account view to settle before subsequent checks.
const ACCOUNT_VIEW_WAIT_MS = 400;

// Settings > My account on a phone: full-width fields, aligned buttons, nothing overflows, Save stays above the dock.
const IGNORE = [".ny-switch"];
const CASES = [
  { width: 1280, theme: "noyau" }, { width: 1280, theme: "light" },
  { width: 390, theme: "noyau" }, { width: 390, theme: "light" },
];

async function open(page, { width, theme }) {
  const phone = width < 760;
  await page.setViewportSize({ width, height: phone ? 844 : 900 });
  const profile = { id: "owner", name: "Alexandra Martin-Lefèvre", theme, primary: true, role: "admin", hasPassword: true, todoFile: "/home/alexandra/Documents/Obsidian/Coffre personnel/Projets/taches-quotidiennes.md", todoMountUri: "" };
  await seedStorage(page, { lang: "en", theme });
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body = {};
    if (path === "/api/auth/session") body = { authenticated: true, profile };
    else if (path === "/api/profiles") body = { profiles: [profile], activeProfileId: profile.id };
    else if (path === "/api/sessions") body = { sessions: [], quotas: {}, assistants: {} };
    else if (path === "/api/projects") body = { projects: [] };
    else if (path === "/api/auth/devices" || path === "/api/auth/sessions") body = { sessions: [], devices: [] };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=settings&section=compte");
  await expect(page.locator("#account-password")).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(ACCOUNT_VIEW_WAIT_MS);
  return phone ? ".ny-m-settings-page" : "#reglages-compte";
}

for (const item of CASES) {
  test(`my account ${item.width} px ${item.theme}: fields, buttons and save pass the audit`, async ({ page }) => {
    const scope = await open(page, item);
    const phone = item.width < 760;
    await page.locator("#account-password").fill("nouveau-secret-42");
    await expect(page.locator("#account-current-password")).toBeVisible();
    await page.screenshot({ path: test.info().outputPath(`my-account-${item.width}-${item.theme}.png`), fullPage: true });
    expect(await auditUi(page, { scope, touchMin: phone ? 40 : 36, ignore: IGNORE })).toEqual([]);
    if (phone) {
      // Every field spans the row: no tiny password box beside a giant button.
      const rowWidth = (await page.locator(".setting-field-row:has(#account-name)").boundingBox()).width;
      for (const id of ["#account-name", "#account-password", "#account-current-password", "#account-todo", "#account-mount"]) {
        const box = await page.locator(id).boundingBox();
        expect(box.width, id).toBeGreaterThan(rowWidth * 0.55);
        expect(box.x + box.width, id).toBeLessThanOrEqual(item.width);
      }
      const clear = await page.getByRole("button", { name: "Clear" }).boundingBox();
      expect(clear.x + clear.width).toBeLessThanOrEqual(item.width);
      const save = page.getByRole("button", { name: "Save", exact: true });
      await save.scrollIntoViewIfNeeded();
      const saveBox = await save.boundingBox();
      const dock = page.locator(".ny-mobile-dock, .mobile-tabbar, .ny-dock").first();
      if (await dock.count()) {
        const dockBox = await dock.boundingBox();
        if (dockBox) expect(saveBox.y + saveBox.height).toBeLessThanOrEqual(dockBox.y - 8);
      }
      expect(saveBox.height).toBeGreaterThanOrEqual(40);
    }
  });
}
