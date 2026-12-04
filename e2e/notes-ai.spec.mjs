// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// "Ask AI" bar over a note: suggestion chips, free prompt, undo, clear error, desktop and phone.
const SHOTS = ".data/e2e-results";
const item = (page, title) => page.locator(".nyn-item", { has: page.locator(".nyn-item-top b", { hasText: title }) });
const lastBody = async (page) => (await page.evaluate(() => window.apiCalls)).filter((call) => call.method === "PATCH" && typeof call.body.body === "string").at(-1)?.body.body;

for (const theme of ["noyau", "light"]) {
  for (const width of [1280, 390]) {
    test(`ask AI on a note · ${theme} · ${width} px`, async ({ page }) => {
      const phone = width < 600;
      await page.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:notes-format", "markdown"); });
      await page.setViewportSize({ width, height: phone ? 844 : 860 });
      await page.goto(`/e2e/notes.html${theme === "light" ? "?theme=light" : ""}`);
      await item(page, "Idées en vrac").click();
      if (phone) {
        await page.locator(".nyn-editor-bar").getByRole("button", { name: /Plus|More|Autres actions/ }).last().click();
        await page.getByRole("menuitem", { name: /Demander à l'IA/ }).click();
      } else {
        await page.getByRole("button", { name: "Demander à l'IA" }).click();
      }
      const bar = page.locator(".nyn-ai");
      await expect(bar).toBeVisible();
      await bar.screenshot({ path: shotPath(`notes-ai-${theme}-${width}.png`, SHOTS) });
      expect(await auditUi(page, { scope: ".nyn-ai" })).toEqual([]);

      await bar.getByRole("button", { name: "En checklist" }).click();
      await expect(bar.getByRole("status")).toContainText("Note modifiée par l'IA.");
      await expect(page.locator(".nyn-write textarea")).toHaveValue(/^- \[ \] Mode hors ligne/);
      await expect.poll(() => lastBody(page)).toMatch(/^- \[ \] Mode hors ligne/);
      expect(await auditUi(page, { scope: ".nyn-ai" })).toEqual([]);

      await bar.getByRole("button", { name: "Annuler la modification" }).click();
      await expect(page.locator(".nyn-write textarea")).toHaveValue(/^- Mode hors ligne/);

      await bar.getByRole("textbox", { name: "Consigne pour l'IA" }).fill("fail please");
      await bar.getByRole("button", { name: "Appliquer" }).click();
      await expect(bar.getByRole("alert")).toHaveText("L'IA ne répond pas. Réessayez dans un instant.");
      expect(await auditUi(page, { scope: ".nyn-ai" })).toEqual([]);

      await bar.getByRole("button", { name: "Fermer" }).click();
      await expect(bar).toHaveCount(0);
    });
  }
}

test("a read-only shared note offers no AI", async ({ page }) => {
  await seedStorage(page);
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto("/e2e/notes.html");
  await item(page, "Lectures de la semaine").click();
  await expect(page.locator(".nyn-save")).toHaveText("Lecture seule");
  await expect(page.getByRole("button", { name: "Demander à l'IA" })).toHaveCount(0);
});
