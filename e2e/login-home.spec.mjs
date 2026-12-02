// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

test.use({ serviceWorkers: "block" });
test("ordinary login clears stale Budget and logout/login returns to Accueil", async ({ page }) => {
  let authenticated = false; const profile = { id: "owner", name: "Test", theme: "noyau", primary: true, hasPassword: true };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url()); let status = 200; let body = {};
    if (url.pathname === "/api/auth/session") { status = authenticated ? 200 : 401; body = authenticated ? { authenticated: true, profile } : { error: "Non autorisé" }; }
    else if (url.pathname === "/api/auth/profiles") body = { profiles: [profile], primaryProfileId: profile.id };
    else if (url.pathname === "/api/auth") { authenticated = true; body = { ok: true, profile }; }
    else if (url.pathname === "/api/logout") { authenticated = false; body = { ok: true }; }
    else if (url.pathname === "/api/profiles") body = { profiles: [profile], activeProfileId: profile.id };
    else if (url.pathname === "/api/sessions") body = { sessions: [], quotas: {}, assistants: {} };
    else if (url.pathname === "/api/projects") body = { projects: [] };
    else if (url.pathname === "/api/config") body = { modules: { budget: true }, setupCompleted: true }; // Budget est désactivé par défaut sur une installation neuve.
    else if (url.pathname === "/api/modules") body = { modules: [], proposals: [] };
    else if (url.pathname === "/api/todos") body = { todos: [], folders: [], columns: [] };
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=finances");
  await page.locator("#login-identifier").fill("Test"); await page.locator("#login-password").fill("fixture-password"); await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(page.locator(".main-nav button.active")).toContainText("Accueil"); await expect(page).not.toHaveURL(/view=finances/);
  await page.locator(".main-nav button").filter({ hasText: "Budget" }).click(); await expect(page.locator(".main-nav button.active")).toContainText("Budget");
  await page.getByRole("button", { name: "Compte de Test" }).click(); await page.getByRole("button", { name: "Se déconnecter" }).click();
  await page.locator("#login-identifier").fill("Test"); await page.locator("#login-password").fill("fixture-password"); await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(page.locator(".main-nav button.active")).toContainText("Accueil");
});
