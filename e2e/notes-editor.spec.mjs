// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";

// Observe that opening the note does not trigger a save.
const NO_SAVE_OBSERVATION_MS = 1200;

// Visual notes editor, clean creation screen, @ and # links, row swiping on phone.
const calls = (page) => page.evaluate(() => window.apiCalls);
const lastBody = async (page) => (await calls(page)).filter((call) => call.method === "PATCH" && typeof call.body.body === "string").at(-1)?.body.body;
const item = (page, title) => page.locator(".nyn-item", { has: page.locator(".nyn-item-top b", { hasText: title }) });
const doc = (page) => page.locator(".nyn-rich-doc");

test.beforeEach(async ({ page }) => {
  await seedStorage(page, { remove: ["noyau:notes-format"] });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/e2e/notes.html");
  await expect(item(page, "Plan de lancement Atlas")).toBeVisible();
});

test.describe("visual editor", () => {
  test("renders headings, checkboxes, table and chips; opening without editing writes nothing", async ({ page }) => {
    await item(page, "Plan de lancement Atlas").click();
    await expect(doc(page).locator("h2")).toHaveText("Objectifs");
    await expect(doc(page).locator("ul[data-type=taskList] input[type=checkbox]")).toHaveCount(3);
    await expect(doc(page).locator("table td")).toContainText(["Bêta", "Alex", "Annonce", "Léa"]);
    await expect(doc(page).locator("blockquote")).toHaveText("Lancement visé : semaine 49.");
    await expect(doc(page).locator("a.nyn-chip-session")).toHaveText("Revue API Atlas");
    await expect(doc(page).locator("a.nyn-chip-todo")).toContainText("K2F4");
    await page.waitForTimeout(NO_SAVE_OBSERVATION_MS);
    expect(await lastBody(page)).toBeUndefined();
  });

  test("ticking a checkbox and formatting save Markdown", async ({ page }) => {
    await item(page, "Plan de lancement Atlas").click();
    await doc(page).locator("ul[data-type=taskList] input[type=checkbox]").nth(1).check();
    await expect.poll(() => lastBody(page)).toContain("- [x] Relire la page tarifs");
    const body = await lastBody(page);
    expect(body).toContain("Suivi dans [Revue API Atlas](?session=s-1)");
    expect(body).toContain("| Bêta");

    await doc(page).locator("blockquote p").click();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Titre de section" }).click();
    await page.keyboard.type("Risques");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Gras" }).click();
    await page.keyboard.type("Paiement");
    await page.getByRole("button", { name: "Gras" }).click();
    await page.keyboard.type(" à revoir");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Liste", exact: true }).click();
    await page.keyboard.type("Stripe");
    await expect.poll(() => lastBody(page)).toMatch(/## Risques\n\n\*\*Paiement\*\* à revoir\n\n- Stripe/);
  });
});
