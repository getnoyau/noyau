// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { seedDemo } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { auditUi } from "./ui-audit.mjs";

// Shared files inside the conversation's right panel: the view follows its container width, not the window.
test.use({ serviceWorkers: "block", locale: "en-US" });

const MANY = 48;
const longName = (index) => `quarterly-report-${String(index).padStart(2, "0")}-final-version-reviewed-by-the-whole-team.pdf`;

async function openPanel(page, { width, theme }) {
  await page.setViewportSize({ width: 1280, height: 860 });
  await seedDemo(page, { theme, lang: "en", tourSeen: true, local: { "noyau:workbench-width": String(width), "noyau:workbench-pane": "files" } });
  await page.goto("/?demo=1&session=demo-atlas-checkout");
  const panel = page.locator(".agent-workbench .project-files");
  await expect(panel.locator(".project-file-item:not(.project-folder-item):not(.project-file-skeleton)").first()).toBeVisible({ timeout: 30_000 });
  return panel;
}

async function addMany(panel) {
  const files = Array.from({ length: MANY }, (_, index) => ({ name: longName(index), mimeType: "application/pdf", buffer: Buffer.from(`%PDF-1.4 ${index}`) }));
  await panel.locator("input[type=file]:not([accept])").setInputFiles(files);
  await expect(panel.locator(".pf-title")).toContainText(`${10 + MANY} files`, { timeout: 30_000 });
}

// Elements whose right edge passes the panel's (the chip row scrolls on purpose).
const overflowing = (panel) => panel.evaluate((root) => {
  const right = root.getBoundingClientRect().right;
  return [...root.querySelectorAll("*")].filter((node) => node.getClientRects().length && node.getBoundingClientRect().right > right + 0.5 && !node.closest(".pf-chips")).map((node) => String(node.className)).slice(0, 5);
});

const box = (locator) => locator.boundingBox();
const inside = (inner, outer) => inner.x >= outer.x - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5;

for (const theme of ["noyau", "light"]) {
  for (const width of [300, 360, 420]) {
    test(`workbench panel ${width} px (${theme}): compact header, stacked tools, one chip row, name rows`, async ({ page }) => {
      const panel = await openPanel(page, { width, theme });
      await addMany(panel);
      await expect(panel.locator(".pf-toast")).toHaveCount(0, { timeout: 15_000 });
      const root = await box(panel);

      // Header: title and count on one line, Trash and Add as icon buttons inside the panel.
      const [title, count] = [await box(panel.locator(".pf-title strong")), await box(panel.locator(".pf-title span"))];
      expect(Math.abs(title.y + title.height - (count.y + count.height))).toBeLessThan(4);
      for (const button of [panel.getByRole("button", { name: "Trash", exact: true }), panel.getByRole("button", { name: "Add files" })]) {
        const rect = await box(button);
        expect(rect.width).toBeLessThan(40);
        expect(inside(rect, root)).toBe(true);
      }
      // Search on its own full-width row, sort and view on the next one, chips on a single scrolling row.
      const [search, sort, views] = [await box(panel.locator(".pf-search")), await box(panel.locator(".pf-sort-btn")), await box(panel.locator(".pf-views"))];
      expect(sort.y).toBeGreaterThan(search.y + search.height - 1);
      expect(Math.abs(sort.y + sort.height / 2 - (views.y + views.height / 2))).toBeLessThan(2);
      const chipTops = new Set(await panel.locator(".pf-chip").evaluateAll((chips) => chips.map((chip) => Math.round(chip.getBoundingClientRect().top))));
      expect(chipTops.size).toBe(1);
      // Rows: no column header, the name is readable, size and date stacked under it.
      await expect(panel.locator(".pf-columns")).toBeHidden();
      const row = panel.locator(".project-file-item", { hasText: longName(7) });
      const name = await box(row.locator(".project-file-name"));
      expect(name.width).toBeGreaterThan(width / 2);
      await expect(row.locator(".project-file-meta")).toBeVisible();
      await expect(row.locator(".project-file-date")).toBeHidden();
      await expect(panel.locator(".project-folder-item .project-file-meta")).toHaveText("2 files");
      expect(await overflowing(panel)).toEqual([]);
      // A clipped page capture: an element capture taller than the window resizes it and folds the panel.
      await page.screenshot({ path: shotPath(`files-panel-${width}-${theme}.png`), clip: await box(page.locator(".agent-workbench")) });
      expect(await auditUi(page, { scope: ".agent-workbench .project-files" })).toEqual([]);

      // Hovered row: actions float over the end of the name, inside the row.
      await row.hover();
      const actions = await box(row.locator(".project-file-actions"));
      expect(inside(actions, await box(row))).toBe(true);
      await page.screenshot({ path: shotPath(`files-panel-${width}-${theme}-hover.png`), clip: await box(page.locator(".agent-workbench")) });

      // The ••• menu carries the Trash label; menus stay inside the window.
      await panel.getByRole("button", { name: "More file actions" }).click();
      const trashItem = page.getByRole("menuitem", { name: /^Trash/ });
      await expect(trashItem).toBeVisible();
      expect((await box(page.locator(".pf-menu"))).x).toBeGreaterThanOrEqual(0);
      await page.screenshot({ path: shotPath(`files-panel-${width}-${theme}-menu.png`) });
      await trashItem.click();
      await expect(panel.locator(".pf-trash")).toBeVisible();
      expect(await overflowing(panel)).toEqual([]);
      await panel.getByRole("button", { name: "Back to files" }).click();
      await panel.locator(".pf-sort-btn").click();
      const sortMenu = await box(page.locator(".pf-menu"));
      expect(inside(sortMenu, root)).toBe(true);
    });
  }

  test(`full view 1280 px (${theme}): the table keeps its columns`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await seedDemo(page, { theme, lang: "en", tourSeen: true });
    await page.goto("/?demo=1&view=projects");
    await page.locator(".pw-card-open", { hasText: "Atlas" }).first().click();
    await page.getByRole("button", { name: "Files", exact: true }).click();
    const panel = page.locator(".pw-workspace .project-files");
    await expect(panel.locator(".project-file-item:not(.project-folder-item):not(.project-file-skeleton)").first()).toBeVisible();
    await addMany(panel);
    await expect(panel.locator(".pf-columns")).toBeVisible();
    await expect(panel.locator(".project-file-item", { hasText: longName(7) }).locator(".project-file-date")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Trash", exact: true })).toContainText("Trash");
    await expect(panel.locator(".pf-chip").first()).toBeVisible();
    expect(await overflowing(panel)).toEqual([]);
    await page.screenshot({ path: shotPath(`files-full-1280-${theme}.png`) });
    expect(await auditUi(page, { scope: ".pw-workspace .project-files" })).toEqual([]);
  });
}
