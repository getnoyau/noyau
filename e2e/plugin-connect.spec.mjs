// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";

test.beforeEach(async ({ page }) => { await seedStorage(page, { lang: "en" }); });

const posts = (page) => page.evaluate(() => window.apiCalls.filter((call) => call.method === "POST"));
const open = async (page, query = "") => {
  await page.goto(`/e2e/plugin-connect.html?x=1${query}`);
  const card = page.getByTestId("plugin-connect-card");
  await expect(card).toBeVisible();
  return card;
};

test("the card says what will be used and the owner allows it", async ({ page }) => {
  const card = await open(page);
  await expect(card).toContainText("Publisher wants to connect Zernio");
  await expect(card.locator("dd")).toHaveText(["Social", "Zernio", "Atlas", "Zernio · API key"]);
  await expect(card).toContainText("The agent never sees it.");
  await card.getByRole("button", { name: "Allow" }).click();
  await expect(card).toHaveCount(0);
  expect(await posts(page)).toEqual([{ url: "/api/plugin-connections/pcon-1/allow", method: "POST", body: {} }]);
});

test("the owner refuses", async ({ page }) => {
  const card = await open(page);
  await card.getByRole("button", { name: "Refuse" }).click();
  await expect(card).toHaveCount(0);
  expect((await posts(page)).map((call) => call.url)).toEqual(["/api/plugin-connections/pcon-1/refuse"]);
});

test("a locked vault is opened from the card, and a wrong password keeps the request", async ({ page }) => {
  const card = await open(page, "&locked");
  await expect(card).toContainText("The vault is locked.");
  const allow = card.getByRole("button", { name: "Unlock and allow" });
  await expect(allow).toBeDisabled();
  const password = card.getByLabel("Master password");
  await password.fill("wrong");
  await allow.click();
  await expect(card.getByRole("alert")).toHaveText("Wrong master password.");
  await expect(password).toHaveValue("");
  await password.fill("right");
  await password.press("Enter");
  await expect(card).toHaveCount(0);
  expect((await posts(page)).at(-1).url).toBe("/api/plugin-connections/pcon-1/allow");
});
