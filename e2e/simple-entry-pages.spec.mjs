// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { waitForStableBox } from "./helpers/settle.mjs";

// Entry pages (sign-in, first run, invitation, sign-up, connect a phone, phone app welcome): one screen, no scroll.
test.use({ serviceWorkers: "block", locale: "en-US" });

const SIZES = [[390, 844], [1280, 800]];
const SHOTS = process.env.ENTRY_SHOTS || "";

async function mockAuth(page, { setupNeeded = false, signup = "closed", oidc = false, invite = false } = {}) {
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    let status = 200; let json = {};
    if (url.pathname === "/api/auth/session") { status = 401; json = { error: "Unauthorized" }; }
    else if (url.pathname === "/api/auth/profiles") json = { profiles: [], picker: false, signup, setupNeeded, oidc: { enabled: oidc, providerName: "Acme SSO" } };
    else if (url.pathname === "/api/auth/invitation" && invite) json = { kind: "invite", profile: { id: "lou", name: "Lou" } };
    else status = 404;
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(json) });
  });
}

async function noScroll(page) {
  const size = await page.evaluate(() => ({ scroll: document.scrollingElement.scrollHeight, height: innerHeight }));
  expect(size.scroll, "page scrolls vertically").toBeLessThanOrEqual(size.height);
}

