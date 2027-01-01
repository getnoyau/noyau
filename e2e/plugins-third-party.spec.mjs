// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// Third-party plugin on a real isolated server: two-step install, blocks view, iframe view, a member's « Demander ».
test.describe.configure({ mode: "serial" });
let noyau;
let samId;
test.beforeAll(async () => { noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexit 0\n" }); });
test.afterAll(async () => { await noyau?.stop(); });

test("install the Bonjour example, its blocks view and its iframe page", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  await noyau.login(context);
  const { preview } = await noyau.api(context, "POST", "/api/plugins/install/preview", { kind: "folder", path: path.resolve("examples/plugins/hello") });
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
  // Sandbox without same origin: the plugin page has no Noyau cookies or storage.
  expect(await page.locator("iframe.nyplug-frame").getAttribute("sandbox")).toBe("allow-scripts allow-forms");
  await context.close();
});

test("a page that cannot be downloaded says so, and opens by itself once Noyau answers", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
  await noyau.login(context);
  const page = await context.newPage();
  let isCut = true;
  await page.route(/\/api\/plugins\/contributions|\/assets\/missions-view-|\/version\.json/, (route) => isCut ? route.abort("internetdisconnected") : route.continue());
  const message = page.getByRole("alert").filter({ has: page.getByRole("button", { name: "Réessayer" }) });
  for (const [view, content] of [["plugin:hello/home", page.locator(".nyplug-stat")], ["missions", page.locator(".missions-page")]]) {
    isCut = true;
    await page.goto(`${noyau.url}/?view=${encodeURIComponent(view)}`);
    await expect(message).toBeVisible();
    isCut = false;
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(message).toHaveCount(0);
    await expect(content).toBeVisible();
  }
  await context.close();
});

test("a member sees the admin-only plugin and requests it; admins see the request", async ({ browser }) => {
  const admin = await browser.newContext({ ignoreHTTPSErrors: true });
  await noyau.login(admin);
  samId = (await noyau.api(admin, "POST", "/api/profiles", { name: "Sam", role: "user", password: "orbit-atlas-2026" })).profile.id;

  const member = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await member.newPage();
  await page.goto(`${noyau.url}/version.json`);
  const signedIn = await page.evaluate(async (id) => (await fetch("/api/auth", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ identifier: id, password: "orbit-atlas-2026" }) })).ok, samId);
  expect(signedIn).toBe(true);
  await seedStorage(member);
  await page.goto(`${noyau.url}/?view=settings`);
  await page.getByRole("button", { name: "Plugins", exact: true }).click();
  const catalog = page.getByTestId("plugin-catalog");
  const row = catalog.locator('[data-plugin="hello"]');
  await expect(row).toBeAttached();
  await row.scrollIntoViewIfNeeded();
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Demander Bonjour" }).click();
  await expect(row.getByText("Demandé")).toBeVisible();

  // The member has no access to the plugin's views or actions until it is opened.
  await page.goto(`${noyau.url}/?view=${encodeURIComponent("plugin:hello/home")}`);
  await expect(page.getByText("Ce plugin n'est pas disponible pour votre compte.")).toBeVisible();

  const listed = (await noyau.api(admin, "GET", "/api/plugins")).plugins.find((item) => item.id === "hello");
  expect(listed.requests.map((item) => item.profileId)).toEqual([samId]);

  // Opened to members: Sam's counter starts at zero (U2, data stored per account).
  await noyau.api(admin, "PATCH", "/api/plugins/hello", { availability: "members" });
  await page.goto(`${noyau.url}/?view=${encodeURIComponent("plugin:hello/home")}`);
  await expect(page.locator('[data-plugin-view="plugin:hello/home"] .nyplug-stat strong')).toHaveText("0");
  await member.close();
  await admin.close();
});
