// SPDX-License-Identifier: AGPL-3.0-only
// File chips: tappable before sending, two columns on a phone, same compact chip once sent or queued.
import { test, expect } from "@playwright/test";
import sharp from "sharp";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

test.use({ serviceWorkers: "block", locale: "fr-FR" });
test.describe.configure({ timeout: 120_000 });
const shots = process.env.MOBILE_CAPTURE;
const FILES = ["photo.png", "capture-ecran-du-tableau-de-bord-des-paiements-version-finale.png", "plan.png", "cahier-des-charges.pdf"];
const PREFIX = "noyau-agent-m1a2b3c4-d5e6-mx2anitu-e2e364-";

async function open(page, theme) {
  const png = await sharp({ create: { width: 320, height: 200, channels: 3, background: "#3f8f6b" } }).png().toBuffer();
  await page.addInitScript((value) => { localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:demo-theme", value); }, theme);
  await page.goto("/?demo=1&session=demo-atlas-checkout", { timeout: 60_000 });
  await expect(page.locator(".terminal-page .agent-chat-compose")).toBeVisible({ timeout: 30_000 });
  // The demo has no upload storage: serve it here.
  await page.evaluate(({ prefix, bytes }) => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      const url = String(input?.url || input);
      if (url.endsWith("/api/uploads/file")) {
        const name = init.body.get("file").name;
        return new Response(JSON.stringify({ path: `/srv/noyau/.data/uploads/profiles/${localStorage.getItem("noyau:profile") || "demo"}/${prefix}${name}`, name }), { headers: { "content-type": "application/json" } });
      }
      if (url.includes("/api/uploads/files/")) return new Response(new Uint8Array(bytes), { headers: { "content-type": "image/png" } });
      return original(input, init);
    };
  }, { prefix: PREFIX, bytes: [...png] });
  await page.locator(".terminal-page .agent-chat-attach input[type=file]").first().setInputFiles(FILES.map((name) => ({ name, mimeType: name.endsWith(".png") ? "image/png" : "application/pdf", buffer: png })));
  await expect(page.locator(".agent-chat-attachments .agent-chat-attachment")).toHaveCount(FILES.length);
}

// Rows of chips: [[left, left], …] grouped by vertical position.
const rows = async (chips) => {
  const boxes = await chips.evaluateAll((nodes) => nodes.map((node) => { const box = node.getBoundingClientRect(); return { top: Math.round(box.top), left: Math.round(box.left), width: Math.round(box.width), height: Math.round(box.height) }; }));
  return Object.values(Object.groupBy(boxes, (box) => box.top));
};

const expectTwoColumns = (grid, { maxHeight = 44 } = {}) => {
  expect(grid.map((row) => row.length)).toEqual([2, 2]);
  for (const column of [0, 1]) expect(new Set(grid.map((row) => row[column].left)).size, "aligned columns").toBe(1);
  expect(new Set(grid.flat().map((box) => box.width)).size, "same width").toBe(1);
  expect(Math.max(...grid.flat().map((box) => box.height)), "chip height").toBeLessThanOrEqual(maxHeight);
};

