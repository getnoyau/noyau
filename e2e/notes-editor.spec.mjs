// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { CDP_ONLY } from "./helpers/touch.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { waitForAnimations, waitForStableBox } from "./helpers/settle.mjs";

// Space touch moves to simulate a real swipe.
const TOUCH_MOVE_INTERVAL_MS = 16;
// Observe that opening the note does not trigger a save.
const NO_SAVE_OBSERVATION_MS = 1200;

// Visual notes editor, clean creation screen, @ and # links, row swiping on phone.
const calls = (page) => page.evaluate(() => window.apiCalls);
const lastBody = async (page) => (await calls(page)).filter((call) => call.method === "PATCH" && typeof call.body.body === "string").at(-1)?.body.body;
const item = (page, title) => page.locator(".nyn-item", { has: page.locator(".nyn-item-top b", { hasText: title }) });
const row = (page, title) => page.locator(".nyn-items > li", { has: page.locator(".nyn-item-top b", { hasText: title }) });
const doc = (page) => page.locator(".nyn-rich-doc");
const mockup = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#4f7cff"/></svg>`;

async function swipe(page, locator, dx) {
  await waitForStableBox(locator);
  const box = await locator.boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const y = box.y + box.height / 2;
  const x = box.x + box.width / 2;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let step = 1; step <= 10; step += 1) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + (dx * step) / 10, y }] });
    await page.waitForTimeout(TOUCH_MOVE_INTERVAL_MS);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

test.beforeEach(async ({ page }) => {
  await seedStorage(page, { remove: ["noyau:notes-format"] });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/e2e/notes.html");
  await expect(item(page, "Plan de lancement Atlas")).toBeVisible();
});

test.describe("visual editor", () => {
  test("renders headings, checkboxes, table and chips; opening without editing writes nothing", async ({ page }) => {
    await item(page, "Plan de lancement Atlas").click();
    await expect(doc(page).locator("h2")).toHaveText("Objectifs");
    await expect(doc(page).locator("ul[data-type=taskList] input[type=checkbox]")).toHaveCount(3);
    await expect(doc(page).locator("table td")).toContainText(["Bêta", "Alex", "Annonce", "Léa"]);
    await expect(doc(page).locator("blockquote")).toHaveText("Lancement visé : semaine 49.");
    await expect(doc(page).locator("a.nyn-chip-session")).toHaveText("Revue API Atlas");
    await expect(doc(page).locator("a.nyn-chip-todo")).toContainText("K2F4");
    await page.waitForTimeout(NO_SAVE_OBSERVATION_MS);
    expect(await lastBody(page)).toBeUndefined();
  });

  test("ticking a checkbox and formatting save Markdown", async ({ page }) => {
    await item(page, "Plan de lancement Atlas").click();
    await doc(page).locator("ul[data-type=taskList] input[type=checkbox]").nth(1).check();
    await expect.poll(() => lastBody(page)).toContain("- [x] Relire la page tarifs");
    const body = await lastBody(page);
    expect(body).toContain("Suivi dans [Revue API Atlas](?session=s-1)");
    expect(body).toContain("| Bêta");

    await doc(page).locator("blockquote p").click();
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Titre de section" }).click();
    await page.keyboard.type("Risques");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Gras" }).click();
    await page.keyboard.type("Paiement");
    await page.getByRole("button", { name: "Gras" }).click();
    await page.keyboard.type(" à revoir");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Liste", exact: true }).click();
    await page.keyboard.type("Stripe");
    await expect.poll(() => lastBody(page)).toMatch(/## Risques\n\n\*\*Paiement\*\* à revoir\n\n- Stripe/);
  });

  test("the Markdown stays editable and comes back rendered in the visual editor", async ({ page }) => {
    await item(page, "Idées en vrac").click();
    await page.getByRole("tab", { name: "Markdown" }).click();
    const area = page.getByRole("textbox", { name: "Contenu" });
    await expect(area).toHaveValue(/- Mode hors ligne/);
    await area.fill("# Idées\n\n- [ ] Mode sépia\n\n`code`");
    await page.getByRole("tab", { name: "Visuel" }).click();
    await expect(doc(page).locator("h1")).toHaveText("Idées");
    await expect(doc(page).locator("ul[data-type=taskList] li > div")).toHaveText("Mode sépia");
    await expect(doc(page).getByRole("checkbox", { name: "Cocher « Mode sépia »" })).not.toBeChecked();
    await expect(doc(page).locator("code")).toHaveText("code");
    await expect.poll(() => lastBody(page)).toBe("# Idées\n\n- [ ] Mode sépia\n\n`code`");
  });

  test("an uploaded image shows in the editor and is saved as Markdown", async ({ page }) => {
    await page.route("**/api/notes/files**", async (route) => {
      const request = route.request();
      if (request.method() !== "POST") return route.fulfill({ status: 200, contentType: "image/svg+xml", body: mockup });
      await new Promise((resolve) => setTimeout(resolve, 250));
      const id = "1".repeat(32);
      return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ id, name: "maquette.svg", markdown: `![maquette](/api/notes/files/${id}/maquette.svg)`, image: true }) });
    });
    await item(page, "Idées en vrac").click();
    await doc(page).locator("li").last().click();
    await page.keyboard.press("End");
    await page.locator('input[type=file][accept="image/*"]').setInputFiles({ name: "maquette.svg", mimeType: "image/svg+xml", buffer: Buffer.from(mockup) });
    await expect(doc(page).locator(".nyn-upload-pending")).toBeVisible();
    await expect(doc(page).locator('img[alt="maquette"]')).toBeVisible();
    await expect.poll(() => lastBody(page)).toContain(`![maquette](/api/notes/files/${"1".repeat(32)}/maquette.svg)`);
    expect(await lastBody(page)).not.toContain("Envoi de");
  });
});

