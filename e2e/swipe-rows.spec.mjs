// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

// Glissement des lignes au doigt (téléphone) : Tâches, Fils, notifications. Vrais gestes tactiles via CDP.
test.use({ serviceWorkers: "block", locale: "fr-FR", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const shots = process.env.MOBILE_CAPTURE;

async function touch(page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y]) => ({ x, y })) });
  return {
    // Glisse horizontalement depuis (x, y) de dx pixels, en `steps` pas espacés de `pause` ms ; hold : garde le doigt posé.
    async swipe(x, y, dx, { steps = 12, pause = 16, hold = false } = {}) {
      await send("touchStart", [[x, y]]);
      for (let i = 1; i <= steps; i += 1) { await send("touchMove", [[x + (dx * i) / steps, y + i * 0.3]]); await page.waitForTimeout(pause); }
      if (!hold) await send("touchEnd", []);
    },
    end: () => send("touchEnd", []),
  };
}
const center = async (locator) => { const box = await locator.boundingBox(); return { x: box.x + box.width / 2, y: box.y + box.height / 2, box }; };

test("Tâches : glisser à droite termine, à gauche supprime avec Annuler, le bord gauche reste au retour iOS", async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem("noyau:demo", "1"); window.__vibrations = 0; navigator.vibrate = () => { window.__vibrations += 1; return true; }; });
  await page.goto("/?demo=1&view=todos");
  await page.getByRole("button", { name: /^Toutes les tâches/ }).click();
  await page.getByRole("button", { name: "Classique" }).click();
  const rows = page.locator(".todo-list .todo-swipe");
  await expect(rows.first()).toBeVisible();
  const finger = await touch(page);
  const idOf = (row) => row.locator("article").getAttribute("data-todo-id");

  // Doigt posé au-delà du seuil : action colorée et annoncée, avec retour haptique.
  const first = rows.first(); const firstId = await idOf(first);
  let { x, y } = await center(first);
  await finger.swipe(x - 60, y, 200, { hold: true });
  await expect(first).toHaveAttribute("data-armed", "");
  await expect(first.locator(".ny-swipe-leading")).toContainText("Terminer");
  expect(await page.evaluate(() => window.__vibrations)).toBeGreaterThan(0);
  if (shots) await page.screenshot({ path: `${shots}/glisser-390-taches-terminer.png` });
  await finger.end();
  await expect(page.locator(`.todo-list article[data-todo-id="${firstId}"]:not(.completed)`)).toHaveCount(0);

  // Petit glissement lent : la ligne revient, rien ne change.
  const second = rows.first(); const secondId = await idOf(second);
  ({ x, y } = await center(second));
  await finger.swipe(x, y, -50, { steps: 10, pause: 40 });
  await expect(second).not.toHaveAttribute("data-swipe", /./);
  await expect(page.locator(`.todo-list article[data-todo-id="${secondId}"]`)).toHaveCount(1);
  await expect(page.locator(".ny-undo-toast")).toHaveCount(0);

  // Départ au bord gauche : ignoré par la ligne (geste retour d'iOS).
  ({ y } = await center(second));
  await finger.swipe(8, y, 220);
  await expect(page.locator(`.todo-list article[data-todo-id="${secondId}"]`)).toHaveCount(1);
  await expect(page.locator(".ny-undo-toast")).toHaveCount(0);

  // Glisser à gauche : la tâche sort, le toast propose Annuler, et Annuler la rend.
  ({ x, y } = await center(second));
  await finger.swipe(x + 60, y, -220, { hold: true });
  await expect(second.locator(".ny-swipe-trailing")).toContainText("Supprimer");
  if (shots) await page.screenshot({ path: `${shots}/glisser-390-taches-supprimer.png` });
  await finger.end();
  const toast = page.locator(".ny-undo-toast");
  await expect(toast).toContainText("Tâche supprimée");
  await expect(page.locator(`.todo-list article[data-todo-id="${secondId}"]`)).toHaveCount(0);
  await toast.getByRole("button", { name: "Annuler" }).click();
  await expect(page.locator(`.todo-list article[data-todo-id="${secondId}"]`)).toHaveCount(1);

  // Sans Annuler : la suppression part au bout de 5 s et tient.
  const third = page.locator(`.todo-list .todo-swipe:has(article[data-todo-id="${secondId}"])`);
  ({ x, y } = await center(third));
  await finger.swipe(x + 60, y, -240, { steps: 6 });
  await expect(toast).toBeVisible();
  await expect(toast).toHaveCount(0, { timeout: 7000 });
  await page.waitForTimeout(400);
  await expect(page.locator(`.todo-list article[data-todo-id="${secondId}"]`)).toHaveCount(0);

  // La suppression reste dans le menu de la ligne.
  await expect(page.locator(".todo-list .todo-card-delete").first()).toBeAttached();
});

