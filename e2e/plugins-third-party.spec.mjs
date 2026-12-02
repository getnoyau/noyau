// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";

// Plugin tiers sur un vrai serveur isolé : installation en deux temps, vue en blocs, vue en iframe, « Demander » d'un membre.
test.describe.configure({ mode: "serial" });
let noyau;
let samId;
test.beforeAll(async () => { noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexit 0\n" }); });
test.afterAll(async () => { await noyau?.stop(); });

test("installer l'exemple Bonjour, sa vue en blocs et sa page en iframe", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  await noyau.login(context);
  const { preview } = await noyau.api(context, "POST", "/api/plugins/install/preview", { kind: "folder", path: path.resolve("plugin-examples/hello") });
  expect(preview).toMatchObject({ id: "hello", version: "1.0.0" });
  const { plugin } = await noyau.api(context, "POST", "/api/plugins/install/confirm", { token: preview.token, acceptedPermissions: [] });
  expect(plugin).toMatchObject({ id: "hello", installed: true, verified: false });
  await noyau.api(context, "PATCH", "/api/plugins/hello", { enabled: true, availability: "admins" });

  const page = await context.newPage();
  await page.goto(`${noyau.url}/?view=${encodeURIComponent("plugin:hello/home")}`);
  const view = page.locator('[data-plugin-view="plugin:hello/home"]');
  await expect(view.getByText("Plugin non vérifié · Bonjour")).toBeVisible();
  await expect(view.locator(".nyplug-stat strong")).toHaveText("0");
  await view.getByLabel("Qui saluer ?").fill("Sam");
  await view.getByRole("button", { name: "Saluer" }).click();
  await expect(view.locator(".nyplug-stat strong")).toHaveText("1");

  await page.goto(`${noyau.url}/?view=${encodeURIComponent("plugin:hello/card")}`);
  const frame = page.frameLocator("iframe.nyplug-frame");
  await frame.getByRole("button", { name: "Saluer Léa" }).click();
  await expect(frame.locator("#out")).toHaveText("Bonjour Léa ! (2)");
  // Sandbox sans même origine : la page du plugin n'a ni cookies ni stockage de Noyau.
  expect(await page.locator("iframe.nyplug-frame").getAttribute("sandbox")).toBe("allow-scripts allow-forms");
  await context.close();
});

test("un membre voit le plugin réservé aux admins et le demande ; les admins voient la demande", async ({ browser }) => {
  const admin = await browser.newContext({ ignoreHTTPSErrors: true });
  await noyau.login(admin);
  samId = (await noyau.api(admin, "POST", "/api/profiles", { name: "Sam", role: "user", password: "orbit-atlas-2026" })).profile.id;

  const member = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await member.newPage();
  await page.goto(`${noyau.url}/version.json`);
  const signedIn = await page.evaluate(async (id) => (await fetch("/api/auth", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ identifier: id, password: "orbit-atlas-2026" }) })).ok, samId);
  expect(signedIn).toBe(true);
  await member.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); });
  await page.goto(`${noyau.url}/?view=settings`);
  await page.getByRole("button", { name: "Plugins", exact: true }).click();
  const catalog = page.getByTestId("plugin-catalog");
  const row = catalog.locator('li[data-plugin="hello"]');
  await expect(row).toBeAttached();
  await row.scrollIntoViewIfNeeded();
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Demander Bonjour" }).click();
  await expect(row.getByText("Demandé")).toBeVisible();

  // Le membre n'a pas accès aux vues ni aux actions du plugin tant qu'il n'est pas ouvert.
  await page.goto(`${noyau.url}/?view=${encodeURIComponent("plugin:hello/home")}`);
  await expect(page.getByText("Ce plugin n'est pas disponible pour votre compte.")).toBeVisible();

  const listed = (await noyau.api(admin, "GET", "/api/plugins")).plugins.find((item) => item.id === "hello");
  expect(listed.requests.map((item) => item.profileId)).toEqual([samId]);

  // Ouvert aux membres : le compteur de Sam part de zéro (U2, données rangées par compte).
  await noyau.api(admin, "PATCH", "/api/plugins/hello", { availability: "members" });
  await page.goto(`${noyau.url}/?view=${encodeURIComponent("plugin:hello/home")}`);
  await expect(page.locator('[data-plugin-view="plugin:hello/home"] .nyplug-stat strong')).toHaveText("0");
  await member.close();
  await admin.close();
});
