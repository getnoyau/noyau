// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";

const UNCONFIRMED = "Le dernier envoi n'a pas été pris en compte par l'agent : le texte est resté dans sa saisie.";
test.beforeEach(async ({ page }) => {
  await seedStorage(page);
  await page.clock.install();
});
const open = async (page, query = "") => { await page.goto(`/e2e/unstick-bar.html${query}`); await page.waitForFunction(() => typeof window.block === "function"); };
const advance = async (page, ms) => { for (let left = ms; left > 0; left -= 1000) await page.clock.runFor(Math.min(1000, left)); };

test("stuck message, automatic resume succeeded: discreet trace, no banner or button", async ({ page }) => {
  await open(page);
  await page.evaluate(() => { window.useAuto("enter-ok"); window.block(); });
  await advance(page, 5000);
  expect(await page.evaluate(() => window.autos)).toEqual(["corrige le bouton"]);
  await expect(page.locator(".agent-chat-unstick-trace")).toHaveText("Entrée renvoyée automatiquement à l'agent.");
  await advance(page, 15_000);
  expect(await page.evaluate(() => window.everShown)).toBe(false);
  expect(await page.evaluate(() => window.autos.length)).toBe(1);
  await expect(page.locator(".agent-chat-unstick-trace")).toHaveCount(0);
});

test("automatic resume without effect: banner with manual button, a single auto resume", async ({ page }) => {
  await open(page);
  await page.evaluate(() => { window.useAuto("enter"); window.block(); });
  await advance(page, 5000);
  await expect(page.locator(".agent-chat-unstick")).toHaveCount(0);
  await advance(page, 12_000);
  await expect(page.getByText(/Message pas encore reçu par l'agent depuis \d+ s\. La reprise automatique n'a pas suffi\./)).toBeVisible();
  expect(await page.evaluate(() => window.autos.length)).toBe(1);
  await page.getByRole("button", { name: "Débloquer" }).click();
  expect(await page.evaluate(() => window.unstuck)).toEqual(["corrige le bouton"]);
  await expect(page.getByRole("button", { name: "Entrée renvoyée…" })).toBeDisabled();
  await advance(page, 30_000);
  expect(await page.evaluate(() => window.autos.length)).toBe(1);
  await page.evaluate(() => window.clearPending());
  await expect(page.locator(".agent-chat-unstick")).toHaveCount(0);
});

test("brief false positive: message seen right away, or agent resuming work, never a banner", async ({ page }) => {
  await open(page);
  await page.evaluate(() => { window.useAuto("enter"); window.block({ ageMs: 0, checks: 0 }); });
  await advance(page, 2500);
  await page.evaluate(() => window.clearPending());
  await advance(page, 3000);
  // Old behavior: banner from 8 s of age, then it disappears at the next poll (flicker).
  await page.evaluate(() => window.block({ ageMs: 9000, checks: 1 }));
  for (let flap = 0; flap < 4; flap += 1) {
    await advance(page, 2000);
    await page.evaluate((on) => window.setWorking(on), flap % 2 === 0);
  }
  await page.evaluate(() => window.setWorking(true));
  await advance(page, 20_000);
  expect(await page.evaluate(() => window.everShown)).toBe(false);
  expect(await page.evaluate(() => window.autos)).toEqual([]);
});

test("no auto resume possible, and on unsubmitted input reported by the server: banner", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.makeOld());
  await advance(page, 7000);
  const button = page.getByRole("button", { name: "Débloquer" });
  await expect(button).toBeVisible();
  await page.evaluate(() => window.setWorking(true));
  await advance(page, 4000);
  await expect(button).toHaveCount(0);
  await page.evaluate(() => window.clearPending());
  await page.evaluate(() => { window.makeOld(); window.dispatchEvent(new CustomEvent("noyau:submit-unconfirmed", { detail: { sessionId: "noyau-1", text: "corrige le bouton" } })); });
  await advance(page, 2000);
  await expect(page.getByText(UNCONFIRMED)).toBeVisible();
});

test("unsubmitted input reported the instant the previous message clears: the banner still says so", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.block({ ageMs: 0, checks: 0 }));
  await advance(page, 1000);
  await page.evaluate(() => {
    window.onCleared = () => {
      window.onCleared = null;
      window.makeOld();
      window.dispatchEvent(new CustomEvent("noyau:submit-unconfirmed", { detail: { sessionId: "noyau-1", text: "corrige le bouton" } }));
    };
    window.clearPending();
  });
  await page.waitForFunction(() => window.onCleared === null);
  await advance(page, 4000);
  await expect(page.getByText(UNCONFIRMED)).toBeVisible();
});

for (const theme of ["noyau", "light"]) for (const [device, viewport] of [["bureau", { width: 1280, height: 800 }], ["telephone", { width: 390, height: 844 }]]) {
  test(`banner and trace ergonomics (${device}, ${theme})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await open(page, `?theme=${theme}`);
    await page.evaluate(() => { window.useAuto("enter"); window.block(); });
    await advance(page, 5000);
    await expect(page.locator(".agent-chat-unstick-trace")).toBeVisible();
    expect(await auditUi(page, { scope: ".agent-chat-unstick-trace" })).toEqual([]);
    await advance(page, 12_000);
    await expect(page.locator(".agent-chat-unstick")).toBeVisible();
    expect(await auditUi(page, { scope: ".agent-chat-unstick" })).toEqual([]);
  });
}
