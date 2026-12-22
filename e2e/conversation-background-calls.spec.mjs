// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "@playwright/test";
import { mockApi, sessions } from "./helpers/shell-fixtures.mjs";
import { seedStorage } from "./helpers/storage.mjs";

const POLL_MS = 20_000;
const ROUGH_REQUEST = "corige le titr stp";
const CLEAN_REQUEST = "Align the menu buttons";

test.use({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });

test("a closed side panel asks for no title and does not poll agent messages; opening it does", async ({ page }) => {
  const titled = [];
  let exchangeReads = 0;
  await page.clock.install();
  await mockApi(page);
  await page.route("**/api/sessions/*/conversation?**", (route) => {
    const messages = [ROUGH_REQUEST, CLEAN_REQUEST].map((text, index) => ({ direction: "in", kind: "founder", text, at: index + 1 }));
    return route.fulfill({ json: { available: true, messages, total: messages.length } });
  });
  await page.route("**/api/map/exchanges?**", (route) => { exchangeReads += 1; return route.fulfill({ json: { exchanges: [] } }); });
  await page.route("**/api/agent/recap-prompt", (route) => {
    titled.push(route.request().postDataJSON().text);
    return route.fulfill({ json: { ai: true, title: "Fix the title", bullets: ["Fix the title"] } });
  });
  await seedStorage(page, { lang: "en", local: { "noyau:timeline-open": "0" } });
  await page.goto(`/?session=${sessions[0].id}`);
  await expect(page.getByText(ROUGH_REQUEST).first()).toBeVisible();
  await expect.poll(() => exchangeReads).toBe(1);
  await page.clock.runFor(3 * POLL_MS);
  expect(exchangeReads).toBe(1);
  expect(titled).toEqual([]);

  await page.getByRole("button", { name: "Show the side panel" }).click();
  await page.clock.runFor(1000);
  await expect.poll(() => titled).toEqual([ROUGH_REQUEST]);
  const panel = page.locator(".agent-chat-timeline-sidebar.open");
  await expect(panel.getByText("Fix the title").first()).toBeVisible();
  await expect(panel.getByText(CLEAN_REQUEST).first()).toBeVisible();
  const before = exchangeReads;
  await page.clock.runFor(POLL_MS);
  await expect.poll(() => exchangeReads).toBeGreaterThan(before);
});
