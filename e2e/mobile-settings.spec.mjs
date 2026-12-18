// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { onPageError } from "./helpers/page-errors.mjs";
test.use({ locale: "fr-FR", serviceWorkers: "block" });

test("settings show real APK link, unavailable IPA and no fake web biometrics", async ({ page }) => {
  const errors = []; onPageError(page, (error) => errors.push(error.message));
  await page.goto("/e2e/mobile-settings.html");
  await expect(page.getByRole("link", { name: "Télécharger APK" })).toHaveAttribute("href", "/api/mobile/releases/android/file");
  await expect(page.getByText("Version de test signée debug", { exact: false })).toBeVisible();
  // Unpublished build: a quiet badge, not a dead button.
  await expect(page.locator(".mobile-release-row").filter({ hasText: "IPA" }).getByText("Non publiée")).toBeVisible();
  await expect(page.getByRole("button", { name: /IPA indisponible/ })).toHaveCount(0);
  await expect(page.getByText(/signature Apple et une archive Xcode/)).toBeVisible();
  // Browser: no fake native biometric button, but passkeys, unavailable on an IP address.
  await expect(page.getByRole("button", { name: "Activer", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Ajouter cet appareil" })).toBeDisabled();
  await expect(page.getByText(/ouvrez Noyau en HTTPS avec son nom de domaine/)).toBeVisible(); expect(errors).toEqual([]);
});
