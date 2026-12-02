// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";

// Téléphone : composeur sur une ligne au repos, barre d'outils complète au focus ou avec un brouillon ; en-tête du fil sur sa hauteur.
test.use({ serviceWorkers: "block", locale: "fr-FR", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:lang", "fr"); });
  await page.goto("/?demo=1&session=demo-atlas-checkout");
  await expect(page.locator(".agent-chat-compose")).toBeVisible();
});

test("composeur compact au repos, complet au toucher", async ({ page }) => {
  const form = page.locator(".agent-chat-compose");
  const field = form.locator("textarea");
  await expect(form).toHaveClass(/\bidle\b/);
  expect((await form.boundingBox()).height).toBeLessThan(64);
  await expect(form.getByRole("button", { name: "Plus d’outils" })).toBeVisible();
  await expect(form.getByRole("button", { name: "Dicter un message" })).toBeVisible();
  await expect(form.getByRole("button", { name: "Envoyer" })).toBeVisible();
  await expect(form.locator(".agent-chat-attach")).toBeHidden();

  await field.tap();
  await expect(form).not.toHaveClass(/\bidle\b/);
  await expect(form.locator(".agent-chat-attach")).toBeVisible();
  expect((await form.boundingBox()).height).toBeGreaterThan(80);

  // Un brouillon garde la barre ouverte même sans focus.
  await field.fill("Pense au mode sombre");
  await page.locator(".agent-chat-feed").tap({ position: { x: 20, y: 20 } });
  await page.waitForTimeout(400);
  await expect(form).not.toHaveClass(/\bidle\b/);

  await field.fill("");
  await page.locator(".agent-chat-feed").tap({ position: { x: 20, y: 20 } });
  await expect(form).toHaveClass(/\bidle\b/);
});

test("les outils s'ouvrent depuis le composeur replié", async ({ page }) => {
  const form = page.locator(".agent-chat-compose");
  await expect(form).toHaveClass(/\bidle\b/);
  await form.getByRole("button", { name: "Plus d’outils" }).tap();
  await expect(page.getByRole("dialog", { name: "Outils du message" })).toBeVisible();
  await expect(form).not.toHaveClass(/\bidle\b/);
});

test("le nom du fil tient dans l'en-tête malgré la puce PR", async ({ page }) => {
  const geom = await page.evaluate(() => {
    const box = (s) => document.querySelector(s)?.getBoundingClientRect();
    return { bar: box(".terminal-toolbar"), name: box(".terminal-identity strong"), sub: box(".terminal-identity small") };
  });
  expect(geom.name.top).toBeGreaterThanOrEqual(geom.bar.top);
  expect(geom.sub.bottom).toBeLessThanOrEqual(geom.bar.bottom);
  expect(geom.sub.height).toBeLessThan(24);
});

test.describe("anglais", () => {
  test.use({ locale: "en-US" });
  test("pas de français dans les libellés d'interface", async ({ page }) => {
    await page.addInitScript(() => { localStorage.setItem("noyau:lang", "en"); });
    await page.goto("/?demo=1&view=projects");
    await expect(page.getByText(/\b0 modules\b/).first()).toBeVisible();
    await page.goto("/?demo=1");
    await expect(page.locator(".content")).toBeVisible();
    await page.waitForTimeout(800);
    const leaks = await page.evaluate(() => [...document.querySelectorAll("[title],[aria-label]")]
      .map((el) => `${el.getAttribute("title") || ""} ${el.getAttribute("aria-label") || ""}`)
      .filter((text) => /\bdans \d|\d j \d|\bFermer\b|Ventilo|Coque|Dicter|Description :/.test(text)));
    expect(leaks).toEqual([]);
  });
});
