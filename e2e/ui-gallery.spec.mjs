// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

const VIEWPORTS = [{ width: 1280, height: 900 }, { width: 390, height: 844 }];
const THEMES = ["noyau", "light"];

for (const viewport of VIEWPORTS) {
  for (const theme of THEMES) {
    test(`ui gallery passes the audit and matches its baseline at ${viewport.width} px, ${theme}`, async ({ page, browserName }) => {
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.setViewportSize(viewport);
      await page.goto(`/e2e/ui-gallery.html?theme=${theme}`);
      await expect(page.getByTestId("gallery")).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      expect(await auditUi(page, { scope: ".gallery" })).toEqual([]);
      // Baselines are Chromium renders; other engines still run the audit.
      if (browserName === "chromium") await expect(page).toHaveScreenshot(`gallery-${viewport.width}-${theme}.png`, { fullPage: true, animations: "disabled", maxDiffPixelRatio: 0.01 });
      expect(errors).toEqual([]);
    });
  }
}

for (const density of ["compact", "spacious"]) {
  test(`ui gallery passes the audit in the ${density} density`, async ({ page }) => {
    await page.goto(`/e2e/ui-gallery.html?density=${density}`);
    await expect(page.getByTestId("gallery")).toBeVisible();
    expect(await auditUi(page, { scope: ".gallery" })).toEqual([]);
  });
}

test("ui gallery controls work from the keyboard", async ({ page }) => {
  await page.goto("/e2e/ui-gallery.html");

  const density = page.getByRole("radiogroup", { name: "Density md" });
  const comfortable = density.getByRole("radio", { name: "Comfortable" });
  await expect(comfortable).toHaveAttribute("aria-checked", "true");
  await expect(comfortable).toHaveAttribute("tabindex", "0");
  await comfortable.focus();
  await page.keyboard.press("ArrowRight");
  await expect(density.getByRole("radio", { name: "Spacious" })).toHaveAttribute("aria-checked", "true");
  await expect(density.getByRole("radio", { name: "Spacious" })).toBeFocused();
  await page.keyboard.press("Home");
  await expect(density.getByRole("radio", { name: "Compact" })).toHaveAttribute("aria-checked", "true");

  const toggle = page.getByRole("switch", { name: "Disabled switch" });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.focus();
  await page.keyboard.press("Space");
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("switch", { name: "Locked on" })).toBeDisabled();

  const tabs = page.getByRole("tablist", { name: "Gateway" });
  await tabs.getByRole("tab", { name: /My keys/ }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(tabs.getByRole("tab", { name: "Usage" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("End");
  await expect(tabs.getByRole("tab", { name: "Connect a tool" })).toHaveAttribute("aria-selected", "true");

  const filter = page.getByRole("button", { name: "All projects" });
  await expect(filter).toHaveAttribute("aria-pressed", "true");
  await filter.click();
  await expect(filter).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Remove 2 hours" }).click();
  await expect(page.getByText("2 hours", { exact: true })).toHaveCount(0);

  const address = page.getByRole("textbox", { name: "Server address" });
  await expect(address).toHaveAttribute("aria-invalid", "true");
  await expect(address).toHaveAccessibleDescription("Enter an address that starts with https://");
  await expect(page.getByRole("textbox", { name: "Name" })).toHaveAccessibleDescription("Shown to the other members.");

  const busy = page.getByRole("button", { name: "Saving" }).first();
  await expect(busy).toBeDisabled();
  await expect(busy).toHaveAttribute("aria-busy", "true");
});
