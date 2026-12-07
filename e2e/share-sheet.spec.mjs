// SPDX-License-Identifier: AGPL-3.0-only
import { waitForAnimations } from "./helpers/settle.mjs";
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";

test.beforeEach(async ({ page }) => {
  await seedStorage(page);
});
const open = async (page, kind, theme, width) => {
  await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
  await page.goto(`/e2e/share-sheet.html?case=${kind}&theme=${theme}`);
  await expect(page.getByRole("dialog", { name: "Envoyer à un agent" })).toBeVisible();
  await waitForAnimations(page);
};

for (const theme of ["noyau", "light"]) for (const width of [390, 1280]) for (const kind of ["files", "empty", "long", "toobig", "link"]) {
  test(`share sheet ${kind} ${theme} ${width} passes the UI audit`, async ({ page }) => {
    await open(page, kind, theme, width);
    expect(await auditUi(page, { scope: ".share-sheet" })).toEqual([]);
    const box = await page.locator(".share-sheet").boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: shotPath(`share-sheet-${kind}-${theme}-${width}.png`) });
  });
}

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

test("search with no match shows a clear empty state", async ({ page }) => {
  await open(page, "files", "light", 1280);
  await page.getByRole("searchbox", { name: "Rechercher un agent" }).fill("zzz");
  await expect(page.getByText("Aucun agent ne correspond à « zzz ».")).toBeVisible();
  expect(await auditUi(page, { scope: ".share-sheet" })).toEqual([]);
});

test("no writable agent: explains why and blocks sending", async ({ page }) => {
  await open(page, "empty", "noyau", 390);
  await expect(page.getByText("Aucun agent ne peut recevoir ce partage", { exact: false })).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Envoyer", exact: true })).toBeDisabled();
});

test("long text leaves as a .txt attachment", async ({ page }) => {
  await open(page, "long", "noyau", 390);
  await expect(page.getByText("Texte long : il partira en fichier joint", { exact: false })).toBeVisible();
  await page.getByRole("radio").first().click();
  await page.getByRole("button", { name: "Envoyer", exact: true }).click();
  await expect(page.locator("#result")).toHaveText("sent:a3");
  const uploads = await page.evaluate(() => window.__uploads);
  expect(uploads).toHaveLength(1); expect(uploads[0].name).toMatch(/\.txt$/);
  const sent = await page.evaluate(() => window.__sent.text);
  expect(sent).toContain("Compte rendu de réunion"); expect(sent).toContain("https://example.com/compte-rendu"); expect(sent).toMatch(/Fichier joint : \/srv\/uploads\/.+\.txt$/);
});

test("file over 500 MB blocks sending until removed", async ({ page }) => {
  await open(page, "toobig", "noyau", 390);
  await expect(page.getByText("1 fichier dépasse 500 Mo", { exact: false })).toBeVisible();
  await page.getByRole("radio").first().click();
  const send = page.getByRole("button", { name: "Envoyer", exact: true });
  await expect(send).toBeDisabled();
  await page.getByRole("button", { name: "Retirer video-4k.mov" }).click();
  await expect(send).toBeEnabled();
});

test("shared link alone is sent as the link", async ({ page }) => {
  await open(page, "link", "noyau", 390);
  await expect(page.getByText("Lien", { exact: true })).toBeVisible();
  await page.getByRole("radio").first().click();
  await page.getByRole("button", { name: "Envoyer", exact: true }).click();
  expect(await page.evaluate(() => window.__sent.text)).toBe("https://getnoyau.com/blog/agents-ia-equipe");
  expect(await page.evaluate(() => window.__uploads)).toHaveLength(0);
});

test("network failure keeps the sheet open with a clear message", async ({ page }) => {
  await open(page, "fail", "noyau", 390);
  await page.getByRole("radio").first().click();
  await page.getByRole("button", { name: "Envoyer", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Connexion perdue : le partage reste en attente, réessayez une fois reconnecté.");
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("Escape means later, cancel discards", async ({ page }) => {
  await open(page, "files", "noyau", 1280);
  await page.keyboard.press("Escape");
  await expect(page.locator("#result")).toHaveText("later");
  await open(page, "files", "noyau", 1280);
  await page.getByRole("button", { name: "Annuler le partage" }).click();
  await expect(page.locator("#result")).toHaveText("cancelled");
});

for (const width of [390, 1280]) {
  test(`sharing sends the full URL to a working agent at ${width}px`, async ({ page }) => {
    await open(page, "host", "noyau", width);
    await page.getByRole("radio").first().click();
    await page.getByRole("textbox", { name: "Message pour l'agent (facultatif)" }).fill("Read this before continuing");
    expect(await auditUi(page, { scope: ".share-sheet" })).toEqual([]);
    await page.screenshot({ path: shotPath(`share-working-agent-${width}.png`) });
    await page.getByRole("button", { name: "Envoyer", exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.__sent)).toEqual({
      path: "/api/sessions/a1/message", method: "POST", steer: true,
      text: "Read this before continuing\n\nTimon - AI…\n\nArticle preview\n\nhttps://example.com/article?source=mobile&view=full#details",
    });
    await expect.poll(() => page.evaluate(() => window.__opened)).toBe("a1");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
}
