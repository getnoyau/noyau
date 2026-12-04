// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { DESKTOP_VIEWPORT } from "./helpers/devices.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedStorage } from "./helpers/storage.mjs";

const corpus = "# Test\n\n==important== et [[Plan|projet]] ![[image.png]] [^1] $x^2$\n\n> [!note]- À retenir\n> Texte\n\n[^1]: Référence\n\n<div>HTML</div>";
for (const width of [1280, 390]) for (const theme of ["dark", "light"]) {
  test(`Obsidian editor: fidelity and ergonomics ${width} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await seedStorage(page, { remove: ["noyau:notes-format"] });
    await page.goto(`/e2e/notes.html?theme=${theme}`);
    await page.locator(".nyn-item", { has: page.locator(".nyn-item-top b", { hasText: "Idées en vrac" }) }).click();
    if (width < 760) {
      await page.getByRole("button", { name: "Plus d'actions" }).click();
      await page.getByRole("menuitem", { name: "Afficher le Markdown" }).click();
    } else await page.getByRole("tab", { name: "Markdown" }).click();
    await page.getByRole("textbox", { name: "Contenu" }).fill(corpus);
    if (width < 760) {
      await page.getByRole("button", { name: "Plus d'actions" }).click();
      await page.getByRole("menuitem", { name: "Éditeur visuel" }).click();
    } else await page.getByRole("tab", { name: "Visuel" }).click();
    const doc = page.locator(".nyn-rich-doc");
    await expect(doc.locator("mark")).toHaveText("important");
    await expect(doc.locator(".nyn-wiki")).toHaveCount(2);
    await expect(doc.locator(".nyn-callout")).toHaveCount(1);
    await expect(doc.locator(".nyn-callout-content")).toBeHidden();
    await doc.getByRole("button", { name: "Replier ou déplier l'encadré" }).click();
    await expect(doc.locator(".nyn-callout-content")).toBeVisible();
    expect(await auditUi(page, { scope: ".nyn-rich-doc" })).toEqual([]);
    expect(await auditUi(page, { scope: ".nyn-rtoolbar" })).toEqual([]);
    await page.screenshot({ path: shotPath(`obsidian-editor-${width}-${theme}.png`) });
    if (width >= 760) await page.getByRole("tab", { name: "Markdown" }).click();
    else { await page.getByRole("button", { name: "Plus d'actions" }).click(); await page.getByRole("menuitem", { name: "Afficher le Markdown" }).click(); }
    await expect(page.getByRole("textbox", { name: "Contenu" })).toHaveValue(corpus);
    if (width >= 760) await page.getByRole("tab", { name: "Visuel" }).click();
    else { await page.getByRole("button", { name: "Plus d'actions" }).click(); await page.getByRole("menuitem", { name: "Éditeur visuel" }).click(); }
    await doc.locator("h1").click();
    await page.keyboard.press("End");
    await page.keyboard.type(" modifié");
    if (width >= 760) await page.getByRole("tab", { name: "Markdown" }).click();
    else { await page.getByRole("button", { name: "Plus d'actions" }).click(); await page.getByRole("menuitem", { name: "Afficher le Markdown" }).click(); }
    const changed = await page.getByRole("textbox", { name: "Contenu" }).inputValue();
    for (const part of ["# Test modifié", "==important==", "[[Plan|projet]]", "![[image.png]]", "[^1]", "$x^2$", "> [!note]- À retenir", "[^1]: Référence", "<div>HTML</div>"]) expect(changed).toContain(part);
  });
}

test("the frontmatter stays intact and the formatting menus are accessible", async ({ page }) => {
  await page.setViewportSize(DESKTOP_VIEWPORT);
  await seedStorage(page, { remove: ["noyau:notes-format"] });
  await page.goto("/e2e/notes.html");
  await page.locator(".nyn-item", { has: page.locator(".nyn-item-top b", { hasText: "Idées en vrac" }) }).click();
  await page.getByRole("button", { name: "Plus de mise en forme" }).click();
  const menu = page.getByRole("menu", { name: "Plus de mise en forme" });
  await expect(menu.getByRole("menuitem", { name: "Encadré" })).toBeVisible();
  expect(await auditUi(page, { scope: ".nyn-format-menu" })).toEqual([]);
  await page.screenshot({ path: shotPath("obsidian-editor-menu.png") });
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Markdown" }).click();
  const source = "---\ntags: [atlas]\n---\n\n# Note";
  await page.getByRole("textbox", { name: "Contenu" }).fill(source);
  await page.getByRole("tab", { name: "Visuel" }).click();
  await expect(page.getByRole("status").filter({ hasText: "ne peut pas être conservé" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Contenu" })).toHaveValue(source);
});


test("the / and # menus offer blocks and tags respectively", async ({ page }) => {
  await page.setViewportSize(DESKTOP_VIEWPORT);
  await seedStorage(page, { remove: ["noyau:notes-format"] });
  await page.goto("/e2e/notes.html");
  await page.locator(".nyn-item", { has: page.locator(".nyn-item-top b", { hasText: "Idées en vrac" }) }).click();
  const doc = page.locator(".nyn-rich-doc");
  await doc.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/enca");
  await expect(page.getByRole("listbox", { name: "Blocs et tâches" }).getByRole("option", { name: "Encadré" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("#lance");
  await expect(page.getByRole("listbox", { name: "Étiquettes et tâches" }).getByRole("option", { name: "#lancement" })).toBeVisible();
});
