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

for (const [width, theme] of SIZES.slice(0, 1)) test(`Easy address: read the changes, confirm, turn on, turn off (${width}px, ${theme})`, async ({ page }) => {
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
