// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { shotPath } from "./helpers/shots.mjs";
import { allowClipboard } from "./helpers/clipboard.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { auditUi } from "./ui-audit.mjs";

const SHOTS = ".data/e2e-results/chrome-extension-settings";

test("connect a browser with a one-time code, then disconnect a paired one", async ({ page, context }) => {
  await allowClipboard(context);
  await seedStorage(page, { lang: "en" });
  await page.goto("/e2e/chrome-extension-settings.html");
  await expect(page.locator(".nya-token", { hasText: "Chrome · Work laptop" })).toBeVisible();
  await page.getByRole("button", { name: "Connect a browser" }).click();
  await expect(page.getByTestId("chrome-extension-code")).toHaveText("K7Q2M-XH9PA");
  await expect(page.getByRole("status")).toContainText("never asks for your password");
  await page.getByRole("button", { name: "Copy link" }).click();
  const origin = new URL(page.url()).origin;
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${origin}/#extension-pair=K7Q2M-XH9PA`);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("chrome-extension-code")).toHaveCount(0);
  expect((await page.evaluate(() => window.apiCalls)).some((call) => call.method === "DELETE" && call.url === "/api/extension/pairing-codes")).toBe(true);

  const row = page.locator(".nya-token", { hasText: "Work laptop" });
  await row.getByRole("button", { name: "Disconnect" }).click();
  await row.getByRole("button", { name: /Confirm/ }).click();
  await expect(page.getByText("No browser connected yet.")).toBeVisible();
});

test("a browser that requested access from the extension is approved from Noyau", async ({ page }) => {
  await seedStorage(page, { lang: "en" });
  await page.goto("/e2e/chrome-extension-settings.html?requests=1");
  const request = page.getByTestId("chrome-extension-requests");
  await expect(request).toContainText("Chrome on Linux asks to connect");
  await expect(request.getByTestId("chrome-extension-request-code")).toHaveText("K7Q-2MX");
  await request.getByTestId("chrome-extension-approve").click();
  await expect(request).toHaveCount(0);
  expect((await page.evaluate(() => window.apiCalls)).some((call) => call.method === "POST" && call.url === "/api/extension/pair-requests/req1/approve")).toBe(true);
  await expect(page.locator(".nya-token", { hasText: "Chrome · Chrome on Linux" })).toBeVisible({ timeout: 8000 });
});

for (const width of [1280, 390]) {
  test(`an account that does not see the code types the one its browser shows (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await seedStorage(page, { lang: "en" });
    await page.goto("/e2e/chrome-extension-settings.html?requests=1&member=1");
    const request = page.getByTestId("chrome-extension-requests");
    await expect(request.getByTestId("chrome-extension-request-code")).toHaveCount(0);
    await expect(request.getByTestId("chrome-extension-approve")).toBeDisabled();
    await request.getByTestId("chrome-extension-request-input").fill("k7q-2mx");
    expect(await auditUi(page, { scope: ".nyce" })).toEqual([]);
    await request.screenshot({ path: `${SHOTS}/type-code-${width}.png` });
    await request.getByTestId("chrome-extension-approve").click();
    await expect(request).toHaveCount(0);
    const call = (await page.evaluate(() => window.apiCalls)).find((entry) => entry.url === "/api/extension/pair-requests/req1/approve");
    expect(JSON.parse(call.body)).toEqual({ code: "k7q-2mx" });
  });
}

for (const [width, theme] of [[1280, "dark"], [1280, "light"], [390, "dark"], [390, "light"]]) {
  test(`chrome extension settings pass the audit at ${width} px (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await seedStorage(page, { lang: "en" });
    await page.goto(`/e2e/chrome-extension-settings.html?requests=1&chrome=0${theme === "light" ? "&theme=light" : ""}`);
    await expect(page.getByText("Work laptop")).toBeVisible();
    await expect(page.getByTestId("chrome-extension-request-code")).toBeVisible();
    expect(await auditUi(page, { scope: ".nyce" })).toEqual([]);
    await page.getByRole("button", { name: "Connect a browser" }).click();
    await expect(page.getByTestId("chrome-extension-code")).toBeVisible();
    expect(await auditUi(page, { scope: ".nyce" })).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: `${SHOTS}-${width}-${theme}.png`, fullPage: true });
  });
}

