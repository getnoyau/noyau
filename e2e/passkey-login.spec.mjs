// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { CDP_ONLY } from "./helpers/touch.mjs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { PasskeyService, passkeyManageRoutes, passkeySessionRoutes } from "../apps/server/passkey-auth.js";
import { createLoginThrottle, createSessionToken, verifySessionToken } from "../apps/server/security.js";

// Real WebAuthn verification: the passkey routes go to a real server, the authenticator is Chromium's (CDP).
const port = Number(process.env.PW_PORT) || 4178;
const origin = `http://localhost:${port}`;
const SECRET = "e2e-passkey-secret";
const MAC_SAFARI = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";

test.use({ serviceWorkers: "block", userAgent: MAC_SAFARI });

async function passkeyBackend() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-e2e-passkey-"));
  const records = { atlas: { name: "Atlas", passwordHash: "h" }, orbit: { name: "Orbit", passwordHash: "h2" } };
  const profiles = { get: (id) => records[id], authenticate: (password, id) => (password === "fixture-password" && records[id] ? { id } : null), resolve: (id) => ({ id, name: records[id].name, theme: "noyau" }) };
  const service = new PasskeyService({ file: path.join(dir, "passkeys.json"), profiles, secret: SECRET }); await service.load();
  const rp = () => ({ rpID: "localhost", origin });
  const app = express(); app.use(express.json());
  app.use("/api/auth/passkey", passkeySessionRoutes({ service, profiles, secret: SECRET, throttle: createLoginThrottle(), rp, secureCookie: () => false }));
  app.use("/api/auth/passkeys", (request, response, next) => {
    // Web pages authenticate with the HttpOnly cookie, as on the real server.
    const cookie = /(?:^|;\s*)noyau_session=([^;]+)/.exec(request.headers.cookie || "")?.[1];
    const token = request.headers.authorization?.replace(/^Bearer /, "") || (cookie ? decodeURIComponent(cookie) : ""); const session = verifySessionToken(token, SECRET);
    if (!session) return response.status(401).json({ error: "Non autorisé" });
    request.profile = { id: session.profileId }; request.rawSessionToken = token; next();
  }, passkeyManageRoutes({ service, profiles, secret: SECRET, throttle: createLoginThrottle(), rp }));
  app.use((error, _request, response, _next) => response.status(error.statusCode || 500).json({ error: error.message }));
  const server = app.listen(0, "127.0.0.1"); await new Promise((resolve) => server.once("listening", resolve));
  return { service, url: `http://127.0.0.1:${server.address().port}`, close: async () => { server.closeAllConnections(); server.close(); await fs.rm(dir, { recursive: true, force: true }); } };
}

