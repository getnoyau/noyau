// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Notched iPhone: no full-screen window may place a button under the time and battery.
test.use({ serviceWorkers: "block", locale: "fr-FR", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const SAFE = 47;
const shots = process.env.MOBILE_CAPTURE;

async function noButtonUnderStatusBar(page, name) {
  await waitForAnimations(page);
  if (shots) await page.screenshot({ path: shotPath(`safe-top-${name}.png`, shots) });
  const offenders = await page.evaluate((safe) => [...document.querySelectorAll("button, a, input, [role=tab]")]
    .filter((el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && r.bottom > 0 && r.top < safe - 1 && el.contains(document.elementFromPoint(Math.min(r.left + r.width / 2, innerWidth - 1), Math.max(0, r.top + Math.min(r.height / 2, safe - 1 - r.top)))); })
    .map((el) => el.getAttribute("aria-label") || el.textContent.trim().slice(0, 30) || el.className), SAFE);
  expect(offenders, name).toEqual([]);
}

test("full-screen windows below the iPhone status bar", async ({ page }) => {
  test.setTimeout(90_000); // about ten pages opened in a row
  await page.addInitScript((safe) => {
    localStorage.setItem("noyau:demo", "1");
    document.addEventListener("DOMContentLoaded", () => { const s = document.createElement("style"); s.textContent = `html{--safe-top-fallback:${safe}px !important}`; document.head.append(s); });
  }, SAFE);
  await page.goto("/?demo=1");
  await expect(page.locator(".workspace-dock")).toBeVisible();

  await page.getByRole("button", { name: "Voir les stats détaillées" }).first().click();
  await expect(page.locator(".quota-stats-modal")).toBeVisible();
  await noButtonUnderStatusBar(page, "quotas");
  await page.keyboard.press("Escape");
  await expect(page.locator(".quota-stats-modal")).toHaveCount(0);

  const usage = page.getByRole("button", { name: "Usage et coûts" }).first();
  if (await usage.count()) {
    await usage.click();
    await expect(page.locator(".usage-modal")).toBeVisible();
    await noButtonUnderStatusBar(page, "usage");
    await page.keyboard.press("Escape");
  }

  await page.goto("/?demo=1&session=demo-atlas-checkout");
  await expect(page.locator(".terminal-page .agent-chat-actions")).toBeVisible();
  // On phone the project files live in the "•••" sheet.
  await page.getByRole("button", { name: "Actions du fil" }).click();
  await page.locator(".ny-tmenu").getByRole("button", { name: "Fichiers du projet", exact: true }).click();
  await expect(page.locator(".agent-project-files-modal")).toBeVisible();
  await waitForAnimations(page);
  // Full screen on phone: no empty band on the right, no space above.
  expect(await page.locator(".agent-project-files-modal").boundingBox()).toMatchObject({ x: 0, y: 0, width: 390, height: 844 });
  await noButtonUnderStatusBar(page, "fichiers");

  // Pages without a top bar: Notes, Partages, Carte, Réglages.
  for (const view of ["notes", "shared", "map", "settings"]) {
    await page.goto(`/?demo=1&view=${view}`);
    await expect(page.locator(".workspace-dock")).toBeVisible();
    await waitForAnimations(page);
    await noButtonUnderStatusBar(page, view);
  }
  const empty = page.locator(".nyn-empty");
  await page.goto("/?demo=1&view=notes");
  await page.locator(".nyn-search input").fill("zzzzqq");
  await expect(empty).toBeVisible();
  const box = await empty.boundingBox();
  expect(box.y + box.height).toBeLessThan(844 / 2);
});
