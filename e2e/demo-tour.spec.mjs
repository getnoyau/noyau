// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// Visite guidée de la démo publique (src/demo/demo-tour.js) : chaque étape éclaire son élément, la carte passe l'audit.

// Étape 4 : la salle des échanges reçoit les messages simulés (question, réponse, relecture déléguée) au fil de l'étape.
async function expectAgentsTalking(page) {
  await expect(page.locator(".amap-room")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".amap-exchange").filter({ hasText: "pagination est en ligne" })).toHaveCount(1, { timeout: 8_000 });
  await expect(page.locator(".amap-exchange").filter({ hasText: "Je te délègue la relecture" })).toHaveCount(1, { timeout: 8_000 });
}

// Étape 5 : le service en panne est centré, en erreur, puis repasse au vert une fois réparé par l'agent.
async function expectServiceRepaired(page) {
  const node = page.locator(".amap-node.selected");
  await expect(node).toHaveClass(/\berr\b/, { timeout: 15_000 });
  await expect(node).toHaveClass(/\bok\b/, { timeout: 9_000 });
}
for (const [label, viewport] of [["bureau", { width: 1280, height: 800 }], ["téléphone", { width: 390, height: 844 }]]) {
  for (const theme of ["noyau", "light"]) {
    test(`visite guidée, ${label}, thème ${theme}`, async ({ page }) => {
      test.setTimeout(180_000);
      const errors = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      await page.setViewportSize(viewport);
      await page.goto(`/?demo=1&tour=1${theme === "light" ? "&theme=light" : ""}`);
      const card = page.locator(".demo-tour");
      await card.waitFor({ timeout: 60_000 });
      for (let step = 1; step <= 7; step += 1) {
        await expect(card.locator("header span")).toHaveText(`${step} sur 7`);
        if (step === 4) await expectAgentsTalking(page);
        else if (step === 5) await expectServiceRepaired(page);
        else if (step < 7) await expect(page.locator(".demo-tour-spot")).toHaveCount(1, { timeout: 8_000 });
        await page.waitForTimeout(400);
        expect(await auditUi(page, { scope: ".demo-tour" }), `étape ${step}`).toEqual([]);
        if (step < 7) await card.locator(".next").click();
      }
      await card.locator(".x").click();
      await expect(card).toHaveCount(0);
      await expect(page.locator(".demo-tour-spot")).toHaveCount(0);
      expect(errors).toEqual([]);
    });
  }
}

test.describe("en anglais", () => {
  test.use({ locale: "en-US" });
  test("visite guidée EN, téléphone : texte sans QR code, rien ne déborde", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/?demo=1&tour=1");
    const card = page.locator(".demo-tour");
    await card.waitFor({ timeout: 60_000 });
    await expect(card.locator("h2")).toHaveText("All your AI engines in one cockpit");
    expect(await auditUi(page, { scope: ".demo-tour" })).toEqual([]);
    await card.locator(".next").click();
    await card.locator(".next").click();
    // Données de la démo en anglais aussi : l'élément éclairé est le texte EN.
    await expect(page.locator(".demo-tour-spot")).toContainText("Claude quota reached", { timeout: 8_000 });
    await card.locator(".next").click();
    await expect(page.locator(".amap-exchange").filter({ hasText: "Is the pagination docs page live?" })).toHaveCount(1, { timeout: 15_000 });
    await card.locator(".next").click();
    await expect(card.locator("h2")).toHaveText("Your whole machine on one map");
    await expect(page.locator(".amap-node.selected.err")).toBeVisible({ timeout: 15_000 });
    expect(await auditUi(page, { scope: ".demo-tour" })).toEqual([]);
    for (let step = 5; step < 7; step += 1) await card.locator(".next").click();
    await expect(card.locator("p")).toContainText("You're already there");
    expect(await auditUi(page, { scope: ".demo-tour" })).toEqual([]);
  });
});

// La bannière n'existe que dans la démo statique (VITE_NOYAU_DEMO=1) : DEMO_URL=http://127.0.0.1:<port> d'un vite lancé ainsi.
test("la bannière de la démo lance la visite", async ({ page }) => {
  test.skip(!process.env.DEMO_URL, "DEMO_URL absent : pas de démo statique à tester");
  test.setTimeout(120_000);
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await page.goto(`${process.env.DEMO_URL}/`);
    const banner = page.locator(".demo-banner");
    await banner.waitFor({ timeout: 60_000 });
    expect(await auditUi(page, { scope: ".demo-banner" })).toEqual([]);
    await banner.locator("button.tour").click();
    await expect(page.locator(".demo-tour header span")).toHaveText("1 sur 7");
    await expect(banner).toBeHidden();
  }
});

// Mouvement réduit : la carte vivante garde les messages mais sans paquets animés ni barre de progression qui défile.
test.describe("mouvement réduit", () => {
  test.use({ reducedMotion: "reduce" });
  test("visite guidée sans animation de la carte", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?demo=1&tour=1");
    const card = page.locator(".demo-tour");
    await card.waitFor({ timeout: 60_000 });
    await card.locator(".next").click();
    await card.locator(".next").click();
    await expect(card.locator("header span")).toHaveText("3 sur 7");
    await expect(page.locator(".amap-room-links .amap-packet").first()).toBeAttached({ timeout: 10_000 });
    for (const packet of await page.locator(".amap-room-links .amap-packet").all()) await expect(packet).toBeHidden();
    expect(await page.locator(".amap-room-links line.live").evaluateAll((lines) => lines.map((line) => getComputedStyle(line).animationName))).not.toContain("amap-flow");
    expect(await card.locator(".bar i").evaluate((bar) => getComputedStyle(bar).animationName)).toBe("none");
  });
});