test("Chrome for agents: live status of this computer's Chrome and of each engine, one click sets up Codex", async ({ page }) => {
  await seedStorage(page, { lang: "en" });
  await page.goto("/e2e/chrome-extension-settings.html?chrome=0");
  const zone = page.getByTestId("chrome-agents");
  await expect(zone.getByTestId("chrome-agents-noyau")).toHaveAttribute("data-ready", "no");
  await expect(zone.getByTestId("chrome-agents-noyau")).toContainText("Not connected");
  await expect(zone.getByRole("link", { name: "Install" }).first()).toHaveAttribute("href", /chrome-extension/);
  await expect(zone.getByTestId("chrome-agents-claude")).toHaveAttribute("data-ready", "yes");
  await expect(zone.getByTestId("chrome-agents-codex")).toHaveAttribute("data-ready", "no");
  await zone.getByTestId("chrome-agents-codex").getByRole("button", { name: "Set up" }).click();
  await expect(zone.getByTestId("chrome-agents-codex")).toHaveAttribute("data-ready", "yes");
  await expect(zone.getByTestId("chrome-agents-codex")).toContainText("chrome-devtools");
  await page.getByRole("button", { name: "Connect a browser" }).click();
  await expect(page.getByTestId("chrome-extension-code")).toBeVisible();
});

