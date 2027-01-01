// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";

test.beforeEach(async ({ page }) => { await seedStorage(page, { lang: "en" }); });

const calls = (page) => page.evaluate(() => window.apiCalls);

test("a member links Google, turns on Gmail writes, and approves an email an agent wants to send", async ({ page }) => {
  await page.goto("/e2e/google-connections.html?linked=0&approvals=0");
  await expect(page.getByText("Not connected")).toBeVisible();
  await page.getByRole("button", { name: "Connect Google" }).click();
  await expect.poll(() => page.evaluate(() => window.opened)).toEqual(["https://accounts.google.com/o/oauth2/v2/auth?state=s"]);

  await page.goto("/e2e/google-connections.html");
  const gmail = page.locator("article.google-conn-connector[data-connector=gmail]");
  await expect(page.locator(".google-conn-account")).toContainText("alex.martin@example.com");
  await expect(gmail).toContainText("Read only");
  await expect(gmail.locator("code")).toHaveText(["gmail.readonly"]);
  await page.locator("article.google-conn-write[data-connector=gmail]").getByRole("switch").click();
  expect((await calls(page)).find((call) => call.url === "/api/google/connectors").body).toEqual({ connectors: { gmail: { write: true } } });
  await expect(page.getByRole("status")).toBeVisible();
  await expect(page.getByRole("button", { name: "Grant access" })).toBeVisible();

  const approval = page.locator("article.google-conn-approval").first();
  await expect(approval).toContainText("Writer wants to send an email");
  await expect(approval).toContainText("lea@example.com");
  const ending = approval.getByText("The last paragraph.");
  const shownWhole = () => ending.evaluate((node) => node.scrollHeight <= node.clientHeight + 1);
  expect(await shownWhole()).toBe(false);
  await approval.getByRole("button", { name: "Show all" }).click();
  expect(await shownWhole()).toBe(true);
  await approval.getByRole("button", { name: "Approve" }).click();
  expect((await calls(page)).some((call) => call.url === "/api/google/approvals/ap1/approve" && call.method === "POST")).toBe(true);
  await expect(page.locator("article.google-conn-approval")).toHaveCount(1);

  await page.getByRole("button", { name: "Disconnect" }).click();
  await expect(page.getByText("Not connected")).toBeVisible();
});

test("the conversation card denies a calendar invite", async ({ page }) => {
  await page.goto("/e2e/google-connections.html?view=conversation");
  const card = page.getByRole("region", { name: "Writer wants to create an event" });
  await expect(card).toContainText("Guests are emailed");
  await card.getByRole("button", { name: "Deny" }).click();
  await expect(card).toHaveCount(0);
  expect((await calls(page)).some((call) => call.url === "/api/google/approvals/ap2/deny")).toBe(true);
});
