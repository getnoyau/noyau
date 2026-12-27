// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// Server unreachable while the device is online (e.g. a certificate the browser no longer accepts): the page says so and
// offers to load it again past the service worker, so the browser can show its own warning, where the person was.
let noyau;
test.describe.configure({ mode: "parallel", timeout: 180_000 });
test.beforeAll(async () => { test.setTimeout(120_000); noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n" }); });
test.afterAll(async () => { await noyau?.stop(); });

for (const [label, viewport] of [["desktop", { width: 1280, height: 800 }], ["phone", PHONE_VIEWPORT]]) {
  for (const theme of ["noyau", "light"]) {
    test(`server lost: plain words and one button back to the same conversation, ${label}, ${theme}`, async ({ browser }) => {
      const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport, hasTouch: viewport.width < 760 });
      await noyau.login(context);
      await seedStorage(context, { theme });
      const id = await noyau.createSession(context, `Lost ${label} ${theme}`);
      const page = await context.newPage();
      await page.goto(`${noyau.url}/?session=${id}`);
      await expect(page.locator(".app-shell, main").first()).toBeVisible({ timeout: 30_000 });
      let down = true;
      await page.route("**/version.json", (route) => down ? route.abort("connectionrefused") : route.continue());
      const banner = page.locator(".nysl");
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      // Shown after 12 s without an answer: an ordinary restart stays silent.
      await expect(banner).toBeVisible({ timeout: 25_000 });
      await expect(banner).toContainText("Noyau ne répond pas");
      await expect(banner).toContainText("accepte son avertissement");
      await expect(banner.getByRole("button")).toHaveCount(1);
      // The isolated profile always loads the dark theme.
      await page.evaluate((name) => { document.documentElement.dataset.theme = name; }, theme);
      expect(await auditUi(page, { scope: ".nysl" })).toEqual([]);
      await page.screenshot({ path: `test-results/server-lost-${viewport.width}-${theme}.png` });
      // Back on its own once the server answers again.
      down = false;
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(banner).toBeHidden({ timeout: 5_000 });
      down = true;
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(banner).toBeVisible({ timeout: 25_000 });
      down = false;
      const reload = page.waitForEvent("load");
      await banner.getByRole("button", { name: "Se reconnecter" }).click();
      await reload;
      expect(new URL(page.url()).searchParams.get("session")).toBe(id);
      expect(new URL(page.url()).searchParams.has("reconnect")).toBe(true);
      await context.close();
    });
  }
}

test("server lost on the phone's list of threads: the button is not covered by it", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: PHONE_VIEWPORT, hasTouch: true });
  await noyau.login(context);
  const page = await context.newPage();
  await page.goto(`${noyau.url}/`);
  await page.locator('.ny-dock [data-tab="threads"]').tap();
  await expect(page.locator(".ny-m-screen")).toBeVisible({ timeout: 30_000 });
  await page.route("**/version.json", (route) => route.abort("connectionrefused"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const button = page.locator(".nysl").getByRole("button", { name: "Se reconnecter" });
  await expect(button).toBeVisible({ timeout: 25_000 });
  // A covered button cannot be clicked: trial checks what receives the tap.
  await button.click({ trial: true, timeout: 5_000 });
  await page.screenshot({ path: "test-results/server-lost-390-threads.png" });
  await context.close();
});
