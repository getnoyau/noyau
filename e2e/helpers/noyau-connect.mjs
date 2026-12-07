// SPDX-License-Identifier: AGPL-3.0-only
import { expect } from "@playwright/test";
import { auditUi } from "../ui-audit.mjs";
import { waitForAnimations, waitForStableBox } from "./settle.mjs";
import { seedDemo } from "./storage.mjs";

// Observe delayed save notifications after the action.
const SAVE_TOAST_OBSERVATION_MS = 3000;

// Noyau Connect has its own page: state and one main action on top, details folded; Remote access leads with it.
// NC_SHOTS=<folder> keeps the screenshots.
export const shots = process.env.NC_SHOTS;
export const THEMES = ["noyau", "light"];
export const prepare = (page, theme) => seedDemo(page, { theme, tourSeen: true, local: { "noyau:guide": JSON.stringify({ tourDone: true, tourSeen: true }) } });

export async function expectConnectPage(page, scope, touchMin) {
  const panel = page.locator(`${scope} #noyau-home`);
  await expect(panel).toBeVisible({ timeout: 30_000 });
  // Pill, promise and the single main action, all visible without scrolling.
  await expect(panel.getByRole("status")).toHaveText("Pas encore activé");
  await expect(panel.getByRole("status")).toBeInViewport({ ratio: 1 });
  await expect(panel.getByRole("heading", { name: "Tes agents joignables partout" })).toBeInViewport({ ratio: 1 });
  const main = panel.getByRole("button", { name: "Appairer avec le code" });
  await expect(main).toBeInViewport({ ratio: 1 });
  await expect(panel.locator(".xp-primary")).toHaveCount(1);
  await expect(panel.locator(".nh-sub")).toHaveText("Sans VPN ni ouverture de port. 14 jours gratuits, puis 7,50 €/mois.");
  // The pill is the only place that names the state.
  await expect(panel.getByText("Pas encore activé")).toHaveCount(1);
  await expect(page.locator(`${scope} .nh-details`)).not.toHaveAttribute("open", "");
  await expect(page.locator(`${scope} .nh-details-chevron path`)).toHaveAttribute("d", "m6 9 6 6 6-6");
  await page.mouse.move(0, 0);
  expect(await auditUi(page, { scope, touchMin })).toEqual([]);
}

export async function expectAdvancedFolded(page, scope, touchMin) {
  const card = page.locator(`${scope} [data-testid="nh-card"]`);
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card).toContainText("Recommandé");
  // The state pill shares the title line (wide) or sits under it, left-aligned (phone): never alone on the right.
  const pill = card.locator(".nh-pill");
  await expect(pill).toBeVisible();
  // Under load the card is measured mid-transition: wait until the layout settles.
  await waitForAnimations(page);
  await waitForStableBox(pill);
  const [head, box, cardBox] = [await card.locator(".nh-card-head").boundingBox(), await pill.boundingBox(), await card.boundingBox()];
  const sameLine = Math.abs((box.y + box.height / 2) - (head.y + head.height / 2)) < 4;
  expect(sameLine || (box.y >= head.y + head.height - 1 && Math.abs(box.x - head.x) < 2)).toBe(true);
  expect(box.x + box.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
  await expect(page.locator(`${scope} .nyadm-advanced-chevron path`)).toHaveAttribute("d", "m6 9 6 6 6-6");
  const advanced = page.locator(`${scope} [data-testid="xp-advanced"]`);
  await expect(advanced).not.toHaveAttribute("open", "");
  // Noyau Connect first, the other methods after it and folded.
  expect(await card.evaluate((node, other) => Boolean(node.compareDocumentPosition(document.querySelector(other)) & Node.DOCUMENT_POSITION_FOLLOWING), `${scope} [data-testid="xp-advanced"]`)).toBe(true);
  await expect(advanced.locator(".xp-card").first()).toBeHidden();
  await page.mouse.move(0, 0);
  expect(await auditUi(page, { scope, touchMin })).toEqual([]);
  await advanced.getByText("Autres méthodes (avancé)").click();
  await expect(advanced.getByRole("radio", { name: /Réseau local uniquement/ })).toBeVisible({ timeout: 30_000 });
  await advanced.getByText("Autres méthodes (avancé)").click();
  await expect(advanced.locator(".xp-card").first()).toBeHidden();
  return card;
}


// Records any « Enregistré » toast shown from now on; call before opening the page.
export async function watchSavedToast(page) {
  await page.evaluate(() => {
    window.__savedToast = 0;
    // The activity ping goes out at most every 30 s: jump ahead so the next click sends it, as after a pause.
    const now = Date.now; Date.now = () => now() + 31_000;
    new MutationObserver(() => { if (document.querySelector(".ny-settings-saved.shown")) window.__savedToast += 1; }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["class"], childList: true });
  });
  return async () => {
    await page.waitForTimeout(SAVE_TOAST_OBSERVATION_MS);
    return page.evaluate(() => window.__savedToast);
  };
}