async function check(page, name, scope, { width, height }) {
  for (const theme of ["dark", "light"]) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme === "light" ? "light" : "noyau");
    await page.waitForTimeout(250);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${width}-${theme}.png` });
    await noScroll(page);
    expect(await auditUi(page, { scope })).toEqual([]);
  }
}

for (const [width, height] of SIZES) {
  test.describe(`${width}x${height}`, () => {
    test.beforeEach(async ({ page }) => { await page.setViewportSize({ width, height }); });

    test("sign-in: one primary path, the rest behind a disclosure", async ({ page }) => {
      await mockAuth(page, { signup: "open", oidc: true });
      await page.goto("/");
      await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
      await waitForStableBox(page.locator(".nyauth-card"));
      await expect(page.locator(".nyauth-attribution")).toHaveText("Powered by Noyau");
      await expect(page.getByRole("link", { name: /Acme SSO/ })).toBeHidden();
      await check(page, "login", ".nyauth", { width, height });
      await page.getByRole("button", { name: "Other ways to sign in" }).click();
      await expect(page.getByRole("link", { name: /Acme SSO/ })).toBeVisible();
      await expect(page.getByRole("button", { name: "Use the recovery key" })).toBeVisible();
      await check(page, "login-other", ".nyauth", { width, height });
    });

    test("first run: create the administrator account on one screen", async ({ page }) => {
      await mockAuth(page, { setupNeeded: true });
      await page.goto("/");
      await expect(page.getByRole("heading", { name: "Create the administrator account" })).toBeVisible();
      await waitForStableBox(page.locator(".nyauth-card"));
      await check(page, "first-run", ".nyauth", { width, height });
    });

    test("sign-up and invitation fit on one screen", async ({ page }) => {
      await mockAuth(page, { signup: "open" });
      await page.goto("/");
      await page.getByRole("button", { name: "Create an account" }).click();
      await expect(page.locator("#signup-name")).toBeVisible();
      await waitForStableBox(page.locator(".nyauth-card"));
      await check(page, "signup", ".nyauth", { width, height });
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await mockAuth(page, { invite: true, oidc: true });
      await page.goto("/?invite=abc");
      await expect(page.locator("#invite-password")).toBeVisible();
      await expect(page.getByRole("link", { name: "Continue with Acme SSO" })).toHaveAttribute("href", "/api/auth/oidc/start?invitation=abc");
      await waitForStableBox(page.locator(".nyauth-card"));
      await check(page, "invite", ".nyauth", { width, height });
    });

    test("connect a phone: one line, a QR code and a visible state", async ({ page }) => {
      await page.goto("/e2e/connect-phone.html");
      await page.getByRole("button", { name: "QR code" }).click();
      await expect(page.getByText("Scan with your phone's camera")).toBeVisible();
      await page.getByRole("button", { name: "Connect", exact: true }).click();
      await expect(page.getByTestId("connect-phone-state")).toContainText("Waiting for a phone");
      await check(page, "connect-phone", ".settings-list", { width, height });
      // The phone shows up: the code is compared in a dialog, then the state says it is connected.
      await page.evaluate(() => window.phoneArrives());
      await page.getByRole("dialog").getByRole("button", { name: "Allow" }).click();
      await expect(page.getByRole("status").filter({ hasText: "is connected" })).toBeVisible();
    });

    test("setup guide: each step fits, the quota choice folds away", async ({ page }) => {
      await page.goto("/e2e/setup-guide.html");
      await expect(page.getByRole("radiogroup", { name: "Profile" })).toBeVisible();
      await check(page, "setup-profile", ".setup-guide", { width, height });
      await page.locator(".setup-next").click();
      await expect(page.locator('.setup-engine[data-engine="claude"]')).toBeVisible();
      await expect(page.getByRole("radiogroup", { name: "Automatic switching" })).toBeHidden();
      await check(page, "setup-accounts", ".setup-guide", { width, height });
      await page.locator(".setup-next").click();
      await expect(page.locator(".setup-actions-end")).toBeVisible();
      await check(page, "setup-launch", ".setup-guide", { width, height });
    });

    test("phone app welcome: title, one sentence, the actions", async ({ page }) => {
      await page.goto("/e2e/native-welcome.html?store=1");
      await expect(page.getByRole("heading", { name: /Connect/ })).toBeVisible();
      await check(page, "native-first", ".native-welcome", { width, height });
      await page.goto("/e2e/native-welcome.html");
      await expect(page.getByRole("button", { name: /Continue offline/ })).toBeVisible();
      await check(page, "native-status", ".native-welcome", { width, height });
    });
  });
}

// Account: one entry point. Desktop: the avatar menu (account, devices, settings, sign out) and My account first in Settings.
async function signedIn(page) {
  const profile = { id: "owner", name: "Sam", theme: "noyau", primary: true, role: "admin", hasPassword: true };
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body = {};
    if (path === "/api/auth/session") body = { authenticated: true, profile };
    else if (path === "/api/profiles") body = { profiles: [profile], activeProfileId: profile.id };
    else if (path === "/api/sessions") body = { sessions: [], quotas: {}, assistants: {} };
    else if (path === "/api/projects") body = { projects: [] };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
}

test("desktop: the avatar menu is the account entry and My account comes first in Settings", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signedIn(page);
  await page.goto("/?view=settings");
  // The gear lands on General; My account heads the list and is what the avatar opens.
  await expect(page.locator("#reglages-general")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".ny-settings-group").first().locator("h3")).toHaveText("Account");
  await page.locator(".profile-chip").click();
  const menu = page.locator(".profile-menu");
  await expect(menu.getByRole("button")).toHaveText(["My account", "Devices", "Settings", "Administration", "Sign out"]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/account-menu-1280-dark.png` });
  expect(await auditUi(page, { scope: ".profile-menu" })).toEqual([]);
  await menu.getByRole("button", { name: "My account" }).click();
  await expect(page.locator("#account-name")).toBeVisible();
});

test("phone: the profile card is the only account entry in Settings", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signedIn(page);
  await page.goto("/?view=settings");
  const list = page.locator(".ny-m-settings-list");
  await expect(list.locator(".ny-m-profile-row")).toBeVisible({ timeout: 30_000 });
  await expect(list.locator('[data-section="compte"]')).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/account-phone-390-dark.png` });
  await list.locator(".ny-m-profile-row").first().click();
  await expect(page.locator('.ny-m-settings-page[data-section="compte"]')).toBeVisible();
});