for (const accounts of ["mixed", "year"]) {
  test(`Chrome for agents: each Claude account says whether it can use Claude in Chrome (${accounts})`, async ({ page }) => {
    await seedStorage(page, { lang: "en" });
    const isYearOnly = accounts === "year";
    const claude = page.getByTestId("chrome-agents-claude");
    const rows = page.getByTestId("chrome-claude-account");
    for (const [width, theme] of [[1280, "dark"], [1280, "light"], [390, "dark"], [390, "light"]]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/e2e/chrome-extension-settings.html?accounts=${accounts}&theme=${theme === "light" ? "light" : ""}`);
      await expect(rows).toHaveCount(isYearOnly ? 1 : 4);
      await waitForAnimations(page);
      expect(await auditUi(page, { scope: "[data-testid=chrome-agents]" }), `${width} ${theme}`).toEqual([]);
      const nameLeft = (row) => row.locator("strong").evaluate((element) => Math.round(element.getBoundingClientRect().left));
      expect(await nameLeft(rows.first()), "names line up under their engine").toBe(await nameLeft(claude));
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.getByTestId("chrome-agents").screenshot({ path: `${SHOTS}-accounts-${accounts}-${width}-${theme}.png` });
    }
    await expect(claude).toHaveAttribute("data-ready", isYearOnly ? "no" : "yes");
    await expect(claude).toContainText(isYearOnly ? "works on none of your accounts" : "works on 1 of 4 accounts");
    const year = rows.first();
    await expect(year).toContainText("To use it, sign in again every week.");
    if (!isYearOnly) await expect(rows.nth(2).getByRole("button")).toHaveCount(0);

    // The usual sign-in is asked for straight away: the choice is already made in the window.
    await year.getByRole("button", { name: /^Sign in again/ }).click();
    await expect(page.getByRole("dialog")).toContainText("Claude · first.person");
    await expect(year).toHaveAttribute("data-chrome", "ready");
    const call = (await page.evaluate(() => window.apiCalls)).find((entry) => entry.method === "POST" && entry.url.startsWith("/api/setup/accounts"));
    expect(JSON.parse(call.body)).toEqual({ keepChrome: true });
  });
}

test("Chrome for agents: one click installs Noyau for Chrome in a browser of this computer, another computer gets a zip", async ({ page }) => {
  await seedStorage(page, { lang: "en" });
  await page.goto("/e2e/chrome-extension-settings.html?chrome=0");
  const zone = page.getByTestId("chrome-agents");
  const row = zone.getByTestId("chrome-local-chrome");
  await expect(row).toHaveAttribute("data-installed", "no");
  await expect(row).toContainText("Google Chrome does not let Noyau add it");
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    // After the light-theme reload the section renders later under load: audit it once it is there.
    await expect(page.getByTestId("chrome-agents")).toBeVisible();
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: "[data-testid=chrome-agents]" })).toEqual([]);
  }
  await row.getByTestId("chrome-local-install-chrome").click();
  // Nothing claims success before the extension answers: the folder to load by hand is shown meanwhile.
  await expect(row.getByTestId("chrome-local-manual")).toContainText("/chrome-extension/chrome");
  await expect(row).toContainText("not installed yet: load it in Chrome");
  await expect(row).toHaveAttribute("data-installed", "no");
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await auditUi(page, { scope: "[data-testid=chrome-agents]" })).toEqual([]);
    await page.screenshot({ path: shotPath(`chrome-manual-load-${width}.png`), fullPage: true });
  }
  await expect(row).toHaveAttribute("data-installed", "yes", { timeout: 20_000 });
  await expect(row).toContainText("Version 0.4.0 · Connected");
  const install = (await page.evaluate(() => window.apiCalls)).find((call) => call.url.endsWith("/install"));
  expect(install.method).toBe("POST");
  await row.getByRole("button", { name: "Remove" }).click();
  await expect(row).toHaveAttribute("data-installed", "no");
  await expect(zone.getByTestId("chrome-other-computer").getByRole("link", { name: "Download" })).toHaveAttribute("href", "/api/chrome-agents/extension.zip");
});

test("Chrome for agents: sites allowed once for every agent are listed, and Remove makes them ask again", async ({ page }) => {
  await seedStorage(page, { lang: "en" });
  await page.goto("/e2e/chrome-extension-settings.html?chrome=0");
  const sites = page.getByTestId("chrome-allowed-site");
  await expect(sites).toHaveCount(2);
  await expect(sites.first()).toContainText("x.com");
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    // After the light-theme reload the section renders later under load: audit it once it is there.
    await expect(page.getByTestId("chrome-agents")).toBeVisible();
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: "[data-testid=chrome-agents]" })).toEqual([]);
  }
  await sites.first().getByRole("button", { name: "Remove" }).click();
  await expect(sites).toHaveCount(1);
  await expect(sites.first()).not.toContainText("x.com");
});

test("Chrome for agents: agents open sites on their own by default; Ask before a new site turns the Allow back on", async ({ page }) => {
  await seedStorage(page, { lang: "en" });
  await page.goto("/e2e/chrome-extension-settings.html?chrome=0");
  const row = page.getByTestId("chrome-ask-first");
  const toggle = row.getByRole("switch", { name: "Ask before an agent opens a new site" });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(row).toContainText("accept cookie banners and terms on their own");
  for (const [width, theme] of [[1280, "dark"], [390, "dark"], [1280, "light"], [390, "light"]]) {
    if (theme === "light" && width === 1280) await page.goto("/e2e/chrome-extension-settings.html?chrome=0&theme=light");
    await page.setViewportSize({ width, height: 900 });
    // After the light-theme reload the section renders later under load: audit it once it is there.
    await expect(page.getByTestId("chrome-agents")).toBeVisible();
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: "[data-testid=chrome-agents]" })).toEqual([]);
    await row.screenshot({ path: `${SHOTS}-ask-first-${width}-${theme}.png` });
  }
  await toggle.click();
  await expect(row).toHaveAttribute("data-on", "yes");
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(row).toContainText("each new site waits for your Allow");
  const call = (await page.evaluate(() => window.apiCalls)).find((entry) => entry.url === "/api/chrome-agents/ask-first");
  expect(call.method).toBe("PUT");
});
