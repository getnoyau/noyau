// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";

// The list of paired machines with 1, 3 and 20 of them: the screen and the server are real, the pairings are made up.
let noyau;
test.beforeAll(async () => { noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n" }); });
test.afterAll(async () => { await noyau?.stop(); });

const at = "2026-12-27T10:00:00.000Z";
const destination = (i, extra = {}) => ({ id: `d${i}`, name: i === 2 ? "Attic server with a rather long name" : `Machine ${i}`, role: i % 2 ? "keep" : "takeover", alertHours: 24, paused: false, pairedAt: at, lastRunAt: at, lastGoodAt: at,
  last: { status: "complete", bytes: 3_400_000_000, failed: 0, failedItems: [] }, progress: null, queued: false, stale: false, ...extra });
const received = (i) => ({ id: `r${i}`, sourceId: `source-${i}`, sourceName: `Laptop ${i}`, role: "keep", revoked: false, quotaBytes: 5 * 1024 ** 3, bytes: 1024 ** 3, folder: `/srv/noyau/peers/received/r${i}`, lastWriteAt: at });
const list = (count) => ({
  destinations: Array.from({ length: count }, (_, index) => destination(index + 1, index === 1 ? { progress: { done: 40, total: 120 } } : index === 2 ? { queued: true }
    : index === count - 1 && count > 3 ? { lastError: { code: "unreachable", message: "The other Noyau cannot be reached." } } : {})),
  received: Array.from({ length: count }, (_, index) => received(index + 1)),
  window: { open: false, request: null }, pairing: { state: "none" }, receiving: true, addresses: ["192.168.1.20:4383"], waiting: "",
});

for (const width of [1280, 390]) {
  for (const count of [1, 3, 20]) {
    test(`${count} machines at ${width}`, async ({ browser }, info) => {
      const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport: { width, height: 1400 }, hasTouch: width < 760 });
      await noyau.login(context);
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route("**/api/peers", (route) => route.fulfill({ json: list(count) }));
      await page.goto(`${noyau.url}/?view=admin&section=stockage&lang=en`);
      const section = page.locator("#reglages-stockage");
      const audit = async () => expect(await auditUi(page, { scope: "#reglages-stockage", touchMin: width < 760 ? 40 : 32 })).toEqual([]);
      const title = section.getByText("This Noyau is copied to");
      await expect(title).toBeVisible({ timeout: 60_000 });
      await audit();
      await title.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(`list-${count}-${width}.png`) });
      if (count > 3) {
        // One line each, the one that needs a look first; the rest on demand.
        const lines = section.locator(".ny-peer-toggle");
        await expect(lines).toHaveCount(2 * count);
        await expect(lines.first()).toContainText(`Machine ${count}`);
        await expect(section.getByRole("button", { name: "Copy now" })).toHaveCount(0);
        await lines.first().click();
        await expect(section.getByLabel("New address of that machine")).toBeVisible();
        await audit();
        await page.screenshot({ path: info.outputPath(`open-${count}-${width}.png`) });
        const kept = lines.nth(count);
        await kept.click();
        await expect(section.getByRole("button", { name: "Change the size" })).toBeVisible();
        await audit();
        await kept.scrollIntoViewIfNeeded();
        await page.screenshot({ path: info.outputPath(`kept-${count}-${width}.png`) });
      } else {
        await expect(section.locator(".ny-peer-toggle")).toHaveCount(0);
        await expect(section.getByRole("button", { name: "Copy now" })).toHaveCount(count);
      }
      expect(errors).toEqual([]);
      await context.close();
    });
  }
}
