// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { allowClipboard } from "./helpers/clipboard.mjs";
import { auditUi } from "./ui-audit.mjs";
import { readShiftLog, startShiftLog } from "./layout-shift.mjs";
import { waitForQuietDom } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedStorage } from "./helpers/storage.mjs";

test.beforeEach(async ({ page }) => {
  await seedStorage(page);
  await page.goto("/e2e/automations.html");
  await expect(page.getByText("Revue des PR du matin")).toBeVisible();
});

test("create a signed webhook automation: filters, live preview, secret shown once", async ({ page, context }) => {
  await allowClipboard(context);
  await page.getByRole("button", { name: "Nouvelle automatisation" }).click();
  await page.getByRole("textbox", { name: "Nom" }).fill("Revue de PR");
  await page.getByRole("radio", { name: /Sur appel d'un service/ }).click();
  await page.getByRole("button", { name: "{{body.action}}" }).click();
  await page.getByRole("textbox", { name: "Ce que l'agent doit faire" }).pressSequentially(" : relis {{body.pull_request.title}}");
  await page.getByText("Options avancées").click();
  await page.getByRole("button", { name: "+ Ajouter un filtre" }).click();
  await page.getByRole("textbox", { name: "Chemin" }).fill("body.action");
  await page.getByRole("textbox", { name: "Valeur" }).fill("opened");
  await expect(page.locator(".nyt-checks .ok")).toContainText("body.action");
  await expect(page.locator(".nyt-rendered")).toContainText("Fix sign-in");
  await page.getByRole("combobox", { name: "Projet" }).selectOption("p1");
  await page.getByRole("button", { name: "Créer l'automatisation" }).click();

  const sent = (await page.evaluate(() => window.apiCalls)).find((call) => call.url === "/api/automations" && call.method === "POST").body;
  expect(sent.trigger).toEqual({ type: "webhook" });
  expect(sent.prompt).toBe("{{body.action}} : relis {{body.pull_request.title}}");
  expect(sent.webhook.signature).toMatchObject({ required: true, header: "x-hub-signature-256", prefix: "sha256=" });
  expect(sent.webhook.filters).toEqual([{ path: "body.action", op: "equals", value: "opened" }]);
  expect(sent.destination).toMatchObject({ mode: "new", project: "p1", supervised: true });

  const reveal = page.getByRole("status");
  await expect(reveal).toContainText("/api/webhooks/Zx9");
  await reveal.getByRole("button", { name: "Copier le secret" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("whsec_" + "k".repeat(40));
  await reveal.getByRole("button", { name: "C'est noté" }).click();
  await expect(page.locator("body")).not.toContainText("whsec_");
});

test("schedule preview, run now, deliveries log and two-step delete", async ({ page }) => {
  await page.getByRole("button", { name: "Nouvelle automatisation" }).click();
  await expect(page.locator(".nyt-next li")).toHaveCount(3);
  await page.getByRole("button", { name: "Annuler" }).click();

  const cron = page.locator(".nyt-task", { hasText: "Revue des PR du matin" });
  await cron.getByRole("button", { name: "Lancer maintenant" }).click();
  await expect.poll(async () => (await page.evaluate(() => window.apiCalls)).some((call) => call.url === "/api/automations/auto-1/run")).toBe(true);

  const hook = page.locator(".nyt-task", { hasText: "Échec de CI" });
  await expect(hook).toContainText("Autonome");
  await hook.getByRole("button", { name: "Livraisons" }).click();
  await expect(page.locator(".nyt-delivery")).toHaveCount(3);
  await page.locator(".nyt-delivery summary").first().click();
  await expect(page.locator(".nyt-delivery-body").first()).toContainText("webhook-data");

  const paused = page.locator(".nyt-task", { hasText: "Sauvegarde hebdo" });
  await paused.getByRole("button", { name: "Supprimer" }).click();
  await paused.getByRole("button", { name: "Confirmer la suppression" }).click();
  await expect(page.getByText("Sauvegarde hebdo")).toHaveCount(0);
});

test("plain-language schedule writes the cron, which stays reachable as an advanced option", async ({ page }) => {
  await page.getByRole("button", { name: "Nouvelle automatisation" }).click();
  const dialog = page.getByRole("dialog", { name: "Nouvelle automatisation" });
  await dialog.getByRole("textbox", { name: "Nom" }).fill("Point du lundi");
  await dialog.getByRole("textbox", { name: "Ce que l'agent doit faire" }).fill("Fais le point de la semaine.");
  await dialog.getByRole("combobox", { name: "Fréquence" }).selectOption("weekly");
  await dialog.getByRole("button", { name: /^mer/i }).click();
  await dialog.getByRole("button", { name: /^lun/i }).click();
  await dialog.getByLabel("À", { exact: true }).fill("08:30");
  await expect(dialog.getByRole("textbox", { name: "Expression cron (heure de la machine)" })).toBeHidden();
  await dialog.getByText("Expression cron (avancé)").click();
  await expect(dialog.getByRole("textbox", { name: "Expression cron (heure de la machine)" })).toHaveValue("30 8 * * 3");
  await dialog.getByRole("radio", { name: /Régulièrement/ }).click();
  await dialog.getByRole("spinbutton", { name: "Toutes les" }).fill("2");
  await dialog.getByRole("combobox", { name: "Unité" }).selectOption("hours");
  await dialog.getByRole("button", { name: "Créer l'automatisation" }).click();
  const sent = (await page.evaluate(() => window.apiCalls)).find((call) => call.url === "/api/automations" && call.method === "POST").body;
  expect(sent.trigger).toEqual({ type: "every", everyMinutes: 120 });
});

for (const [w, h] of [[1280, 860], [390, 844]]) for (const theme of ["dark", "light"]) test(`editor audit ${w} ${theme}`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: h });
  await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
  await page.getByRole("button", { name: "Nouvelle automatisation" }).click();
  const dialog = page.locator(".nyt-modal");
  await expect(dialog.locator(".nyt-next li")).toHaveCount(3);
  await page.screenshot({ path: shotPath(`automation-editor-${w}-${theme}.png`) });
  const a = await auditUi(page, { scope: ".nyt-modal", touchMin: w < 760 ? 40 : 36 });
  await dialog.getByRole("radio", { name: /Sur appel d'un service/ }).click();
  await dialog.getByText("Options avancées").click();
  await page.screenshot({ path: shotPath(`automation-editor-${w}-${theme}-webhook.png`), fullPage: true });
  const b = await auditUi(page, { scope: ".nyt-modal", touchMin: w < 760 ? 40 : 36 });
  expect([...a, ...b]).toEqual([]);
});

test("each project shows the timers and cron jobs found on the machine, and the menu filters by project", async ({ page }) => {
  const found = page.locator(".nyt-detected");
  await expect(found.locator("summary")).toHaveText([/Noyau\s*1/, /Orbit\s*3/]);
  await expect(found.getByText("orbit-digest")).toBeHidden();
  await found.locator("summary", { hasText: "Orbit" }).click();
  await expect(found.getByText("Database backup")).toBeVisible();
  await expect(found.locator(".nyt-task", { hasText: "orbit-backup" }).locator(".nyt-pill.bad")).toBeVisible();

  const filter = page.locator(".nyt-project-filter");
  await filter.getByRole("button").click();
  await page.getByRole("option", { name: "Orbit" }).click();
  await expect(page.getByText("Revue des PR du matin")).toHaveCount(0);
  await expect(found.locator("summary")).toHaveCount(1);
  await expect(found.getByText("CleanupCron")).toBeVisible();

  await filter.getByRole("button").click();
  await page.getByRole("option", { name: "Atlas" }).click();
  await expect(found).toHaveCount(0);
  await expect(page.locator(".nyt-empty")).toBeVisible();
});

for (const [w, h] of [[1280, 860], [390, 844]]) for (const theme of ["dark", "light"]) test(`project automations audit ${w} ${theme}`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: h });
  await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
  await page.locator(".nyt-detected summary", { hasText: "Orbit" }).click();
  // The colours of the theme change are animated: read them once settled.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((item) => item.effect?.getTiming().iterations !== Infinity).map((item) => item.finished.catch(() => {}))));
  await page.screenshot({ path: shotPath(`automations-projects-${w}-${theme}.png`), fullPage: true });
  expect(await auditUi(page, { scope: ".nyt", touchMin: w < 760 ? 40 : 36 })).toEqual([]);
});

for (const held of ["/api/projects", "/api/automations", "/api/automations/detected"]) test(`nothing jumps when ${held} answers last`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/e2e/automations.html?held=${encodeURIComponent(held)}`);
  await expect.poll(() => page.evaluate(() => window.apiCalls?.length)).toBeGreaterThanOrEqual(3);
  await waitForQuietDom(page);
  await startShiftLog(page);
  await page.evaluate(() => window.releaseHeld());
  await expect(page.getByText("Revue des PR du matin")).toBeVisible();
  await expect(page.locator(".nyt-detected")).toBeVisible();
  await waitForQuietDom(page);
  expect((await readShiftLog(page)).shifts).toEqual([]);
});
