// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { allowClipboard } from "./helpers/clipboard.mjs";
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