test("Fils : glisser à droite épingle, à gauche règle avec Annuler ; le défilement vertical n'ouvre rien", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("noyau:demo", "1"));
  await page.goto("/?demo=1");
  await page.getByRole("button", { name: /^(Fils|Agents|Threads)( ·.*)?$/ }).first().click();
  const rows = page.locator(".ny-m-thread-swipe");
  await expect(rows.first()).toBeVisible();
  const finger = await touch(page);
  // Premier fil pas encore épinglé (la démo en épingle déjà un).
  const row = page.locator('.ny-m-thread-swipe:has(.ny-swipe-leading > span:text-is("Épingler"))').first();
  const id = await row.locator(".ny-m-thread").getAttribute("data-thread-id");
  let { x, y } = await center(row);

  await finger.swipe(x - 80, y, 220, { hold: true });
  await expect(row.locator(".ny-swipe-leading")).toContainText("Épingler");
  if (shots) await page.screenshot({ path: `${shots}/glisser-390-fils-epingler.png` });
  await finger.end();
  await expect(page.locator(".ny-undo-toast")).toContainText("Fil épinglé");
  // Le clic qui suit le geste n'ouvre pas le fil.
  await expect(page.locator(".terminal-page")).toHaveCount(0);
  const pinned = page.locator(`.ny-m-thread-swipe:has([data-thread-id="${id}"])`);
  await expect(pinned.locator(".ny-swipe-leading")).toHaveCount(1);
  await expect.poll(() => pinned.locator(".ny-swipe-leading").textContent()).toContain("Désépingler");

  // Épinglé : pas d'action Régler au glissé (demande du fondateur, elle reste dans le menu).
  await expect(pinned.locator(".ny-swipe-trailing")).toHaveCount(0);
  const loose = page.locator('.ny-m-thread-swipe:has(.ny-swipe-leading > span:text-is("Épingler")):has(.ny-swipe-trailing)').first();
  const looseId = await loose.locator(".ny-m-thread").getAttribute("data-thread-id");
  const settle = page.locator(`.ny-m-thread-swipe:has([data-thread-id="${looseId}"])`).first();
  ({ x, y } = await center(settle));
  await finger.swipe(x + 80, y, -230, { hold: true });
  await expect(settle.locator(".ny-swipe-trailing")).toContainText("Régler");
  if (shots) await page.screenshot({ path: `${shots}/glisser-390-fils-regler.png` });
  await finger.end();
  const toast = page.locator(".ny-undo-toast");
  await expect(toast).toContainText("Fil réglé");
  await toast.getByRole("button", { name: "Annuler" }).click();
  await expect(page.locator('.ny-undo-toast:has-text("Fil réglé")')).toHaveCount(0);
  await expect.poll(() => settle.locator(".ny-swipe-trailing").textContent()).toBe("Régler");

  // Un geste vertical laisse la ligne en place.
  const other = rows.nth(1);
  ({ x, y } = await center(other));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let i = 1; i <= 8; i += 1) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + i * 2, y: y - i * 12 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(other).not.toHaveAttribute("data-swiping", /.*/);
  await expect(other.locator(".ny-swipe-content")).not.toHaveAttribute("style", /translate3d\((?!0)/);
});