test("passkey: offer after password login, one-gesture login, revoked key refused", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", CDP_ONLY);
  const backend = await passkeyBackend();
  try {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    let session = null; const passkeyCalls = [];
    const atlas = { id: "atlas", name: "Atlas", theme: "noyau", primary: true, hasPassword: true };
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.startsWith("/api/auth/passkey")) {
        passkeyCalls.push(url.pathname);
        const response = await route.fetch({ url: `${backend.url}${url.pathname}${url.search}`, headers: await route.request().allHeaders() });
        if (url.pathname === "/api/auth/passkey/session" && response.ok()) session = (await response.json()).profile.id;
        return route.fulfill({ response });
      }
      let status = 200; let body = {}; const headers = {};
      if (url.pathname === "/api/auth/session") { status = session ? 200 : 401; body = session ? { authenticated: true, profile: atlas } : { error: "Non autorisé" }; }
      else if (url.pathname === "/api/auth/profiles") body = { profiles: [atlas], primaryProfileId: "atlas" };
      else if (url.pathname === "/api/auth") { session = "atlas"; body = { ok: true, profile: atlas }; headers["set-cookie"] = `noyau_session=${encodeURIComponent(createSessionToken({ profileId: "atlas" }, SECRET))}; HttpOnly; SameSite=Strict; Path=/`; }
      else if (url.pathname === "/api/profiles") body = { profiles: [atlas], activeProfileId: "atlas" };
      else if (url.pathname === "/api/sessions") body = { sessions: [], quotas: {}, assistants: {} };
      else if (url.pathname === "/api/projects") body = { projects: [] };
      else if (url.pathname === "/api/config") body = { modules: {}, setupCompleted: true };
      else if (url.pathname === "/api/modules") body = { modules: [], proposals: [] };
      else if (url.pathname === "/api/todos") body = { todos: [], folders: [], columns: [] };
      await route.fulfill({ status, headers, contentType: "application/json", body: JSON.stringify(body) });
    });

    await page.goto(`${origin}/`);
    await page.locator("#login-identifier").fill("Atlas"); await page.locator("#login-password").fill("fixture-password"); await page.getByRole("button", { name: "Se connecter", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Connexion plus rapide" })).toBeVisible();
    await page.getByRole("button", { name: "Activer Touch ID" }).click();
    await expect(page.locator(".main-nav button.active")).toHaveAccessibleName("Accueil");
    const [key] = backend.service.list("atlas");
    expect(key.name).toBe("Mac");
    const { credentials } = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
    expect(credentials).toHaveLength(1); expect(credentials[0].isResidentCredential).toBe(true);

    // Back on the login screen: the passkey sits under "Other ways to sign in", no password needed.
    session = null; await page.context().clearCookies(); await page.reload();
    await page.getByRole("button", { name: "Autres façons de se connecter" }).click();
    const passkeyButton = page.getByRole("button", { name: "Se connecter avec Touch ID" });
    await expect(passkeyButton).toBeVisible(); await passkeyButton.click();
    await expect(page.locator(".main-nav button.active")).toHaveAccessibleName("Accueil");
    expect(session).toBe("atlas");
    expect(await page.evaluate(() => localStorage.getItem("noyau:token"))).toBeNull();
    const token = decodeURIComponent((await page.context().cookies()).find((cookie) => cookie.name === "noyau_session")?.value || "");
    expect(verifySessionToken(token, SECRET).passkeyId).toBe(key.id);
    expect(backend.service.list("atlas")[0].lastUsedAt).toBeTruthy();

    // Revoked key: the gesture is refused, the password remains possible.
    await backend.service.revoke("atlas", key.id);
    session = null; await page.context().clearCookies(); await page.reload();
    await page.getByRole("button", { name: "Autres façons de se connecter" }).click();
    await page.getByRole("button", { name: "Se connecter avec Touch ID" }).click();
    await expect(page.getByRole("alert")).toContainText("Clé d'accès inconnue ou révoquée.");
    await expect(page.locator("#login-password")).toBeVisible();
    expect(passkeyCalls).toContain("/api/auth/passkeys");
  } finally { await backend.close(); }
});

test("passkey settings: password confirmation when the login is old, add, list and revoke", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", CDP_ONLY);
  const backend = await passkeyBackend();
  try {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    await page.route("**/api/auth/passkey*/**", async (route) => { const url = new URL(route.request().url()); await route.fulfill({ response: await route.fetch({ url: `${backend.url}${url.pathname}${url.search}` }) }); });
    await page.route("**/api/auth/passkeys", async (route) => { await route.fulfill({ response: await route.fetch({ url: `${backend.url}/api/auth/passkeys` }) }); });
    const old = createSessionToken({ profileId: "atlas", issuedAt: Date.now() - 60 * 60 * 1000 }, SECRET);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`${origin}/e2e/passkey-settings.html?token=${encodeURIComponent(old)}`);
    await expect(page.getByText("Connexion Touch ID")).toBeVisible();
    await page.getByRole("button", { name: "Ajouter cet appareil" }).click();
    await page.getByLabel("Confirmez le mot de passe de ce profil").fill("wrong-password"); await page.getByRole("button", { name: "Confirmer" }).click();
    await expect(page.getByRole("status")).toContainText("Confirmez le mot de passe");
    await page.getByLabel("Confirmez le mot de passe de ce profil").fill("fixture-password"); await page.getByRole("button", { name: "Confirmer" }).click();
    await page.getByRole("button", { name: "Continuer avec Touch ID" }).click();
    await expect(page.getByRole("status")).toContainText("Touch ID activé sur cet appareil.");
    await expect(page.locator(".passkey-row")).toHaveCount(1); await expect(page.locator(".passkey-row strong")).toHaveText("Mac");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); expect(overflow).toBeLessThanOrEqual(0);
    await page.locator(".passkey-row").getByRole("button", { name: "Révoquer" }).click();
    await expect(page.locator(".passkey-row")).toHaveCount(0); expect(backend.service.list("atlas")).toHaveLength(0);
  } finally { await backend.close(); }
});
