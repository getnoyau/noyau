// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { openRich } from "./display-fixture.mjs";

const reply = [
  "Voici les trois plats proposés :",
  "",
  "![Boulettes aux haricots blancs](/courses/dishes/boulettes-haricots-blancs.webp)",
  "![Dinde aux petits pois](/courses/dishes/dinde-petits-pois.webp)",
  "![Gratin saumon poireaux](/courses/dishes/gratin-saumon-poireaux.webp)",
  "",
  "![Image manquante](/introuvable.png)",
].join("\n");
const messages = [
  { direction: "in", kind: "founder", text: "Montre les plats", at: 1700000000000 },
  { direction: "out", kind: "reply", text: reply, at: 1700000001000 },
];

for (const [name, width, height] of [["bureau", 1280, 900], ["telephone", 390, 844]]) {
  test(`visionneuse d'images avec galerie (${name})`, async ({ page }) => {
    await openRich(page, { width, height, messages });
    await expect(page.locator(".ny-image-thumb")).toHaveCount(3);
    await expect(page.locator(".ny-image-missing")).toContainText("Image manquante");
    await expect(page.locator(".ny-image-thumb img").last()).toHaveJSProperty("complete", true);
    await page.locator(".agent-chat-message.assistant").last().screenshot({ path: `.data/captures/affichage-apres-images-${name}.png` });
    await page.getByRole("button", { name: "Agrandir l'image : Dinde aux petits pois" }).click();
    const viewer = page.getByRole("dialog", { name: "Visionneuse d'images" });
    await expect(viewer).toBeVisible();
    await expect(viewer.locator(".ny-lightbox-count")).toHaveText("2 / 3");
    await expect(viewer.locator(".ny-lightbox-caption")).toHaveText("Dinde aux petits pois");
    await expect(viewer.locator(".ny-lightbox-stage img")).toHaveJSProperty("complete", true);
    await page.screenshot({ path: `.data/captures/affichage-apres-visionneuse-${name}.png` });
    await page.keyboard.press("ArrowRight");
    await expect(viewer.locator(".ny-lightbox-count")).toHaveText("3 / 3");
    await page.keyboard.press("ArrowRight");
    await expect(viewer.locator(".ny-lightbox-count")).toHaveText("1 / 3");
    await viewer.getByRole("button", { name: "Image précédente" }).click();
    await expect(viewer.locator(".ny-lightbox-caption")).toHaveText("Gratin saumon poireaux");
    await viewer.getByRole("button", { name: "Image 2" }).click();
    await expect(viewer.locator(".ny-lightbox-count")).toHaveText("2 / 3");
    await viewer.locator(".ny-lightbox-stage img").click();
    await expect(viewer.locator(".ny-lightbox-stage")).toHaveClass(/zoomed/);
    await page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Agrandir l'image : Dinde aux petits pois" })).toBeFocused();
  });
}
