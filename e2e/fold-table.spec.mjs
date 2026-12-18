// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { allowClipboard } from "./helpers/clipboard.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { openRich } from "./helpers/display-fixture.mjs";

const longPaste = Array.from({ length: 40 }, (_, index) => `ligne ${index + 1} du journal collé`).join("\n");
const messages = [
  { direction: "in", kind: "founder", text: `Regarde ce journal :\n${longPaste}`, at: 1700000000000 },
  { direction: "in", kind: "founder", text: "Court message", at: 1700000000500 },
  { direction: "out", kind: "reply", text: "| Fichier | Note |\n|---|---|\n| src/a.js | ok, \"testé\" |\n| src/b.js | à revoir |", at: 1700000001000 },
];

for (const [name, width, height] of [["bureau", 1280, 900], ["telephone", 390, 844]]) {
  test(`long message folded then unfolded (${name})`, async ({ page }) => {
    await openRich(page, { width, height, messages });
    const folded = page.locator(".ny-folded");
    await expect(folded).toHaveCount(1);
    const toggle = folded.getByRole("button", { name: "Afficher tout (41 lignes)" });
    await expect(toggle).toBeVisible();
    const before = await folded.locator(".ny-folded-body").evaluate((node) => node.clientHeight);
    await folded.scrollIntoViewIfNeeded();
    await folded.locator("xpath=ancestor::*[contains(@class,'agent-chat-message')][1]").screenshot({ path: shotPath(`affichage-apres-repli-${name}.png`) });
    await toggle.click();
    await expect(folded.getByRole("button", { name: "Réduire" })).toHaveAttribute("aria-expanded", "true");
    const after = await folded.locator(".ny-folded-body").evaluate((node) => node.clientHeight);
    expect(after).toBeGreaterThan(before * 2);
    await expect(folded).toContainText("ligne 40 du journal collé");
  });
}

test("table Copier menu: Markdown, spreadsheet and CSV", async ({ page, context }) => {
  await allowClipboard(context);
  await openRich(page, { messages });
  const table = page.locator(".ny-table");
  await table.hover();
  await table.getByRole("button", { name: "Copier le tableau" }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  const box = await table.boundingBox();
  await page.screenshot({ path: shotPath("affichage-apres-tableau.png"), clip: { x: box.x - 8, y: box.y - 8, width: box.width + 16, height: box.height + 90 } });
  await page.getByRole("menuitem", { name: "Pour un tableur" }).click();
  await expect(table.getByRole("button", { name: "Tableau copié" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Fichier\tNote\nsrc/a.js\tok, \"testé\"\nsrc/b.js\tà revoir");
  await table.getByRole("button", { name: "Tableau copié" }).click();
  await page.getByRole("menuitem", { name: "En CSV" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Fichier,Note\nsrc/a.js,\"ok, \"\"testé\"\"\"\nsrc/b.js,à revoir");
  await table.getByRole("button", { name: /copié|Copier/ }).click();
  await page.getByRole("menuitem", { name: "En Markdown" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("| Fichier | Note |\n| --- | --- |\n| src/a.js | ok, \"testé\" |\n| src/b.js | à revoir |");
  await page.keyboard.press("Escape");
});

test("phone 390: a wide table keeps readable columns and scrolls", async ({ page }) => {
  const wide = "| | Copier Open WebUI | AGPL seule | AGPL + mention |\n|---|---|---|---|\n| Marque blanche vendable | Oui | Moyennement : on vend surtout la dispense de publier le code | **Oui** |\n| Accueil par les développeurs | **Critiqué** : Open WebUI a reçu beaucoup de reproches | Excellent | Bon : usage classique |";
  await openRich(page, { width: 390, height: 844, messages: [{ direction: "out", kind: "reply", text: wide, at: 1700000001000 }] });
  const table = page.locator(".ny-table table");
  await expect(table).toBeVisible();
  const narrowest = await table.locator("td, th").evaluateAll((cells) => Math.min(...cells.map((cell) => cell.getBoundingClientRect().width)));
  expect(narrowest).toBeGreaterThan(80);
  const scroll = page.locator(".ny-table-scroll");
  expect(await scroll.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
  const box = await scroll.boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(391);
});