test.describe("link a task or an agent", () => {
  test("@ offers agents and threads, the chip opens the thread", async ({ page }) => {
    await item(page, "Idées en vrac").click();
    await doc(page).locator("li").last().click();
    await page.keyboard.press("End");
    await page.keyboard.type(" avec @régl");
    const list = page.getByRole("listbox", { name: "Fils et notes" });
    await expect(list.getByRole("option")).toHaveCount(1);
    await expect(list.getByRole("option")).toContainText("Refonte des réglages");
    await page.keyboard.press("Enter");
    await expect(list).toHaveCount(0);
    const chip = doc(page).locator("a.nyn-chip-session", { hasText: "Refonte des réglages" });
    await expect(chip).toBeVisible();
    await expect.poll(() => lastBody(page)).toContain("Thème sépia ? avec [Refonte des réglages](?session=s-2)");
    await chip.click();
    expect(await page.evaluate(() => window.openedSessions)).toEqual(["s-2"]);
  });

  test("# and / offer the open tasks", async ({ page }) => {
    await item(page, "Idées en vrac").click();
    await doc(page).locator("li").last().click();
    await page.keyboard.press("End");
    await page.keyboard.type(" #tarifs");
    const list = page.getByRole("listbox", { name: "Tâches" });
    await expect(list.getByRole("option")).toContainText(["Relire la page tarifs"]);
    await list.getByRole("option").first().click();
    await expect(doc(page).locator("a.nyn-chip-todo")).toContainText("Relire la page tarifs");
    await expect.poll(() => lastBody(page)).toMatch(/\[[^\]]*Relire la page tarifs\]\(\?todo=t-2\)/);
    await page.keyboard.type("puis /export");
    await expect(page.getByRole("listbox", { name: "Tâches" }).getByRole("option")).toContainText(["Corriger l'export CSV"]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("listbox")).toHaveCount(0);
  });

  test("the Lier button inserts a task chip", async ({ page }) => {
    await item(page, "Idées en vrac").click();
    await doc(page).locator("li").last().click();
    await page.keyboard.press("End");
    await page.getByRole("button", { name: "Lier un fil, une tâche…" }).click();
    await page.getByRole("tab", { name: "Tâches" }).click();
    await page.getByRole("textbox", { name: "Rechercher", exact: true }).fill("export");
    await page.keyboard.press("Enter");
    await expect(doc(page).locator("a.nyn-chip-todo")).toContainText("Corriger l'export CSV");
    await expect.poll(() => lastBody(page)).toMatch(/Thème sépia \? \[[^\]]*Corriger l'export CSV\]\(\?todo=t-1\)/);
  });
});

