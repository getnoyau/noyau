// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "@playwright/test";
import fs from "node:fs";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";

// The built app starts with the texts of its first bundle; the others arrive in a second table (vite.config.js).
const FRENCH = JSON.parse(fs.readFileSync("apps/web/src/locales/fr.json", "utf8"));
const SECOND_TABLE = /\/assets\/fr\.rest-[\w-]+\.js/;
const TEXT_KEY = /^[a-z]\w*(\.\w+)+$/;
let noyau;
test.describe.configure({ mode: "serial", timeout: 120_000 });
test.beforeAll(async () => { noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n" }); });
test.afterAll(async () => { await noyau?.stop(); });

const rawKeys = async (page) => (await page.locator("body").innerText()).split("\n").map((line) => line.trim()).filter((line) => TEXT_KEY.test(line) && line in FRENCH);

test("the first screen shows translated before the second table; a view that needs it offers a retry when it fails", async ({ browser }) => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, locale: "fr-FR", serviceWorkers: "block", viewport: { width: 1280, height: 900 } });
  await noyau.login(context);
  const page = await context.newPage();
  let isBlocked = true;
  await page.route(SECOND_TABLE, (route) => (isBlocked ? route.abort() : route.continue()));
  // One automatic reload is allowed for a missing chunk: already spent, so the retry screen shows.
  await page.addInitScript(() => sessionStorage.setItem("noyau:chunk-reload-at", String(Date.now())));
  await page.goto(noyau.url);
  await expect(page.locator(".sidebar")).toBeVisible();
  await expect(page.locator(".boot")).toHaveCount(0);
  expect(await rawKeys(page)).toEqual([]);
  await page.goto(`${noyau.url}/?view=settings&section=apparence`);
  await expect(page.locator(".view-error")).toContainText(FRENCH["app.screenCrashed"]);
  expect(await rawKeys(page)).toEqual([]);
  isBlocked = false;
  await page.locator(".view-error").getByRole("button", { name: FRENCH["common.reload"], exact: true }).click();
  await expect(page.locator("#reglages-apparence")).toBeVisible();
  expect(await rawKeys(page)).toEqual([]);
  await context.close();
});
