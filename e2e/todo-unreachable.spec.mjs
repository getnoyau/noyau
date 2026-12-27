// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// A task file chosen on another computer: the screen says so and offers another place, never an empty list.
const GONE = "/nowhere/noyau-moved/vault/TO DO.md";
let noyau;
test.describe.configure({ mode: "serial", timeout: 180_000 });
test.beforeAll(async () => { test.setTimeout(120_000); noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n" }); });
test.afterAll(async () => { await noyau?.stop(); });

async function lose(browser, viewport, theme) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport, hasTouch: viewport.width < 760 });
  await noyau.login(context);
  await seedStorage(context, { theme });
  const [admin] = (await noyau.api(context, "GET", "/api/profiles")).profiles;
  await noyau.api(context, "PATCH", `/api/profiles/${admin.id}`, { todoFile: GONE, theme });
  const page = await context.newPage();
  await page.goto(`${noyau.url}/?view=todos`);
  await expect(page.getByText("Votre liste de tâches est inaccessible")).toBeVisible({ timeout: 30_000 });
  return { context, page };
}

for (const [label, viewport] of [["desktop", { width: 1280, height: 800 }], ["phone", { width: 390, height: 844 }]]) {
  for (const theme of ["noyau", "light"]) {
    test(`unreachable task list, ${label}, ${theme}`, async ({ browser }, info) => {
      const { context, page } = await lose(browser, viewport, theme);
      await expect(page.getByText(GONE)).toBeVisible();
      expect(await auditUi(page, { scope: ".todo-unreachable" })).toEqual([]);
      await page.screenshot({ path: info.outputPath(`unreachable-${label}-${theme}.png`) });
      await page.getByRole("button", { name: "Choisir un autre emplacement" }).click();
      await expect(page.getByLabel("Fichier des tâches")).toBeVisible();
      expect(await auditUi(page, { scope: ".todo-unreachable" })).toEqual([]);
      await page.screenshot({ path: info.outputPath(`choose-${label}-${theme}.png`) });
      const chosen = info.outputPath("chosen.md");
      await fs.writeFile(chosen, "## Inbox\n\n- [ ] Task from the chosen file\n");
      await page.getByLabel("Fichier des tâches").fill(chosen);
      await page.getByRole("button", { name: "Utiliser ce fichier" }).click();
      await expect(page.locator(".todo-unreachable")).toHaveCount(0);
      expect(await fs.readFile(chosen, "utf8")).toContain("Task from the chosen file");
      await expect(page.locator(".todos-hero")).toBeVisible();
      await page.screenshot({ path: info.outputPath(`restored-${label}-${theme}.png`) });
      await context.close();
    });
  }
}

test("use this computer brings the list of this data folder back", async ({ browser }) => {
  const { context, page } = await lose(browser, { width: 1280, height: 800 }, "noyau");
  await page.getByRole("button", { name: "Utiliser cet ordinateur" }).click();
  await expect(page.locator(".todo-unreachable")).toHaveCount(0);
  expect((await noyau.api(context, "GET", "/api/todos/unread")).unreachable).toBeUndefined();
  await context.close();
});
