// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// Thread on phone: the tool row fits at 375 px, Envoyer is never covered, agent switch and Fichiers at the top.
test.use({ serviceWorkers: "block", locale: "fr-FR", viewport: { width: 375, height: 760 }, hasTouch: true, isMobile: true });

const shots = process.env.MOBILE_CAPTURE;

test("phone thread: input area without overflow, quick actions at the top", async ({ page }) => {
  await seedStorage(page, { lang: null, demo: true });
  await page.goto("/?demo=1&session=demo-atlas-checkout");
  const actions = page.locator(".terminal-page .agent-chat-actions");
  await expect(actions).toBeVisible();
  // While the agent works and the field is empty, a round Stop takes Send's place.
  const send = actions.locator(":is(.agent-chat-send, .agent-chat-stop-round):visible").first();
  const fits = async () => {
    const box = await actions.boundingBox();
    const sendBox = await send.boundingBox();
    expect(await actions.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(sendBox.x + sendBox.width).toBeLessThanOrEqual(box.x + box.width + 1);
    expect(sendBox.x + sendBox.width).toBeLessThanOrEqual(375);
    // No other button goes under Envoyer.
    const overlaps = await actions.evaluate((el) => {
      const end = [...el.querySelectorAll(".agent-chat-send, .agent-chat-stop-round")].find((b) => b.offsetParent);
      const s = end.getBoundingClientRect();
      return [...el.querySelectorAll("button, label")].filter((b) => b.offsetParent && b !== end).filter((b) => { const r = b.getBoundingClientRect(); return r.right > s.left + 1 && r.left < s.right - 1 && r.bottom > s.top + 1 && r.top < s.bottom - 1; }).length;
    });
    expect(overlaps).toBe(0);
    for (const item of await actions.locator("button:visible, label:visible").all()) {
      const b = await item.boundingBox();
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(375);
    }
  };
  // At rest the composer fits on one line: the action row blends into the form.
  const form = page.locator(".terminal-page .agent-chat-compose");
  await expect(form).toHaveClass(/\bidle\b/);
  const formBox = await form.boundingBox(); const restSend = await send.boundingBox();
  expect(restSend.x + restSend.width).toBeLessThanOrEqual(Math.min(375, formBox.x + formBox.width) + 1);
  if (shots) await page.screenshot({ path: shotPath(`fil-375-repos.png`, shots) });
  await page.getByRole("textbox", { name: "Message à l’agent" }).tap();
  await expect(form).not.toHaveClass(/\bidle\b/);
  await fits();
  await page.getByRole("textbox", { name: "Message à l’agent" }).fill("Un message un peu long pour vérifier que la barre tient encore quand on écrit dedans.");
  await fits();
  await page.getByRole("button", { name: "Plus d’outils" }).click();
  await expect(page.locator(".agent-chat-tools-panel.open").getByRole("button", { name: "Plan d'abord" })).toBeVisible();
  const sheet = page.locator(".agent-chat-tools-panel.open");
  await waitForAnimations(page);
  if (shots) await page.screenshot({ path: shotPath(`fil-375-outils.png`, shots) });
  const sb = await sheet.boundingBox();
  expect(sb.y + sb.height).toBeLessThanOrEqual(761);
  expect(sb.width).toBeGreaterThanOrEqual(370);
  await sheet.getByRole("button", { name: "Plan d'abord" }).click();
  await expect(sheet).toHaveCount(0);
  await page.getByRole("button", { name: "Plus d’outils" }).click();
  await expect(page.locator(".agent-chat-tools-panel.open").getByRole("button", { name: "Plan d'abord" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Fermer les outils" }).click({ position: { x: 20, y: 20 } });
  await expect(page.locator(".agent-chat-tools-panel.open")).toHaveCount(0);

  // Phone header keeps back, terminal and "•••"; files and agent switch are tiles of the sheet.
  await page.getByRole("button", { name: "Actions du fil" }).click();
  await expect(page.getByRole("dialog", { name: "Actions du fil" }).getByRole("button", { name: "Fichiers du projet", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  const switcher = page.locator(".terminal-page .terminal-agent-switcher");
  if (await switcher.count()) {
    await expect(switcher).toBeVisible();
    const other = switcher.locator("button:not([aria-current])").first();
    const name = (await other.locator(".agent-chip-name").innerText()).trim();
    await other.click();
    await expect(page.locator(".terminal-identity strong")).toContainText(name);
  }
  await page.getByRole("button", { name: "Actions du fil" }).click();
  await page.getByRole("dialog", { name: "Actions du fil" }).getByRole("button", { name: "Changer d’agent" }).click();
  await expect(page.locator(".ny-m-search input")).toBeFocused();
  if (shots) await page.screenshot({ path: shotPath(`fil-375-recherche-agent.png`, shots) });
  // « Annuler » returns to the open conversation.
  await page.locator(".ny-m-search-cancel").click();
  await expect(page.locator(".ny-m-threads")).toHaveCount(0);
  await expect(page.locator(".terminal-page .agent-chat-actions")).toBeVisible();
  await page.getByRole("button", { name: "Actions du fil" }).click();
  await page.getByRole("dialog", { name: "Actions du fil" }).getByRole("button", { name: "Fichiers du projet", exact: true }).click();
  await expect(page.locator(".agent-project-files-modal")).toBeVisible();

  // Search in the conversation: « Annuler » is touchable and closes the bar.
  await page.keyboard.press("Escape");
  await page.goto("/?demo=1&session=demo-atlas-checkout");
  await page.getByRole("button", { name: "Rechercher dans la conversation" }).first().click();
  await page.locator(".thread-find input").fill("le");
  const cancel = page.locator(".thread-find").getByRole("button", { name: "Fermer la recherche" });
  await expect(cancel).toContainText("Annuler");
  expect((await cancel.boundingBox()).height).toBeGreaterThanOrEqual(36);
  await cancel.click();
  await expect(page.locator(".thread-find")).toHaveCount(0);

  // Terminal view: a button at the top returns to the conversation without going through « … ».
  await page.getByRole("button", { name: "Actions du fil" }).click();
  await page.getByRole("dialog", { name: "Actions du fil" }).getByRole("button", { name: "Afficher le terminal" }).click();
  await expect(page.locator(".terminal-page.conversation-mode")).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Actions du fil" })).toHaveCount(0);
  await page.getByRole("button", { name: "Revenir à la conversation" }).click({ timeout: 15_000 });
  await expect(page.locator(".terminal-page.conversation-mode")).toBeVisible();
});
