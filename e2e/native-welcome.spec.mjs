// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

const SPKI = "q1w2e3r4t5y6u7i8o9p0a1s2d3f4g5h6j7k8l9z0x1c=";

test("allowed on the computer: the key is pinned, the token kept and Noyau opens", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/e2e/native-welcome.html?store=1&wifi=1");
  await page.getByRole("button", { name: /Bureau/ }).click();
  await expect(page.locator(".native-pair__code")).toBeVisible();
  await page.evaluate(() => window.approve());
  await expect(page.getByRole("heading", { name: "Connexion demandée" })).toBeVisible();
  expect(await page.evaluate(() => [window.pinned, window.token])).toEqual([["https://192.168.1.8:4243", SPKI], "device-token"]);
});

test("another key on the other port: no switch and no token", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto("/e2e/native-welcome.html?store=1&ports=1&other=1");
  await expect(page.getByRole("heading", { name: "192.168.1.8 est injoignable" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("noyau:token"))).toBeNull();
});
