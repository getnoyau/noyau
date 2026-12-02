// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

test.use({ serviceWorkers: "block", locale: "es-MX" });
const logout = async (page) => page.route("**/api/**", (route) => route.fulfill({ status: new URL(route.request().url()).pathname === "/api/auth/session" ? 401 : 200, contentType: "application/json", body: "{}" }));

test("connexion : langue du navigateur, quatre langues sous leur nom natif, choix gardé", async ({ page }) => {
  await logout(page);
  await page.goto("/");
  // Navigateur en espagnol, aucun choix enregistré : l'écran s'ouvre en espagnol.
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  const picker = page.getByRole("button", { name: "Idioma" });
  await expect(picker).toHaveText("ES");
  await picker.click();
  const list = page.getByRole("listbox");
  await expect(list.getByRole("option")).toHaveText(["Français", "English", "Español", "Deutsch"]);
  await list.getByRole("option", { name: "Deutsch" }).click();
  // Changer de langue recharge l'application : le serveur de dev réévalue tous les modules.
  await expect(page.locator("html")).toHaveAttribute("lang", "de", { timeout: 30000 });
  await expect(page.getByRole("button", { name: "Anmelden", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Sprache" })).toHaveText("DE", { timeout: 30000 });
});

test("page hors ligne : sélecteur à quatre langues", async ({ page }) => {
  await page.goto("/offline.html");
  await expect(page.locator("#lang")).toHaveValue("es");
  await expect(page.locator("h1")).toHaveText("Servidor inaccesible");
  await page.locator("#lang").selectOption("de");
  await expect(page.locator("h1")).toHaveText("Server nicht erreichbar");
});
