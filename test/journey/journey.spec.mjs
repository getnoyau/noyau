// SPDX-License-Identifier: AGPL-3.0-only
// A new user's whole path on a freshly installed machine: first account, getting-started guide, Claude Code installed
// and connected from the browser, first agent, search, settings, phone layout, sign out and back in.
import { test, expect } from "@playwright/test";
import path from "node:path";

const OUT = process.env.JOURNEY_OUT || ".data/journey";
const CODE = process.env.JOURNEY_SETUP_CODE || "";
const PASSWORD = "journey-alice-1";
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`) });

test.describe.configure({ mode: "serial" });
let page;
test.beforeAll(async ({ browser }) => { page = await (await browser.newContext({ baseURL: process.env.JOURNEY_URL, ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 }, locale: "fr-FR" })).newPage(); });

test("first account from the installer link", async () => {
  test.skip(!CODE, "account already created");
  await page.goto(`/#setup-code=${CODE}`);
  await expect(page.locator("#setup-code")).toHaveValue(CODE);
  await shot(page, "01-first-run");
  await page.locator("#setup-name").fill("Alice");
  await page.locator("#setup-password").fill(PASSWORD);
  await page.locator("#setup-confirm").fill(PASSWORD);
  await page.getByRole("button", { name: "Créer le compte et entrer" }).click();
  await expect(page.locator(".main-nav, .mobile-nav, nav").first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await shot(page, "02-after-account");
});

async function signIn(page) {
  await page.goto("/");
  const identifier = page.locator("#login-identifier");
  await identifier.waitFor({ timeout: 15_000 });
  await shot(page, "07-sign-in");
  await identifier.fill("alice");
  await page.locator("#login-password").fill(PASSWORD);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.locator("#login-identifier")).toHaveCount(0, { timeout: 20_000 });
  await page.waitForTimeout(1000);
}

test("getting started: install Claude Code from the browser and open its sign-in", async () => {
  if (!CODE) await signIn(page);
  await page.goto("/?view=setup");
  await page.waitForTimeout(1500);
  await shot(page, "03-guide");
  for (let step = 0; step < 6 && !(await page.locator('.setup-engine[data-engine="claude"]').isVisible().catch(() => false)); step++) {
    const next = page.getByRole("button", { name: /^(Commencer|Continuer|Suivant)$/ }).first();
    if (!(await next.isVisible().catch(() => false))) break;
    await next.click();
    await page.waitForTimeout(1200);
    await shot(page, `03-guide-${step + 1}`);
  }
  const claude = page.locator('.setup-engine[data-engine="claude"]');
  await expect(claude).toBeVisible();
  await shot(page, "04-engines");
  const install = claude.getByRole("button", { name: /Installer Claude/ });
  if (await install.isVisible().catch(() => false)) {
    await install.click();
    await expect(claude).toContainText("Installé", { timeout: 240_000 });
  }
  await shot(page, "05-claude-installed");
  const link0 = claude.getByRole("link", { name: "Ouvrir la page de connexion" });
  if (!(await link0.isVisible().catch(() => false))) await claude.getByRole("button", { name: "Se connecter" }).first().click();
  const link = claude.getByRole("link", { name: "Ouvrir la page de connexion" });
  await expect(link).toBeVisible({ timeout: 60_000 });
  const href = await link.getAttribute("href");
  console.log("Claude sign-in link host:", new URL(href).host);
  expect(new URL(href).host).toMatch(/claude\.(ai|com)|anthropic\.com/);
  await expect(claude.getByLabel("Code de connexion")).toBeVisible();
  await shot(page, "06-claude-sign-in");
});

test("launch step, first project and agent, search, settings", async () => {
  const claude = page.locator('.setup-engine[data-engine="claude"]');
  const cancel = claude.getByRole("button", { name: "Annuler" });
  if (await cancel.isVisible().catch(() => false)) await cancel.click();
  await page.getByRole("button", { name: /^(Continuer|Plus tard|Suivant)$/ }).last().click();
  await page.waitForTimeout(1500);
  await shot(page, "08-launch-step");
  await page.goto("/");
  await page.waitForTimeout(1500);
  await shot(page, "09-home");
  await page.getByRole("button", { name: "Nouvel agent" }).first().click();
  await page.waitForTimeout(1200);
  await shot(page, "10-new-agent");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await page.waitForTimeout(600);
  await page.keyboard.type("réglages");
  await page.waitForTimeout(800);
  await shot(page, "11-palette");
  await page.keyboard.press("Escape");
  await page.locator('button[aria-label*="Réglages"], button[title*="Réglages"]').last().click().catch(() => {});
  await page.waitForTimeout(1500);
  await shot(page, "12-settings");
});

test("phone layout, then sign out and back in", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.waitForTimeout(1500);
  await shot(page, "13-phone-home");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.context().clearCookies();
  await signIn(page);
  await shot(page, "14-signed-in-again");
});
