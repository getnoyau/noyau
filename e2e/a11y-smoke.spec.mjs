// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { auditUi } from "./ui-audit.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { openProjectFiles } from "./helpers/open-project-files.mjs";

test.use({ serviceWorkers: "block" });

const VIEWPORTS = [
  { name: "desktop", width: 1280, height: 800 },
  { name: "mobile", width: 390, height: 844 },
];

async function mockAuth(page) {
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    let status = 200;
    let json = {};
    if (url.pathname === "/api/auth/session") { status = 401; json = { error: "Non autorisé" }; }
    else if (url.pathname === "/api/auth/profiles") json = { profiles: [], picker: false, signup: "closed", setupNeeded: false };
    else if (url.pathname.startsWith("/api/auth/passkey")) status = 404;
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(json) });
  });
}

async function expectNoSeriousAxeViolations(page, label) {
  const results = await new AxeBuilder({ page }).analyze();
  const severe = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(severe, `${label}: ${JSON.stringify(severe.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.slice(0, 2).map((n) => n.html) })))}`).toEqual([]);
}

for (const vp of VIEWPORTS) {
  test(`home a11y + ui smoke (${vp.name})`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    for (const theme of ["noyau", "light"]) {
      await page.goto(`/?demo=1&theme=${theme}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await page.locator(".page.dashboard").waitFor({ state: "visible", timeout: 30_000 });
      expect(await page.locator("h1:visible").count(), `home h1 count (${vp.name}, ${theme})`).toBe(1);
      await expectNoSeriousAxeViolations(page, `home (${vp.name}, ${theme})`);
      expect(await auditUi(page), `auditUi home (${vp.name}, ${theme})`).toEqual([]);
    }

    const skip = page.locator("a.skip-link");
    await expect(skip).toHaveAttribute("href", "#main-content");
    await skip.focus();
    await skip.press("Enter");
    await expect(page.locator("#main-content")).toBeFocused();
  });

  test(`thread a11y + ui smoke (${vp.name})`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    for (const theme of ["noyau", "light"]) {
      await page.goto(`/?demo=1&session=demo-atlas-checkout&theme=${theme}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await page.locator("#main-content").waitFor({ state: "visible", timeout: 30_000 });
      await waitForAnimations(page);
      await expectNoSeriousAxeViolations(page, `thread (${vp.name}, ${theme})`);
      expect(await auditUi(page), `auditUi thread (${vp.name}, ${theme})`).toEqual([]);
    }
  });

  test(`settings a11y (${vp.name})`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    for (const theme of ["noyau", "light"]) {
      await page.goto(`/?demo=1&view=settings&theme=${theme}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await page.locator(".ny-settings-title").waitFor({ state: "visible", timeout: 30_000 });
      expect(await page.locator("h1").count(), `settings h1 count (${vp.name}, ${theme})`).toBe(1);
      // Section titles fade in: axe reads a half-transparent heading as low contrast when the run is loaded.
      await waitForAnimations(page);
      await expectNoSeriousAxeViolations(page, `settings (${vp.name}, ${theme})`);
    }
  });

  test(`admin a11y (${vp.name})`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    for (const theme of ["noyau", "light"]) {
      await page.goto(`/?demo=1&view=admin&theme=${theme}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      // Phone: the common view header carries the page title (the admin's own h1 is hidden under it).
      await page.locator(":is(.admin-page .ny-settings-title, .admin-page h1, .admin-page h2, .ny-m-viewbar h1):visible").first().waitFor({ state: "visible", timeout: 30_000 });
      await waitForAnimations(page);
      await expectNoSeriousAxeViolations(page, `admin (${vp.name}, ${theme})`);
    }
  });

  test(`files a11y (${vp.name})`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    for (const theme of ["noyau", "light"]) {
      await page.goto(`/?demo=1&session=demo-atlas-checkout&theme=${theme}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await openProjectFiles(page);
      await page.locator('[role="dialog"]').first().waitFor({ state: "visible", timeout: 30_000 });
      await waitForAnimations(page);
      await expectNoSeriousAxeViolations(page, `files (${vp.name}, ${theme})`);
    }
  });

  test(`projects a11y (${vp.name})`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto("/?demo=1&view=projects", { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.locator(".project-card").first().waitFor({ state: "visible", timeout: 30_000 });
    await expectNoSeriousAxeViolations(page, `projects (${vp.name})`);
  });

  test(`notes a11y (${vp.name})`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto("/?demo=1&view=notes", { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.locator(".nyn-item, .nyn-empty").first().waitFor({ state: "visible", timeout: 30_000 });
    await expectNoSeriousAxeViolations(page, `notes (${vp.name})`);
  });

  test(`todos a11y + ui smoke (${vp.name})`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    for (const theme of ["noyau", "light"]) {
      await page.goto(`/?demo=1&view=todos&theme=${theme}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await page.locator(".todos-page").waitFor({ state: "visible", timeout: 30_000 });
      await waitForAnimations(page);
      await expectNoSeriousAxeViolations(page, `todos (${vp.name}, ${theme})`);
      expect(await auditUi(page), `auditUi todos (${vp.name}, ${theme})`).toEqual([]);
    }
  });

  test(`shared a11y + ui smoke (${vp.name})`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    for (const theme of ["noyau", "light"]) {
      await page.goto(`/?demo=1&view=shared&theme=${theme}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await page.locator(".nysw").waitFor({ state: "visible", timeout: 30_000 });
      await waitForAnimations(page);
      await expectNoSeriousAxeViolations(page, `shared (${vp.name}, ${theme})`);
      expect(await auditUi(page), `auditUi shared (${vp.name}, ${theme})`).toEqual([]);
    }
  });

  test(`map a11y (${vp.name})`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    for (const theme of ["noyau", "light"]) {
      await page.goto(`/?demo=1&view=map&theme=${theme}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await page.locator(".amap").waitFor({ state: "visible", timeout: 30_000 });
      await waitForAnimations(page);
      await expectNoSeriousAxeViolations(page, `map (${vp.name}, ${theme})`);
    }
  });

  test(`login a11y (${vp.name})`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await mockAuth(page);
    await page.goto("/", { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.locator(".nyauth-card h1").waitFor({ state: "visible", timeout: 30_000 });
    expect(await page.locator("h1").count(), `login h1 count (${vp.name})`).toBe(1);
    await expectNoSeriousAxeViolations(page, `login (${vp.name})`);
  });
}
