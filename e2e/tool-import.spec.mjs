// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

test.beforeEach(async ({ page }) => {
  await seedStorage(page);
  await page.goto("/e2e/tool-import.html");
  await expect(page.getByTestId("tool-import-scan")).toBeVisible();
});

test("scan, review the checklist, import only what is checked, then open from the summary", async ({ page }) => {
  await page.getByTestId("tool-import-scan").click();
  await expect(page.getByTestId("tool-import-tool-timon")).toContainText("2 Projets");
  const apply = page.getByTestId("tool-import-apply");
  // Preselected: new items except agents; existing and conflicting items stay unchecked.
  await expect(apply).toHaveText("Importer 6 éléments");
  const projects = page.getByTestId("tool-import-group-projects");
  await expect(projects.getByRole("checkbox", { name: /docs/ })).toBeDisabled();
  await page.getByTestId("tool-import-group-agents").getByRole("checkbox", { name: /API coder/ }).check();
  await page.getByTestId("tool-import-group-mcpServers").getByRole("checkbox", { name: /uvx/ }).check();
  await projects.getByRole("button", { name: "Tout décocher" }).click();
  await expect(apply).toHaveText("Importer 6 éléments");

  await page.getByTestId("tool-import-tool-timon").getByText(/à reconnecter/).click();
  await expect(page.getByTestId("tool-import-tool-timon")).toContainText("GITHUB_TOKEN");

  await apply.click();
  const sent = (await page.evaluate(() => window.apiCalls)).find((call) => call.url === "/api/admin/import/tools/apply").body;
  expect(sent.ids.sort()).toEqual(["agents:timon:coder", "automations:t3code:s2", "automations:timon:r1", "mcpServers:github", "mcpServers:memory|b", "skills:release-notes"]);
  const result = page.getByTestId("tool-import-result");
  await expect(result.getByRole("status")).toHaveText("5 éléments importés");
  await expect(result.getByRole("alert")).toContainText("github");
  await result.locator("li", { hasText: "Agents" }).getByRole("button", { name: "Ouvrir" }).click();
  expect(await page.evaluate(() => window.views)).toEqual(["dashboard"]);
});

test("nothing found shows a plain message and no import button", async ({ page }) => {
  await page.evaluate(() => { window.emptyScan = true; });
  await page.getByTestId("tool-import-scan").click();
  await expect(page.getByTestId("tool-import-empty")).toBeVisible();
  await expect(page.getByTestId("tool-import-apply")).toHaveCount(0);
});

for (const [w, h] of [[1280, 860], [390, 844]]) for (const theme of ["dark", "light"]) test(`audit ${w} ${theme}`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: h });
  await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
  const audit = (label) => auditUi(page, { scope: ".nyim", touchMin: w < 760 ? 40 : 36 }).then((issues) => issues.map((issue) => `${label}: ${typeof issue === "string" ? issue : JSON.stringify(issue)}`));
  const issues = [...await audit("idle")];
  await page.getByTestId("tool-import-scan").click();
  await expect(page.getByTestId("tool-import-preview")).toBeVisible();
  await page.getByTestId("tool-import-tool-timon").locator("summary").click();
  await page.screenshot({ path: shotPath(`tool-import-${w}-${theme}-preview.png`), fullPage: true });
  issues.push(...await audit("preview"));
  await page.getByTestId("tool-import-apply").click();
  await expect(page.getByTestId("tool-import-result")).toBeVisible();
  await page.screenshot({ path: shotPath(`tool-import-${w}-${theme}-result.png`), fullPage: true });
  issues.push(...await audit("result"));
  expect(issues).toEqual([]);
});

for (const [w, h] of [[1280, 860], [390, 844]]) test(`a skill with rights is asked about before anything is imported, ${w}`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: h });
  await page.evaluate(() => { window.skillRights = true; });
  await page.getByTestId("tool-import-scan").click();
  await page.getByTestId("tool-import-apply").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("release-notes");
  await expect(dialog).toContainText("Bash(git push *)");
  await waitForAnimations(page);
  expect(await auditUi(page, { scope: ".skill-rights", touchMin: w < 760 ? 40 : 32 })).toEqual([]);
  await page.screenshot({ path: shotPath(`tool-import-${w}-rights.png`) });
  await dialog.locator("button", { hasText: /sans ces droits|without these rights/i }).click();
  await expect(page.getByTestId("tool-import-result")).toBeVisible();
  expect((await page.evaluate(() => window.apiCalls)).at(-1).body.rights).toBe("remove");
});
