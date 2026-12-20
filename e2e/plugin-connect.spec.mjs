// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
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

test("a key asked for one project names that project, apart from the vault it comes from", async ({ page }) => {
  const card = await open(page, "&project");
  await expect(card.locator("dt")).toHaveText(["Plugin", "Service", "Project", "Vault", "Secret"]);
  await expect(card.locator("dd")).toHaveText(["Social", "Zernio", "Beacon", "Atlas", "Zernio · API key"]);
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

test("a value the plugin refuses stays on screen until it is closed", async ({ page }) => {
  const card = await open(page, "&fails");
  await card.getByRole("button", { name: "Allow" }).click();
  await expect(card).toContainText("Not connected");
  await expect(card.getByRole("alert")).toContainText("Social did not accept this value.");
  await expect(card.getByRole("button")).toHaveText(["Close"]);
  await card.getByRole("button", { name: "Close" }).click();
  await expect(card).toHaveCount(0);
});

for (const width of [1280, 390]) for (const theme of ["noyau", "light"]) test(`connect card audit ${width} ${theme}`, async ({ page }) => {
  await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
  const issues = [];
  for (const [name, query] of [["ready", ""], ["project", "&project"], ["locked", "&locked"], ["failed", "&fails"], ["long", "&locked&long"], ["pseudo", "&locked&lang=en-XA"]]) {
    const card = await open(page, `&theme=${theme}${query}`);
    if (name === "failed") {
      await card.getByRole("button", { name: "Allow" }).click();
      await expect(card.getByRole("alert")).toBeVisible();
    }
    await page.screenshot({ path: shotPath(`plugin-connect-${name}-${width}-${theme}.png`) });
    issues.push(...(await auditUi(page, { scope: "[data-testid=plugin-connect-card]" })).map((issue) => `${name}: ${JSON.stringify(issue)}`));
  }
  expect(issues).toEqual([]);
});
