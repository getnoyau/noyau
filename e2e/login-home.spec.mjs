// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { mockApi, reply } from "./helpers/api-mock.mjs";

test.use({ serviceWorkers: "block" });
test("ordinary login clears stale Budget and logout/login returns to Accueil", async ({ page }) => {
  let authenticated = false; const profile = { id: "owner", name: "Test", theme: "noyau", primary: true, hasPassword: true };
  const bodies = {
    "/api/auth/profiles": { profiles: [profile], primaryProfileId: profile.id },
    "/api/config": { modules: {}, setupCompleted: true },
    "/api/modules": { modules: [], proposals: [] },
    "/api/todos": { todos: [], folders: [], columns: [] },
  };
  await mockApi(page, { profile, respond: (path) => {
    if (path === "/api/auth/session" && !authenticated) return reply(401, { error: "Non autorisé" });
    if (path === "/api/auth") { authenticated = true; return { ok: true, profile }; }
    if (path === "/api/logout") { authenticated = false; return { ok: true }; }
    return bodies[path];
  } });
  await page.goto("/?view=finances");
  await page.locator("#login-identifier").fill("Test"); await page.locator("#login-password").fill("fixture-password"); await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(page.locator(".main-nav button.active")).toHaveAccessibleName("Accueil"); await expect(page).not.toHaveURL(/view=finances/);
  await page.locator(".main-nav").getByRole("button", { name: "Tâches" }).click(); await expect(page.locator(".main-nav button.active")).toHaveAccessibleName("Tâches");
  await page.getByRole("button", { name: "Compte de Test" }).click(); await page.getByRole("button", { name: "Se déconnecter" }).click();
  await page.locator("#login-identifier").fill("Test"); await page.locator("#login-password").fill("fixture-password"); await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(page.locator(".main-nav button.active")).toHaveAccessibleName("Accueil");
});