test.describe("phone", () => {
  test.use({ hasTouch: true });
  // The page opens at desktop width: let the list finish its switch to the phone layout before touching it.
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await waitForAnimations(page);
    await waitForStableBox(item(page, "Idées en vrac"));
  });

  test("a new note shows only the title and body, cursor in the title", async ({ page }) => {
    await page.getByRole("button", { name: "Nouvelle note" }).first().click();
    const title = page.getByRole("textbox", { name: "Titre" });
    await expect(title).toBeFocused();
    await expect(page.getByRole("textbox", { name: "Étiquettes" })).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: "Carnet" })).toHaveCount(0);
    await expect(page.locator(".nyn-details-toggle")).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.type("Courses");
    await page.keyboard.press("Enter");
    await expect(doc(page)).toBeFocused();
    await expect(page.getByRole("toolbar", { name: "Mise en forme" })).toBeVisible();
    await page.getByRole("button", { name: "Case à cocher" }).click();
    await page.keyboard.type("Pain");
    await expect.poll(() => lastBody(page)).toBe("- [ ] Pain");
    await page.locator(".nyn-details-toggle").click();
    await expect(page.getByRole("textbox", { name: "Étiquettes" })).toBeVisible();
  });

  test("typing right after Enter, editor not loaded yet: the text goes in the body", async ({ page }) => {
    await page.route(/note-rich-editor/, async (route) => { await new Promise((resolve) => setTimeout(resolve, 1500)); await route.continue(); });
    await page.goto("/e2e/notes.html");
    await page.getByRole("button", { name: "Nouvelle note" }).first().click();
    await expect(page.getByRole("textbox", { name: "Titre" })).toBeFocused();
    await page.keyboard.type("Courses");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Pain");
    await expect(doc(page)).toHaveText("Pain");
    await expect(page.getByRole("textbox", { name: "Titre" })).toHaveValue("Courses");
    await page.keyboard.type(" frais");
    await expect.poll(() => lastBody(page)).toBe("Pain frais");
  });

  test("typing before the new note opens: the letters go in the title", async ({ page }) => {
    await page.evaluate(() => { window.apiDelay = (url, method) => (method === "POST" && url === "/api/notes" ? 800 : 0); });
    await page.getByRole("button", { name: "Nouvelle note" }).first().click();
    await page.keyboard.type("Cou");
    await expect(page.getByRole("textbox", { name: "Titre" })).toBeFocused();
    await page.keyboard.type("rses");
    await expect(page.getByRole("textbox", { name: "Titre" })).toHaveValue("Courses");
    await expect.poll(async () => (await calls(page)).filter((call) => call.method === "PATCH").at(-1)?.body.title).toBe("Courses");
  });

  test("the ••• menu lets you link a thread", async ({ page }) => {
    await item(page, "Idées en vrac").click();
    await page.getByRole("button", { name: "Plus d'actions" }).click();
    await page.getByRole("menuitem", { name: "Lier un fil, une tâche…" }).click();
    const input = page.getByRole("textbox", { name: "Rechercher", exact: true });
    await expect(input).toBeVisible();
    // Pinned to the top of the screen, above where the keyboard opens.
    expect((await page.locator(".nyn-picker").boundingBox()).y).toBeLessThan(80);
    await input.fill("Revue");
    // Enter picks the first result: wait for it, the search answers late under load.
    await expect(page.locator(".nyn-picker")).toContainText("Revue API Atlas");
    await page.keyboard.press("Enter");
    await expect(doc(page).locator("a.nyn-chip-session")).toHaveText("Revue API Atlas");
  });

  test("swiping left trashes with Annuler, swiping right pins", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", CDP_ONLY);
    await swipe(page, row(page, "Idées en vrac"), -280);
    await expect(item(page, "Idées en vrac")).toHaveCount(0);
    const toast = page.locator(".nyn-toast");
    await expect(toast).toContainText("« Idées en vrac » mise à la corbeille.");
    expect((await calls(page)).some((call) => call.method === "DELETE" && call.url.includes("n-3"))).toBe(true);
    await toast.getByRole("button", { name: "Annuler" }).click();
    await expect(item(page, "Idées en vrac")).toBeVisible();
    expect((await calls(page)).some((call) => call.method === "POST" && call.url.includes("n-3/restore"))).toBe(true);

    await swipe(page, row(page, "Idées en vrac"), 240);
    await expect(page.locator(".nyn-toast")).toContainText("Note épinglée.");
    await expect(item(page, "Idées en vrac").locator(".nyn-item-top svg")).toBeVisible();
    // A swipe must not open the note.
    await expect(page.getByRole("textbox", { name: "Titre" })).toHaveCount(0);
  });
});
