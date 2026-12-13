// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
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

test("an admin who has not set up Google is sent to Administration, which shows the redirect address to copy", async ({ page }) => {
  await page.goto("/e2e/google-connections.html?unconfigured=1");
  await page.getByRole("button", { name: "Set up Google" }).click();
  await expect.poll(() => page.evaluate(() => window.openedAdmin)).toBe(true);

  await page.goto("/e2e/google-connections.html?view=admin&unconfigured=1");
  await expect(page.locator(".nyadm-google-guide")).toHaveAttribute("open", "");
  await expect(page.locator(".nyadm-google-guide")).toContainText(/\/api\/google\/oauth\/callback/);
  await page.getByRole("textbox", { name: "Client ID" }).fill("5678-efgh.apps.googleusercontent.com");
  await page.getByLabel("Client secret").fill("GOCSPX-secret");
  await page.getByRole("button", { name: "Save" }).click();
  const saved = (await calls(page)).find((call) => call.method === "PUT").body;
  expect(saved).toMatchObject({ clientId: "5678-efgh.apps.googleusercontent.com", clientSecret: "GOCSPX-secret", clientType: "web" });
  await expect(page.getByRole("status")).toBeVisible();
  await expect(page.locator("body")).not.toContainText("GOCSPX-secret");
});

test("the conversation card denies a calendar invite", async ({ page }) => {
  await page.goto("/e2e/google-connections.html?view=conversation");
  const card = page.getByRole("region", { name: "Writer wants to create an event" });
  await expect(card).toContainText("Guests are emailed");
  await card.getByRole("button", { name: "Deny" }).click();
  await expect(card).toHaveCount(0);
  expect((await calls(page)).some((call) => call.url === "/api/google/approvals/ap2/deny")).toBe(true);
});

// The switch track is 20 px; its label row is the touch target, as in the other settings specs.
const IGNORE = [".ny-switch"];
const VIEWS = [
  ["settings", "", ".settings-list"],
  ["settings-unconfigured", "&unconfigured=1", ".settings-list"],
  ["admin", "&view=admin", ".nyadm-google"],
  ["admin-guide", "&view=admin&unconfigured=1", ".nyadm-google"],
  ["conversation", "&view=conversation", ".google-e2e-conversation"],
];
for (const [w, h] of [[1280, 860], [390, 844]]) for (const theme of ["dark", "light"]) test(`audit ${w} ${theme}`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: h });
  await seedStorage(page, { lang: "en", theme });
  const issues = [];
  for (const [name, query, scope] of VIEWS) {
    await page.goto(`/e2e/google-connections.html?x=1${query}`);
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    await expect(page.locator(scope).first()).toBeVisible();
    await page.waitForTimeout(150);
    await page.screenshot({ path: shotPath(`google-${name}-${w}-${theme}.png`), fullPage: true });
    issues.push(...(await auditUi(page, { scope, touchMin: w < 760 ? 40 : 36, ignore: IGNORE })).map((issue) => `${name}: ${typeof issue === "string" ? issue : JSON.stringify(issue)}`));
  }
  await page.goto("/e2e/google-connections.html?delay=4000");
  await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
  await expect(page.locator(".google-conn-skeleton")).toBeVisible();
  issues.push(...(await auditUi(page, { scope: ".settings-list", touchMin: w < 760 ? 40 : 36, ignore: IGNORE })).map((issue) => `loading: ${typeof issue === "string" ? issue : JSON.stringify(issue)}`));
  expect(issues).toEqual([]);
});
