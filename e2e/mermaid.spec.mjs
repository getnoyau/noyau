// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { openRich } from "./display-fixture.mjs";

const diagram = ["```mermaid", "flowchart LR", "  A[Demande] --> B{Tests verts ?}", "  B -- oui --> C[Commit et push]", "  B -- non --> D[Corriger]", "  D --> B", "```"].join("\n");
const broken = ["```mermaid", "flowchart LR", "  A --> ((", "```"].join("\n");
const messages = [
  { direction: "in", kind: "founder", text: "Montre le flux", at: 1700000000000 },
  { direction: "out", kind: "reply", text: `Voici le flux :\n\n${diagram}\n\nEt un brouillon :\n\n${broken}`, at: 1700000001000 },
];

for (const [name, theme, width, height] of [["bureau-sombre", "noyau", 1280, 900], ["bureau-clair", "light", 1280, 900], ["telephone", "noyau", 390, 844]]) {
  test(`diagramme Mermaid rendu (${name})`, async ({ page }) => {
    await openRich(page, { theme, width, height, messages });
    const block = page.locator(".ny-mermaid").first();
    const svg = block.locator(".ny-mermaid-figure svg");
    await expect(svg).toBeVisible({ timeout: 15000 });
    await expect(svg).toContainText("Tests verts ?");
    await expect(svg).toContainText("Commit et push");
    await expect(svg.locator("script")).toHaveCount(0);
    const invalid = page.locator(".ny-mermaid.invalid");
    await expect(invalid.locator(".ny-mermaid-error")).toContainText("Diagramme illisible");
    await expect(invalid.locator(".ny-mermaid-code")).toContainText("A --> ((");
    await block.scrollIntoViewIfNeeded();
    await block.screenshot({ path: `.data/captures/affichage-apres-mermaid-${name}.png` });
    if (name !== "bureau-sombre") return;
    await block.getByRole("button", { name: "Code", exact: true }).click();
    await expect(block.locator(".ny-mermaid-code")).toContainText("flowchart LR");
    await block.getByRole("button", { name: "Diagramme", exact: true }).click();
    await expect(block.locator(".ny-mermaid-figure svg")).toBeVisible();
    await block.getByRole("button", { name: "Agrandir le diagramme" }).click();
    const viewer = page.getByRole("dialog", { name: "Visionneuse d'images" });
    await expect(viewer.locator(".ny-lightbox-stage img")).toHaveJSProperty("complete", true);
    expect(await viewer.locator(".ny-lightbox-stage img").evaluate((img) => img.naturalWidth)).toBeGreaterThan(100);
    await page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);
  });
}
