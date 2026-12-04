// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Settings > Comptes et moteurs: automatic profile switch and toggleable subscriptions, on an isolated server.
const SHOTS = process.env.NOYAU_SHOTS_DIR;
const CLAUDE_A = "claude-aaaaaaaaaaaaaaaaaaaaaaaa", CLAUDE_B = "claude-bbbbbbbbbbbbbbbbbbbbbbbb", CODEX_A = "codex-cccccccccccccccccccccccc";
let noyau;
test.describe.configure({ mode: "serial", timeout: 180_000 });

test.beforeAll(async () => {
  test.setTimeout(120_000);
  noyau = await startIsolatedNoyau({
    claudeScript: "#!/bin/sh\nexec cat\n",
    files: {
      "claude-accounts.json": JSON.stringify({ [CLAUDE_A]: { name: "Pro perso" }, [CLAUDE_B]: { name: "Max équipe" } }),
      "codex-accounts.json": JSON.stringify({ [CODEX_A]: { name: "Plus travail" } }),
    },
  });
});
test.afterAll(async () => { await noyau?.stop(); });

async function openSettings(browser, viewport = { width: 1440, height: 900 }, lang = "fr") {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport, hasTouch: viewport.width < 760 });
  await noyau.login(context);
  if (lang !== "fr") await context.addInitScript((value) => localStorage.setItem("noyau:lang", value), lang);
  const page = await context.newPage();
  await page.goto(`${noyau.url}/?view=settings&section=moteurs`);
  const card = page.locator("#abonnements");
  await expect(card).toBeVisible({ timeout: 30_000 });
  return { context, page, card };
}

test("automatic switch: profile mode saved and read back", async ({ browser }) => {
  const { context, page, card } = await openSettings(browser);
  const modes = card.getByRole("radiogroup", { name: "Basculement automatique" });
  await expect(modes.getByRole("radio", { name: "Autre compte", exact: true })).toHaveAttribute("aria-checked", "true");
  await modes.getByRole("radio", { name: "Autre compte ou moteur" }).click();
  await expect(card.getByRole("status")).toHaveText("Basculement automatique enregistré.");
  expect((await noyau.api(context, "GET", "/api/subscriptions")).autoSwitch).toBe("engine");
  await page.reload();
  await expect(page.locator("#abonnements").getByRole("radio", { name: "Autre compte ou moteur" })).toHaveAttribute("aria-checked", "true");
  await context.close();
});

test("subscriptions: a disabled account leaves the suggestions and the automatic choice", async ({ browser }) => {
  const { context, page, card } = await openSettings(browser);
  const perso = card.getByRole("switch", { name: "Utiliser Claude · Pro perso" });
  const codexUsual = card.getByRole("switch", { name: "Utiliser Codex · Compte habituel de ce PC" });
  await expect(card.getByRole("switch", { name: "Utiliser Claude · Max équipe" })).toHaveAttribute("aria-checked", "true");
  await expect(card.getByRole("switch", { name: "Utiliser Codex · Plus travail" })).toHaveAttribute("aria-checked", "true");
  await expect(perso).toHaveAttribute("aria-checked", "true");
  if (SHOTS) await card.screenshot({ path: shotPath(`abonnements-actifs.png`, SHOTS) });
  await perso.click();
  await expect(perso).toHaveAttribute("aria-checked", "false");
  await expect(card.locator(`[data-key="claude:${CLAUDE_A}"]`)).toContainText("Désactivé : ni proposé, ni choisi");
  await codexUsual.click();
  await expect(codexUsual).toHaveAttribute("aria-checked", "false");
  const sessions = await noyau.api(context, "GET", "/api/sessions");
  expect(sessions.disabledSubscriptions.sort()).toEqual([`claude:${CLAUDE_A}`, "codex:primary"]);
  const accounts = await noyau.api(context, "GET", "/api/claude-accounts");
  expect(accounts.accounts.find((account) => account.id === CLAUDE_A).enabled).toBe(false);
  expect(accounts.accounts.find((account) => account.id === CLAUDE_B).enabled).toBe(true);
  if (SHOTS) await card.screenshot({ path: shotPath(`abonnements-desactives.png`, SHOTS) });
  await codexUsual.click();
  await expect(codexUsual).toHaveAttribute("aria-checked", "true");
  expect((await noyau.api(context, "GET", "/api/sessions")).disabledSubscriptions).toEqual([`claude:${CLAUDE_A}`]);
  await context.close();
});

test("phone and English: stacked modes, 44 px targets", async ({ browser }) => {
  const { context, card } = await openSettings(browser, { width: 390, height: 844 }, "en");
  await expect(card.getByText("Switch at the quota limit")).toBeVisible();
  const modes = card.getByRole("radio");
  await expect(modes).toHaveCount(3);
  const boxes = await Promise.all([0, 1, 2].map((index) => modes.nth(index).boundingBox()));
  for (const box of boxes) expect(box.height).toBeGreaterThanOrEqual(44);
  expect(boxes[1].y).toBeGreaterThan(boxes[0].y + boxes[0].height - 1);
  await expect(card.getByRole("switch", { name: "Use Claude · Pro perso" })).toHaveAttribute("aria-checked", "false");
  if (SHOTS) await card.screenshot({ path: shotPath(`abonnements-telephone-en.png`, SHOTS) });
  await context.close();
});