test("Notifications : glisser à gauche marque comme lu, puis retire une notification lue", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("noyau:demo", "1"));
  await page.goto("/?demo=1");
  await page.getByRole("button", { name: /^Notifications/ }).first().click();
  const sheet = page.locator(".nyc-panel");
  const items = sheet.locator(".nyc-swipe");
  await expect(items).toHaveCount(3);
  await expect(sheet.locator(".nyc-item-unread")).toHaveCount(2);
  const finger = await touch(page);

  const first = items.first();
  let { x, y } = await center(first);
  await finger.swipe(x + 60, y, -200, { hold: true });
  await expect(first.locator(".ny-swipe-trailing")).toContainText("Marquer comme lu");
  if (shots) await page.screenshot({ path: `${shots}/glisser-390-notifications-lu.png` });
  await finger.end();
  await expect(sheet.locator(".nyc-item-unread")).toHaveCount(1);
  await expect(items).toHaveCount(3);

  const read = items.last();
  await expect(read.locator(".ny-swipe-trailing")).toContainText("Retirer");
  ({ x, y } = await center(read));
  await finger.swipe(x + 60, y, -220);
  await expect(items).toHaveCount(2);
  await expect(sheet).toBeVisible();
});

test("souris : aucun glissement, le clic reste un clic", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "fr-FR", serviceWorkers: "block" });
  const page = await context.newPage();
  await page.addInitScript(() => localStorage.setItem("noyau:demo", "1"));
  await page.goto("/?demo=1&view=todos");
  await page.getByRole("button", { name: /^Toutes les tâches/ }).click();
  const row = page.locator(".todo-board-swipe").first();
  await expect(row).toBeVisible();
  const { x, y } = await center(row);
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x - 200, y, { steps: 10 }); await page.mouse.up();
  await expect(row).not.toHaveAttribute("data-swipe", /./);
  await expect(page.locator(".ny-undo-toast")).toHaveCount(0);
  await context.close();
});

test("Kanban : glisser une carte à gauche la supprime avec Annuler", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("noyau:demo", "1"));
  await page.goto("/?demo=1&view=todos");
  await page.getByRole("button", { name: /^Toutes les tâches/ }).click();
  const cards = page.locator(".todo-board-swipe");
  await expect(cards.first()).toBeVisible();
  const count = await cards.count();
  const finger = await touch(page);
  const { x, y } = await center(cards.first());
  await finger.swipe(x + 60, y, -220, { hold: true });
  await expect(cards.first().locator(".ny-swipe-trailing")).toContainText("Supprimer");
  if (shots) await page.screenshot({ path: `${shots}/glisser-390-kanban-supprimer.png` });
  await finger.end();
  await expect(cards).toHaveCount(count - 1);
  await page.locator(".ny-undo-toast").getByRole("button", { name: "Annuler" }).click();
  await expect(cards).toHaveCount(count);
  // Sans poignée au téléphone : une carte tenue immobile se déplace, le glissement ne la supprime plus.
  const text = await cards.first().locator(".todo-card-text").boundingBox();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: text.x + 40, y: text.y + 8 }] });
  await expect(cards.first().locator(".todo-board-card")).toHaveClass(/dragging/);
  for (let i = 1; i <= 6; i += 1) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: text.x + 40 - (200 * i) / 6, y: text.y + 8 }] });
  await expect(cards.first()).not.toHaveAttribute("data-swipe", /./);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(page.locator(".ny-undo-toast")).toHaveCount(0);
  await expect(cards).toHaveCount(count);
});

test("Courses : glisser à gauche retire un produit du panier, Rétablir le rend", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("noyau:lang", "fr"));
  await page.goto("/e2e/groceries.html?profile=personal-exclusion");
  await page.getByRole("button", { name: "Mes favoris", exact: true }).first().click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator(".gr-recipe").filter({ hasText: "Soup Arrietty" }).getByRole("button", { name: "Ajouter au panier" }).click();
  await page.getByRole("button", { name: /Mon panier/ }).click();
  const lines = page.locator(".gr-ingredient-swipe");
  await expect(lines.first()).toBeVisible();
  const count = await lines.count();
  const label = (await lines.first().locator(".gr-ingredient-main b").first().textContent()).trim();
  const finger = await touch(page);
  const { x, y } = await center(lines.first());
  await finger.swipe(x + 60, y, -220, { hold: true });
  await expect(lines.first().locator(".ny-swipe-trailing")).toContainText("Retirer du panier");
  if (shots) await page.screenshot({ path: `${shots}/glisser-390-courses-retirer.png` });
  await finger.end();
  await expect(lines).toHaveCount(count - 1);
  await page.getByRole("button", { name: `Rétablir ${label}` }).click();
  await expect(lines).toHaveCount(count);
});