for (const width of [1280, 390]) for (const theme of ["noyau", "light"]) test.describe(`${width} px, ${theme}`, () => {
  const phone = width === 390;
  test.use({ viewport: { width, height: phone ? 844 : 860 }, hasTouch: phone, isMobile: phone });

  test("file chips in the composer then in the queued message", async ({ page }) => {
    const shot = async (name) => {
      if (shots) {
        await page.screenshot({ path: shotPath(`${width}-${theme}-${name}.png`, shots) });
      }
    };
    await open(page, theme);
    const chips = page.locator(".agent-chat-attachments .agent-chat-attachment");
    await expect(chips.locator(".ny-attachment-thumb img")).toHaveCount(3);
    expect(await auditUi(page, { scope: ".terminal-page .agent-chat-attachments" })).toEqual([]);
    if (phone) expectTwoColumns(await rows(chips));
    await shot("1-composeur");

    // The chip opens the preview, under the name the user picked; closing keeps the attachment.
    await chips.first().getByRole("button", { name: "Aperçu de photo.png" }).click();
    const modal = page.locator(".project-file-preview-modal");
    await expect(modal.locator(".ny-modal-head")).toContainText("photo.png");
    await expect(modal.locator("img").first()).toBeVisible();
    await shot("2-apercu");
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    await expect(chips).toHaveCount(FILES.length);

    // Demo agent busy: the message waits in the queue, with its files.
    const field = page.locator(".terminal-page .agent-chat-compose textarea");
    await field.fill("Regarde ces fichiers avant de continuer.");
    const later = page.getByRole("button", { name: "Mettre en file d'attente pour plus tard" });
    if (!await later.isVisible()) await page.getByRole("button", { name: "Plus d’outils" }).click();
    await later.click();
    const message = page.locator(".agent-chat-message.user").filter({ hasText: "Regarde ces fichiers" });
    const actions = message.locator(".agent-chat-queue-actions");
    await expect(actions.getByRole("button", { name: "Envoyer maintenant" })).toBeVisible();
    const sent = message.locator(".agent-chat-sent-file");
    await expect(sent).toHaveCount(FILES.length);
    await expect(sent.locator(".ny-attachment-thumb img")).toHaveCount(3);
    expect(await sent.first().evaluate((el) => getComputedStyle(el.querySelector(".ny-attachment-name")).fontFamily)).not.toMatch(/mono/i);
    const gap = await message.locator(".agent-chat-bubble").evaluate((bubble) => {
      const files = bubble.querySelector(".agent-chat-sent-files");
      const range = document.createRange(); range.setStart(bubble, 0); range.setEndBefore(files);
      return files.getBoundingClientRect().top - range.getBoundingClientRect().bottom;
    });
    expect(gap, "space below the text").toBeGreaterThanOrEqual(8);
    expect(gap, "space below the text").toBeLessThanOrEqual(14);
    if (phone) expectTwoColumns(await rows(sent), { maxHeight: 180 });
    await message.scrollIntoViewIfNeeded();
    await shot("3-en-file");
    const buttons = await actions.locator("button").evaluateAll((nodes) => nodes.map((node) => { const box = node.getBoundingClientRect(); return { top: box.top, height: box.height, border: getComputedStyle(node).borderTopWidth }; }));
    for (const button of buttons) { expect(button.height).toBeLessThanOrEqual(32); expect(button.border).toBe("0px"); }
    expect(new Set(buttons.map((button) => Math.round(button.top))).size, "buttons on one line").toBe(1);
    expect(await auditUi(page, { scope: ".agent-chat-message.user:has(.agent-chat-queue-actions)" })).toEqual([]);
    await sent.first().getByRole("button", { name: "Aperçu de photo.png" }).click();
    await expect(modal.locator(".ny-modal-head")).toContainText("photo.png");
    await page.keyboard.press("Escape");
    await actions.getByRole("button", { name: /^Annuler/ }).click();
    await expect(message).toHaveCount(0);
  });
});

// Annotator tools read as icon + label, like Undo and Clear next to them.
for (const width of [1280, 390]) for (const theme of ["noyau", "light"]) test(`annotator tools carry icons at ${width} px (${theme})`, async ({ page }) => {
  const phone = width === 390;
  await page.setViewportSize({ width, height: phone ? 844 : 860 });
  await open(page, theme);
  await page.locator(".agent-chat-attachments .ny-attachment-annotate").first().click();
  const tools = page.locator(".annotator-group[role=radiogroup] button");
  await expect(tools).toHaveCount(3);
  for (const label of ["Dessiner", "Flèche", "Texte"]) await expect(tools.filter({ hasText: label }).locator("svg")).toHaveCount(1);
  expect(await auditUi(page, { scope: ".annotator-toolbar" })).toEqual([]);
  if (shots) await page.locator(".annotator-toolbar").screenshot({ path: shotPath(`annotator-${width}-${theme}.png`, shots) });
});
