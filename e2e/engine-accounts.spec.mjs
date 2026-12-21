// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";

test.beforeEach(async ({ page }) => {
  await seedStorage(page);
});

test("engine accounts: add a Gemini CLI account, guided sign-in, manual plan badge, move an agent", async ({ page }) => {
  await page.goto("/e2e/engine-accounts.html");
  const settings = page.locator("#comptes-moteurs");
  const perso = settings.locator(".nyacc-row", { hasText: "Perso" });
  await expect(perso.getByText("Gemini 3 Pro : 64 % restant")).toBeVisible();
  await expect(perso.locator(".quota-plan-badge[data-manual]")).toHaveText("Google AI Ultra*");
  await expect(perso.locator(".quota-plan-badge")).toHaveAttribute("title", "Offre choisie à la main");
  await expect(settings.locator(".nyacc-group[data-engine=antigravity]")).toContainText("Antigravity");
  // Every installed engine has its own group and its +; an engine that is not installed has none.
  await expect(settings.locator(".nyaccts-group")).toHaveCount(2);
  await expect(settings.getByRole("button", { name: /^Ajouter un compte à / })).toHaveCount(2);

  await settings.getByRole("button", { name: "Ajouter un compte à Gemini CLI" }).click();
  await settings.getByLabel("Nom du compte Gemini CLI").fill("Travail");
  await settings.getByRole("button", { name: "Ajouter un compte", exact: true }).click();
  const work = settings.locator(".nyacc-group[data-engine=gemini] .nyacc-row", { hasText: "Travail" });
  await expect(work.getByRole("link", { name: "Ouvrir la page de connexion" })).toHaveAttribute("href", /accounts\.google\.com/);
  await expect(work.getByLabel("Code de connexion")).toBeVisible();
  expect(await page.evaluate(() => window.calls.some(([method, url]) => method === "POST" && url === "/api/engine-accounts/gemini-bbbbbbbbbbbbbbbbbbbbbbbb/login"))).toBe(true);

  await work.getByLabel("Offre de Travail").selectOption("google_ai_pro");
  await expect(work.locator(".quota-plan-badge[data-manual]")).toHaveText("Google AI Pro*");
  await perso.getByLabel("Offre de Perso").selectOption("");
  await expect(perso.locator(".quota-plan-badge")).toHaveCount(0);

  // Antigravity holds a second account through the same + flow; − asks first, then the account is gone.
  await settings.getByRole("button", { name: "Ajouter un compte à Antigravity" }).click();
  await settings.getByLabel("Nom du compte Antigravity").fill("Second");
  await settings.getByRole("button", { name: "Ajouter un compte", exact: true }).click();
  const antigravity = settings.locator(".nyaccts-group[data-engine=antigravity]");
  await expect(antigravity.locator(".nyacc-row")).toHaveCount(3);
  await expect(antigravity.getByRole("button", { name: "Retirer le compte Second" })).toBeDisabled(); // sign-in under way
  await antigravity.locator(".nyacc-row", { hasText: "Ancien" }).getByRole("button", { name: "Retirer le compte Ancien" }).click();
  expect(await page.evaluate(() => window.confirms.length)).toBe(1);
  await expect(antigravity.locator(".nyacc-row")).toHaveCount(2);

  const picker = page.locator(".engine-account-picker");
  const select = picker.getByLabel("Compte du moteur");
  await expect(select.locator("option", { hasText: "Ancien" })).toBeDisabled();
  await select.selectOption("antigravity-aaaaaaaaaaaaaaaaaaaaaaaa");
  await picker.getByRole("button", { name: "Changer de compte" }).click();
  await expect(picker.getByText("Agent relancé sur ce compte.")).toBeVisible();
});

for (const [width, theme] of [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]]) {
  test(`engine accounts ergonomics (${width} px, ${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/e2e/engine-accounts.html?theme=${theme}`);
    const settings = page.locator("#comptes-moteurs");
    await expect(settings.getByText("Gemini 3 Pro : 64 % restant")).toBeVisible();
    expect(await auditUi(page, { scope: "#comptes-moteurs" })).toEqual([]);
    await settings.locator(".nyacc-row", { hasText: "Ancien" }).getByRole("button", { name: "Se connecter" }).click();
    await expect(settings.getByLabel("Code de connexion")).toBeVisible();
    expect(await auditUi(page, { scope: "#comptes-moteurs" })).toEqual([]);
    expect(await auditUi(page, { scope: ".engine-account-picker" })).toEqual([]);
    // Rows, buttons and fields stay inside the card, also on a phone.
    const overflow = await page.evaluate(() => { const card = document.querySelector("#comptes-moteurs").getBoundingClientRect(); return [...document.querySelectorAll("#comptes-moteurs :is(.nyacc-row, button, select, input, a)")].filter((el) => el.getBoundingClientRect().right > card.right + 1).map((el) => el.textContent || el.getAttribute("aria-label")); });
    expect(overflow).toEqual([]);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/engine-accounts-${width}-${theme}.png`, fullPage: true });
  });
}

test("a sign-in cancelled while its status is loading stays cancelled", async ({ page }) => {
  await page.goto("/e2e/engine-accounts.html");
  const row = page.locator("#comptes-moteurs .nyacc-row", { hasText: "Ancien" });
  await row.getByRole("button", { name: "Se connecter" }).click();
  await expect(row.getByLabel("Code de connexion")).toBeVisible();
  // The next status request leaves now and answers only after the cancel.
  await page.evaluate(() => { window.heldPoll = new Promise((resolve) => { window.releasePoll = resolve; }); window.calls.length = 0; });
  await expect.poll(() => page.evaluate(() => window.calls.some(([method, url]) => method === "GET" && url.endsWith("/login")))).toBe(true);
  await row.getByRole("button", { name: "Annuler" }).click();
  await expect(row.getByLabel("Code de connexion")).toBeHidden();
  await page.evaluate(async () => { window.releasePoll(); await new Promise((resolve) => setTimeout(resolve, 100)); });
  await expect(row.getByLabel("Code de connexion")).toBeHidden();
});
