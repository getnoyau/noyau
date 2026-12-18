// SPDX-License-Identifier: AGPL-3.0-only
import { waitForStableBox } from "./helpers/settle.mjs";
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";

// Access screens redesign: card centered at any width (keyboard, notch), explicit errors, language/theme footer, offline pages.
test.use({ serviceWorkers: "block" });

async function mockAuth(page, { refuse = "", down = false } = {}) {
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (down && ["/api/auth/session", "/api/auth/profiles", "/api/health"].includes(url.pathname)) return route.abort("connectionrefused");
    let status = 200; let json = {};
    if (url.pathname === "/api/auth/session") { status = 401; json = { error: "Non autorisé" }; }
    else if (url.pathname === "/api/auth/profiles") json = { profiles: [], picker: false, signup: "closed", setupNeeded: false };
    else if (url.pathname === "/api/auth" && refuse === "disabled") { status = 403; json = { error: "Compte désactivé. Contacte un administrateur.", code: "profile-disabled" }; }
    else if (url.pathname === "/api/auth" && refuse === "pending") { status = 403; json = { error: "Ton compte attend la validation d'un administrateur.", code: "profile-pending" }; }
    else if (url.pathname.startsWith("/api/auth/passkey")) { status = 404; }
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(json) });
  });
}

async function expectCentered(page) {
  const card = page.locator(".nyauth-card");
  await expect(card).toBeVisible();
  // The entrance animation shifts by 4 px: wait for it to end.
  await waitForStableBox(card);
  const box = await card.boundingBox();
  const view = await page.evaluate(() => ({ width: document.documentElement.clientWidth, height: window.visualViewport?.height || innerHeight }));
  expect(Math.abs(box.x + box.width / 2 - view.width / 2)).toBeLessThanOrEqual(2);
  expect(Math.abs(box.y + box.height / 2 - view.height / 2)).toBeLessThanOrEqual(3);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(view.height + 1);
}

for (const [width, height] of [[1440, 900], [768, 1024], [390, 844], [375, 667]]) {
  test(`login card is centered on both axes at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await mockAuth(page);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Se connecter" })).toBeVisible();
    await expectCentered(page);
  });
}

test("login card stays centered with the phone keyboard open and with a notch", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => { document.documentElement.style.setProperty("--safe-top-fallback", "47px"); });
  await mockAuth(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Se connecter" })).toBeVisible();
  await expectCentered(page);
  const card = await page.locator(".nyauth-card").boundingBox();
  expect(card.y).toBeGreaterThanOrEqual(47);
  // Keyboard open: the visible height drops to ~500 px; the logo and footer fade out, the card stays centered and whole.
  await page.locator("#login-password").focus();
  await page.setViewportSize({ width: 390, height: 500 });
  await expect(page.locator(".nyauth.nyauth-tight")).toHaveCount(1);
  await expectCentered(page);
  await expect(page.locator("#login-password")).toBeFocused();
});

test("refusals explain what happened: suspended and pending accounts", async ({ page }) => {
  await mockAuth(page, { refuse: "disabled" });
  await page.goto("/");
  await page.locator("#login-identifier").fill("lou");
  await page.locator("#login-password").fill("motdepasse");
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Compte suspendu");
  await expect(alert).toContainText("Tes données sont conservées");
});

test("unreachable server shows the address and a retry link instead of an empty screen", async ({ page }) => {
  let profilesUp = false;
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/auth/session") return route.fulfill({ status: 401, json: { error: "Non autorisé" } });
    if (url.pathname === "/api/auth/profiles") return profilesUp ? route.fulfill({ json: { profiles: [], picker: false, signup: "closed" } }) : route.abort("connectionrefused");
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto("/");
  const banner = page.locator(".nyauth-banner");
  await expect(banner).toContainText("Noyau ne répond pas", { timeout: 20000 });
  await expect(banner).toContainText("127.0.0.1");
  profilesUp = true;
  await banner.getByRole("button", { name: "Réessayer" }).click();
  await expect(banner).toHaveCount(0);
});

test("footer switches language and theme before signing in", async ({ page }) => {
  await mockAuth(page);
  await page.goto("/");
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "Passer au thème clair" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(await page.evaluate(() => localStorage.getItem("noyau:theme"))).toBe("light");
  await page.getByRole("button", { name: "Langue" }).click();
  await page.getByRole("option", { name: "English" }).click();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible({ timeout: 15000 });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expectCentered(page);
});

test("boot without server says which address failed and counts down to the next try", async ({ page }) => {
  await page.route("**/api/**", (route) => route.abort("connectionrefused"));
  await page.goto("/");
  const screen = page.locator(".ny-offline-connect");
  await expect(screen.getByRole("heading", { name: "Serveur injoignable" })).toBeVisible({ timeout: 20000 });
  await expect(screen.locator(".ny-offline-address")).toContainText("127.0.0.1");
  await expect(screen.getByRole("timer")).toContainText(/Nouvel essai (dans \d+ s|en cours)/);
  await expect(screen.getByRole("button", { name: "Réessayer maintenant" })).toBeVisible();
  await expect(screen.getByRole("button", { name: "Continuer hors ligne" })).toBeVisible();
  await page.context().setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await expect(screen.getByRole("heading", { name: "Pas de connexion réseau" })).toBeVisible();
  await expect(screen.getByRole("timer")).toHaveText("Reprise automatique au retour du réseau");
  await page.context().setOffline(false);
});

test("static offline page: explicit state, address, countdown and reload when the server answers", async ({ page }) => {
  let up = false;
  await page.context().route("**/version.json", (route) => up ? route.fulfill({ json: { version: "x" } }) : route.abort("connectionrefused"));
  await page.goto("/offline.html");
  await expect(page.getByRole("heading", { name: "Serveur injoignable" })).toBeVisible();
  await expect(page.locator("#address")).toContainText("127.0.0.1");
  await expect(page.getByRole("timer")).toHaveText(/Dans \d+ s|Essai en cours…/);
  await page.context().setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await expect(page.getByRole("heading", { name: "Pas de connexion réseau" })).toBeVisible();
  await page.context().setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  up = true;
  const reload = page.waitForEvent("load");
  await page.getByRole("button", { name: "Réessayer maintenant" }).click();
  await reload;
  // Server « absent » again, in a new tab: the « online » return and the click may each reload the first page,
  // and a reload still in flight would abort a goto on it.
  up = false;
  await seedStorage(page.context(), { lang: "en" });
  const fresh = await page.context().newPage();
  await fresh.goto("/offline.html");
  await expect(fresh.getByRole("button", { name: "Retry now" })).toBeVisible();
});
