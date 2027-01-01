// SPDX-License-Identifier: AGPL-3.0-only
import { waitForAnimations } from "./helpers/settle.mjs";
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";

test.beforeEach(async ({ page }) => {
  await seedStorage(page);
});
const open = async (page, kind, theme, width) => {
  await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
  await page.goto(`/e2e/share-sheet.html?case=${kind}&theme=${theme}`);
  await expect(page.getByRole("dialog", { name: "Envoyer à un agent" })).toBeVisible();
  await waitForAnimations(page);
};

test("several files: recent agent first, upload each file then send one message", async ({ page }) => {
  await open(page, "files", "noyau", 390);
  const agents = page.getByRole("radiogroup", { name: "Agent destinataire" }).getByRole("radio");
  await expect(agents).toHaveCount(3);
  await expect(agents.first()).toContainText("Assistant courses");
  await expect(page.locator(".share-sheet-thumb img")).toHaveCount(1);
  await expect(page.getByText("3 fichiers", { exact: false })).toBeVisible();
  const send = page.getByRole("button", { name: "Envoyer", exact: true });
  await expect(send).toBeDisabled();
  await page.getByRole("button", { name: "Retirer notes.txt" }).click();
  await page.getByRole("searchbox", { name: "Rechercher un agent" }).fill("compta");
  await expect(agents).toHaveCount(1);
  await agents.first().click();
  await page.getByRole("textbox", { name: "Message pour l'agent (facultatif)" }).fill("Range ces documents");
  await send.click();
  await expect(page.locator("#result")).toHaveText("sent:a1");
  const uploads = await page.evaluate(() => window.__uploads);
  expect(uploads.map((item) => item.name)).toEqual(["photo-plage-ete-2026.png", "Facture électricité novembre 2026 - fournisseur avec un nom très long.pdf"]);
  expect(uploads.every((item) => item.sessionId === "a1")).toBe(true);
  const sent = await page.evaluate(() => window.__sent.text);
  expect(sent).toBe("Range ces documents\n\nFichier joint : /srv/uploads/photo-plage-ete-2026.png\nFichier joint : /srv/uploads/Facture électricité novembre 2026 - fournisseur avec un nom très long.pdf");
});
