// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { DESKTOP_VIEWPORT } from "./helpers/devices.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { auditUi } from "./ui-audit.mjs";

const card = (page, event) => page.locator(`.nyx-card[data-event="${event}"]`);
const open = async (page, query = "") => { await page.goto(`/e2e/agent-toasts.html${query}`); await page.waitForFunction(() => window.toastsReady); };
const calls = (page, suffix) => page.evaluate((end) => window.apiCalls.filter((call) => call.url.split("?")[0].endsWith(end)), suffix);

test.beforeEach(async ({ page }) => {
  await seedStorage(page, { lang: "en" });
  await page.setViewportSize(DESKTOP_VIEWPORT);
});

test("approve answers the permission menu in place", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.fireApproval());
  const approval = card(page, "approval");
  await expect(approval).toHaveAttribute("role", "alert");
  await expect(approval.locator(".nyx-label")).toHaveText("Needs approval");
  await expect(approval.locator("pre")).toContainText("npm run deploy:preview");
  await approval.getByRole("button", { name: "Approve" }).click();
  await expect(approval.locator(".nyx-sent")).toBeVisible();
  const [answer] = await calls(page, "/prompt-answer");
  expect(answer.body).toMatchObject({ fingerprint: "fp-1", option: 1 });
  await expect(approval).toHaveCount(0);
});

test("a permission known only in part is not approved from its toast", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.fireApproval({ text: "npm run deploy:preview…", isShortened: true }));
  const approval = card(page, "approval");
  await expect(approval).toContainText("Only a part is known here");
  await expect(approval.getByRole("button", { name: "Deny" })).toBeVisible();
  await expect(approval.getByRole("button", { name: "Approve" })).toHaveCount(0);
  expect(await auditUi(page, { scope: ".nyx-region" })).toEqual([]);
});
