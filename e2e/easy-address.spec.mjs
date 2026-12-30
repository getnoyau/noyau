// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

const SIZES = [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]];
const audit = async (page, width) => { await page.mouse.move(0, 0); expect(await auditUi(page, { scope: ".nyadm", touchMin: width < 500 ? 40 : undefined })).toEqual([]); };
async function open(page, name, width, theme) {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
  await page.goto(`/e2e/easy-address.html?theme=${theme}&case=${name}`);
  await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
  const card = page.getByTestId("easy-address");
  await expect(card).toBeVisible();
  return card;
}

for (const [width, theme] of SIZES) test(`Easy address: read the changes, confirm, turn on, turn off (${width}px, ${theme})`, async ({ page }) => {
  const card = await open(page, "off", width, theme);
  await audit(page, width);
  await card.screenshot({ path: shotPath(`easy-address-off-${width}-${theme}.png`) });
  await card.getByRole("button", { name: "Set up" }).click();
  await expect(card).toContainText("Noyau will open at https://noyau.local");
  await expect(card).toContainText("/etc/hosts");
  await audit(page, width);
  await card.screenshot({ path: shotPath(`easy-address-confirm-${width}-${theme}.png`) });
  await card.getByLabel("Confirm your password").fill("wrong");
  await card.getByRole("button", { name: "Turn on", exact: true }).click();
  await expect(card.getByRole("alert")).toBeVisible();
  await card.getByLabel("Confirm your password").fill("right");
  await card.getByRole("button", { name: "Turn on", exact: true }).click();
  await expect(card).toContainText("Answer the window on this computer");
  await audit(page, width);
  await expect(card).toHaveAttribute("data-state", "active", { timeout: 10_000 });
  await expect(card).toContainText("Restart your browsers once");
  await audit(page, width);
  await card.screenshot({ path: shotPath(`easy-address-active-${width}-${theme}.png`) });
  await card.getByRole("button", { name: "Turn off" }).click();
  await audit(page, width);
  await card.getByLabel("Confirm your password").fill("right");
  await card.getByRole("button", { name: "Turn off" }).click();
  await expect(card).toHaveAttribute("data-state", "off", { timeout: 10_000 });
});

const STATES = {
  partial: "Another Noyau answers at this address.", active: "Only this computer can open it", away: "You are on another device.", bare: "Run this command in a terminal", unsupported: "Noyau runs in a container here.",
};
for (const [name, words] of Object.entries(STATES)) for (const width of [1280, 390]) test(`Easy address: ${name} (${width}px)`, async ({ page }) => {
  const card = await open(page, name, width, "noyau");
  await expect(card).toContainText(words);
  if (["away", "bare"].includes(name)) { await expect(card).toContainText("noyau easy-address enable"); await expect(card.getByRole("button", { name: "Set up" })).toHaveCount(0); }
  if (name === "unsupported") await expect(card.getByRole("button")).toHaveCount(0);
  await audit(page, width);
  await card.screenshot({ path: shotPath(`easy-address-${name}-${width}.png`) });
});

test("Easy address: nothing is shown where it is not offered yet", async ({ page }) => {
  await page.goto("/e2e/easy-address.html?case=notOffered");
  await expect(page.locator(".nyadm")).toBeAttached();
  await expect(page.locator(".nyadm")).toBeEmpty();
});

for (const [name, words] of [["taken", "Another program already uses port 443"], ["managed", "Firefox was left alone"], ["refused", "did not give its agreement"]]) for (const width of [1280, 390]) test(`Easy address: ${name} is said (${width}px)`, async ({ page }) => {
  const card = await open(page, name, width, "noyau");
  await card.getByRole("button", { name: "Set up" }).click();
  if (name === "refused") { await card.getByLabel("Confirm your password").fill("right"); await card.getByRole("button", { name: "Turn on", exact: true }).click(); }
  await expect(card).toContainText(words, { timeout: 10_000 });
  await expect(card).toHaveAttribute("data-state", "off");
  await audit(page, width);
  await card.screenshot({ path: shotPath(`easy-address-${name}-${width}.png`) });
});

for (const [width, theme] of SIZES) test(`Other devices are told to trust the easy address (${width}px, ${theme})`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
  const fingerprint = Array.from({ length: 32 }, (_, index) => (index * 7 + 16).toString(16).toUpperCase()).join(":");
  await page.route("**/api/easy-address/device", (route) => route.fulfill({ json: { url: "https://noyau.local", label: "Noyau noyau.local 1a2b3c", fingerprint } }));
  await page.goto(`/e2e/connect-phone.html?theme=${theme}`);
  await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
  const head = page.getByTestId("trust-certificate");
  await expect(head).toContainText("Open Noyau at https://noyau.local");
  await head.getByRole("button", { name: "Set up" }).click();
  await expect(page.getByRole("link", { name: "Download the certificate" })).toHaveAttribute("href", "/noyau-easy.cer");
  await expect(page.locator(".nytc-print")).toHaveText(fingerprint);
  for (const system of ["ios", "android", "mac", "windows"]) {
    await page.getByLabel("Device to set up").selectOption(system);
    expect(await auditUi(page, { scope: ".settings-list" })).toEqual([]);
  }
  await page.getByLabel("Device to set up").selectOption("ios");
  await expect(page.locator(".nytc-steps")).toContainText("turn on Noyau noyau.local 1a2b3c");
  await page.screenshot({ path: shotPath(`easy-address-device-${width}-${theme}.png`), fullPage: true });
});

test("The panel is in Administration > Remote access", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
  await page.goto("/?demo=1&view=admin&section=exterieur");
  const card = page.getByTestId("easy-address");
  await expect(card).toBeVisible({ timeout: 30_000 });
  expect(await auditUi(page, { scope: ".nyez" })).toEqual([]);
  await page.screenshot({ path: shotPath("easy-address-page.png") });
});
