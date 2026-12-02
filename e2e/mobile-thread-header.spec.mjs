// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

// Fil sur téléphone : la ligne d'outils tient à 375 px, Envoyer n'est jamais recouvert, changement d'agent et Fichiers en haut.
test.use({ serviceWorkers: "block", locale: "fr-FR", viewport: { width: 375, height: 760 }, hasTouch: true, isMobile: true });

const shots = process.env.MOBILE_CAPTURE;

test("fil téléphone : zone de saisie sans débordement, actions rapides en haut", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("noyau:demo", "1"));
  await page.goto("/?demo=1&session=demo-atlas-checkout");
  const actions = page.locator(".terminal-page .agent-chat-actions");
  await expect(actions).toBeVisible();
  const send = actions.locator(".agent-chat-send");
  const fits = async () => {
    const box = await actions.boundingBox();
    const sendBox = await send.boundingBox();
    expect(await actions.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(sendBox.x + sendBox.width).toBeLessThanOrEqual(box.x + box.width + 1);
    expect(sendBox.x + sendBox.width).toBeLessThanOrEqual(375);
    // Aucun autre bouton ne passe sous Envoyer.
    const overlaps = await actions.evaluate((el) => {
      const s = el.querySelector(".agent-chat-send").getBoundingClientRect();
      return [...el.querySelectorAll("button, label")].filter((b) => b.offsetParent && !b.classList.contains("agent-chat-send")).filter((b) => { const r = b.getBoundingClientRect(); return r.right > s.left + 1 && r.left < s.right - 1 && r.bottom > s.top + 1 && r.top < s.bottom - 1; }).length;
    });
    expect(overlaps).toBe(0);
    for (const item of await actions.locator("button:visible, label:visible").all()) {
      const b = await item.boundingBox();
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(375);
    }
  };
  // Au repos le composeur tient sur une ligne : la rangée d'actions se fond dans le formulaire.
  const form = page.locator(".terminal-page .agent-chat-compose");
  await expect(form).toHaveClass(/\bidle\b/);
  const formBox = await form.boundingBox(); const restSend = await send.boundingBox();
  expect(restSend.x + restSend.width).toBeLessThanOrEqual(Math.min(375, formBox.x + formBox.width) + 1);
  if (shots) await page.screenshot({ path: `${shots}/fil-375-repos.png` });
  await page.getByRole("textbox", { name: "Message à l’agent" }).tap();
  await expect(form).not.toHaveClass(/\bidle\b/);
  await fits();
  await page.getByRole("textbox", { name: "Message à l’agent" }).fill("Un message un peu long pour vérifier que la barre tient encore quand on écrit dedans.");
  await fits();
  await page.getByRole("button", { name: "Plus d’outils" }).click();
  await expect(page.locator(".agent-chat-tools-panel.open").getByRole("button", { name: "Plan d'abord" })).toBeVisible();
  const sheet = page.locator(".agent-chat-tools-panel.open");
  await page.waitForTimeout(400);
  if (shots) await page.screenshot({ path: `${shots}/fil-375-outils.png` });
  const sb = await sheet.boundingBox();
  expect(sb.y + sb.height).toBeLessThanOrEqual(761);
  expect(sb.width).toBeGreaterThanOrEqual(370);
  await sheet.getByRole("button", { name: "Plan d'abord" }).click();
  await expect(sheet).toHaveCount(0);
  await page.getByRole("button", { name: "Plus d’outils" }).click();
  await expect(page.locator(".agent-chat-tools-panel.open").getByRole("button", { name: "Plan d'abord" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Fermer les outils" }).click({ position: { x: 20, y: 20 } });
  await expect(page.locator(".agent-chat-tools-panel.open")).toHaveCount(0);

  await expect(page.locator(".terminal-page").getByRole("button", { name: "Fichiers du projet", exact: true })).toBeVisible();
  const switcher = page.locator(".terminal-page .terminal-agent-switcher");
  if (await switcher.count()) {
    await expect(switcher).toBeVisible();
    const other = switcher.locator("button:not([aria-current])").first();
    const name = (await other.innerText()).trim();
    await other.click();
    await expect(page.locator(".terminal-identity strong")).toContainText(name);
  }
  await page.getByRole("button", { name: "Changer d’agent" }).click();
  await expect(page.locator(".ny-m-search input")).toBeFocused();
  if (shots) await page.screenshot({ path: `${shots}/fil-375-recherche-agent.png` });
  // « Annuler » ramène à la conversation ouverte.
  await page.locator(".ny-m-search-cancel").click();
  await expect(page.locator(".ny-m-threads")).toHaveCount(0);
  await expect(page.locator(".terminal-page .agent-chat-actions")).toBeVisible();
  await page.locator(".terminal-page").getByRole("button", { name: "Fichiers du projet", exact: true }).click();
  await expect(page.locator(".agent-project-files-modal")).toBeVisible();

  // Recherche dans la conversation : « Annuler » visible au doigt et referme la barre.
  await page.keyboard.press("Escape");
  await page.goto("/?demo=1&session=demo-atlas-checkout");
  await page.getByRole("button", { name: "Rechercher dans la conversation" }).first().click();
  await page.locator(".thread-find input").fill("le");
  const cancel = page.locator(".thread-find").getByRole("button", { name: "Fermer la recherche" });
  await expect(cancel).toContainText("Annuler");
  expect((await cancel.boundingBox()).height).toBeGreaterThanOrEqual(36);
  await cancel.click();
  await expect(page.locator(".thread-find")).toHaveCount(0);

  // Vue terminal : un bouton en haut ramène à la conversation sans passer par « … ».
  await page.getByRole("button", { name: "Actions du fil" }).click();
  await page.getByRole("dialog", { name: "Actions du fil" }).getByRole("button", { name: "Afficher le terminal" }).click();
  await expect(page.locator(".terminal-page.conversation-mode")).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Actions du fil" })).toHaveCount(0);
  await page.getByRole("button", { name: "Revenir à la conversation" }).click({ timeout: 15_000 });
  await expect(page.locator(".terminal-page.conversation-mode")).toBeVisible();
});
