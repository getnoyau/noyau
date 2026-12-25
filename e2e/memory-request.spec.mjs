// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedStorage } from "./helpers/storage.mjs";

test.beforeEach(async ({ page }) => { await seedStorage(page, { lang: "en" }); });

const posts = (page) => page.evaluate(() => window.apiCalls.filter((call) => call.method === "POST"));
const open = async (page, query = "") => {
  await page.goto(`/e2e/memory-request.html?x=1${query}`);
  const card = page.getByTestId("memory-request-card");
  await expect(card).toBeVisible();
  return card;
};

test("the card shows the fact and what would replace it, and leaves once answered", async ({ page }) => {
  const card = await open(page, "&change");
  await expect(card).toContainText("Atlas asks to change a fact");
  await expect(card.locator("dd")).toHaveText(["Never deploy without the founder's agreement.", "Deploy the site freely, never the relay.", "Decision → State · until Jan 1, 2027"]);
  await card.getByRole("button", { name: "Change the fact" }).click();
  await expect(card).toHaveCount(0);
  expect(await posts(page)).toEqual([{ url: "/api/memory-requests/s1/f_1", method: "POST", body: { isApproved: true, at: "2026-12-25T10:00:00.000Z" } }]);
});

test("keeping the fact is one click", async ({ page }) => {
  const card = await open(page);
  await card.getByRole("button", { name: "Keep it" }).click();
  await expect(card).toHaveCount(0);
  expect((await posts(page))[0].body.isApproved).toBe(false);
});

test("a request that changed meanwhile says so and stays", async ({ page }) => {
  const card = await open(page, "&stale");
  await card.getByRole("button", { name: "Archive the fact" }).click();
  await expect(card.getByRole("alert")).toContainText("already answered");
});

for (const width of [1280, 390]) for (const theme of ["noyau", "light"]) test(`memory request audit ${width} ${theme}`, async ({ page }) => {
  await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
  const issues = [];
  for (const [name, query] of [["lift", ""], ["change", "&change"], ["long", "&long"], ["pseudo", "&long&lang=en-XA"]]) {
    await open(page, `&theme=${theme}${query}`);
    await page.screenshot({ path: shotPath(`memory-request-${name}-${width}-${theme}.png`) });
    issues.push(...(await auditUi(page, { scope: "[data-testid=memory-request-card]" })).map((issue) => `${name}: ${JSON.stringify(issue)}`));
  }
  expect(issues).toEqual([]);
});
