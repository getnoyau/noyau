// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { CDP_ONLY } from "./helpers/touch.mjs";
import sharp from "sharp";
import { auditUi } from "./ui-audit.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

// Profile photo in Settings > My account (demo mode, neutral demo photo): shown, cropped, uploaded, removed.
test.use({ serviceWorkers: "block" });
const CASES = [
  { width: 1280, theme: "noyau" },
  { width: 1280, theme: "light" },
  { width: 390, theme: "noyau" },
  { width: 390, theme: "light" },
];

const open = async (browser, { width, theme }) => {
  const phone = width < 760;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, locale: "fr-FR", serviceWorkers: "block" });
  const page = await context.newPage();
  await page.addInitScript((value) => {
    localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1");
    localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:demo-theme", value);
  }, theme);
  await page.goto("/?demo=1&view=settings&section=compte");
  await page.locator(".ny-avatar-row").waitFor({ timeout: 30_000 });
  return { context, page, phone };
};

const photo = () => sharp({ create: { width: 640, height: 400, channels: 3, background: { r: 90, g: 140, b: 210 } } }).png().toBuffer();

for (const item of CASES) {
  test(`profile photo ${item.width} px, ${item.theme}: display, crop, upload, removal`, async ({ browser, browserName }) => {
    test.skip(item.width < 760 && browserName !== "chromium", CDP_ONLY);
    const { context, page, phone } = await open(browser, item);
    const row = page.locator(".ny-avatar-row");
    const touchMin = phone ? 40 : 32;
    await expect(row.locator(".ny-avatar-preview img.ny-avatar-photo")).toBeVisible();
    await expect(page.locator(".my-account-row .setting-symbol img.ny-avatar-photo")).toBeVisible();
    if (!phone) await expect(page.locator(".profile-chip img.ny-avatar-photo")).toBeVisible();
    if (!phone) {
      const arrow = await page.locator(".profile-chip i svg").boundingBox();
      expect(Math.round(arrow.width), "the arrow of the account menu is readable").toBeGreaterThanOrEqual(16);
      const name = page.locator(".profile-chip strong");
      expect(await name.evaluate((node) => [node.textContent, node.scrollWidth > node.clientWidth]), "a short name is not cut").toEqual(["Alex", false]);
      expect(await auditUi(page, { scope: ".ny-sidebar-foot" })).toEqual([]);
      await page.locator(".ny-sidebar-foot").screenshot({ path: test.info().outputPath(`account-menu-${item.width}-${item.theme}.png`) });
    }
    // The camera button is for touch screens only.
    await expect(row.getByRole("button", { name: "Appareil photo" })).toBeVisible({ visible: phone });
    expect(await auditUi(page, { scope: ".ny-avatar-row", touchMin })).toEqual([]);
    await row.screenshot({ path: test.info().outputPath(`avatar-row-${item.width}-${item.theme}.png`) });

    await row.locator('input[type=file]:not([capture])').setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: await photo() });
    const dialog = page.getByRole("dialog", { name: "Recadrer la photo" });
    await expect(dialog).toBeVisible();
    const frame = dialog.locator(".ny-avatar-crop-frame img");
    await expect(frame).toBeVisible();
    const slider = dialog.getByRole("slider");
    await slider.fill("2");
    // The phone sheet slides up: measure once it has settled.
    await waitForAnimations(dialog);
    const box = await dialog.locator(".ny-avatar-crop-frame").boundingBox();
    const before = await frame.evaluate((node) => node.style.transform);
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    if (phone) {
      // A real finger drag on phones.
      const cdp = await page.context().newCDPSession(page);
      const touch = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points });
      await touch("touchStart", [{ x, y }]);
      for (let step = 1; step <= 4; step += 1) await touch("touchMove", [{ x: x + step * 8, y: y + step * 3 }]);
      await touch("touchEnd", []);
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 30, y + 10, { steps: 4 });
      await page.mouse.up();
    }
    expect(await frame.evaluate((node) => node.style.transform)).not.toBe(before);
    expect(await auditUi(page, { scope: ".ny-avatar-crop", touchMin, ignore: ["input[type=range]"] })).toEqual([]);
    await dialog.screenshot({ path: test.info().outputPath(`avatar-crop-${item.width}-${item.theme}.png`) });
    await dialog.getByRole("button", { name: "Enregistrer" }).click();
    await expect(dialog).toBeHidden();
    await expect(row.locator(".ny-avatar-preview img")).toHaveAttribute("src", /^blob:/);

    await row.getByRole("button", { name: "Retirer" }).click();
    await expect(row.locator(".ny-avatar-preview img")).toHaveCount(0);
    await expect(row.locator(".ny-avatar-preview")).toHaveText("A");
    await expect(page.locator(".my-account-row .setting-symbol")).toHaveText("A");
    expect(await auditUi(page, { scope: ".ny-avatar-row", touchMin })).toEqual([]);
    await context.close();
  });
}

test("an SVG file is refused before any cropping", async ({ browser }) => {
  const { context, page } = await open(browser, { width: 1280, theme: "noyau" });
  const row = page.locator(".ny-avatar-row");
  await row.locator('input[type=file]:not([capture])').setInputFiles({ name: "x.svg", mimeType: "image/svg+xml", buffer: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>") });
  await expect(row.getByRole("alert")).toHaveText("Format non pris en charge : PNG, JPEG ou WebP.");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await context.close();
});
