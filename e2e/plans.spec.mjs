// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { shiftClock } from "./helpers/clock.mjs";

const calls = (page) => page.evaluate(() => window.apiCalls);

test.beforeEach(async ({ page }) => {
  await seedStorage(page);
});

test("a typed request becomes an editable plan, launched as an overnight series", async ({ page }) => {
  await page.goto("/e2e/plans.html");
  await expect(page.getByText("Factures : export CSV et relances")).toBeVisible();
  await page.getByRole("textbox", { name: "Décris le travail" }).fill("Ajoute un export CSV des factures, puis écris les tests et ensuite mets à jour la doc");
  await page.getByRole("combobox", { name: "Projet" }).selectOption("p1");
  await page.getByRole("button", { name: "Proposer un plan" }).click();

  const editor = page.getByRole("region", { name: "Vérifier le plan" });
  await expect(editor.locator(".npl-part")).toHaveCount(3);
  await expect(editor.getByRole("combobox", { name: "Moteur de la partie 1" }).locator("option", { hasText: "Codex" })).toBeDisabled();
  await editor.getByRole("combobox", { name: "Moteur de la partie 1" }).locator("..").getByRole("combobox", { name: "Modèle" }).selectOption("claude-opus-4-7");
  await editor.getByRole("textbox", { name: "Périmètre de la partie 2" }).fill("Tests unitaires et e2e de l'export");
  await editor.locator(".npl-part").nth(2).getByRole("button", { name: "1", exact: true }).click();
  await editor.getByRole("button", { name: "+ Ajouter une partie" }).click();
  await editor.getByRole("textbox", { name: "Titre de la partie 4" }).fill("Annoncer la fonction");
  await editor.getByRole("button", { name: "Retirer la partie 4" }).click();
  await editor.getByText("Cette nuit").click();
  await editor.getByLabel("De", { exact: true }).fill("22:30");
  await editor.getByRole("checkbox", { name: /Travailler sans demander/ }).check();
  await editor.getByRole("button", { name: "Programmer" }).click();
  await expect(page.locator(".npl-live-heading")).toContainText("Démarre à 23:00");

  const sent = await calls(page);
  expect(sent.find((call) => call.url === "/api/plans/propose").body).toEqual({ text: "Ajoute un export CSV des factures, puis écris les tests et ensuite mets à jour la doc", projectId: "p1" });
  const patch = sent.find((call) => call.method === "PATCH").body;
  expect(patch.parts).toHaveLength(3);
  expect(patch.parts[0]).toMatchObject({ engine: "claude", model: "claude-opus-4-7" });
  expect(patch.parts[1].scope).toBe("Tests unitaires et e2e de l'export");
  expect(patch.parts[2].dependsOn).toEqual(["p2", "p1"]);
  expect(patch.schedule).toMatchObject({ mode: "window", start: "22:30", end: "07:00", autonomous: true, allowFallback: true });
  expect(sent.at(-1).url).toBe("/api/plans/plan-new/launch");
});

test("the live plan follows each part, opens its agent and task, and re-plans a failed part", async ({ page }) => {
  await page.goto("/e2e/plans.html?plan=plan-night");
  const live = page.locator(".npl-live");
  await expect(live.locator(".npl-live-part")).toHaveCount(4);
  await expect(live.locator(".npl-bar")).toHaveAttribute("aria-valuenow", "1");
  await expect(live.locator(".npl-summary")).toContainText("Bilan de la nuit");
  await expect(live.locator(".npl-live-part").first()).toContainText("feat/invoice-export");
  await live.locator(".npl-live-part").nth(1).getByRole("button", { name: "Agent" }).click();
  expect(await page.evaluate(() => window.opened)).toBe("agent:s2");
  await live.locator(".npl-live-part").nth(1).getByRole("button", { name: "Tâche" }).click();
  expect(await page.evaluate(() => window.opened)).toBe("task:t2");

  const failed = live.locator(".npl-live-part.failed");
  await expect(failed).toContainText("Son agent s'est arrêté avant la fin.");
  await failed.getByRole("button", { name: "Replanifier" }).click();
  await failed.getByRole("textbox", { name: "Ce qu'il faut faire autrement" }).fill("Relances par lot, sans cron");
  await failed.getByRole("combobox", { name: "Moteur" }).selectOption("claude");
  await failed.getByRole("button", { name: "Relancer cette partie" }).click();
  const retry = (await calls(page)).find((call) => call.url.endsWith("/parts/pc/retry"));
  expect(retry.body).toEqual({ scope: "Relances par lot, sans cron", engine: "claude", model: null });
  await expect(live.locator(".npl-live-part").nth(2)).toHaveClass(/running/);

  await live.getByRole("button", { name: "Pause" }).click();
  await expect(live.getByRole("button", { name: "Reprendre" })).toBeVisible();
});

test("without the developer profile, branches and PR numbers stay hidden", async ({ page }) => {
  await page.goto("/e2e/plans.html?plan=plan-night&technical=0");
  await expect(page.locator(".npl-live-part").first()).toContainText("Terminé");
  await expect(page.locator(".npl-branch")).toHaveCount(0);
  await expect(page.locator(".npl-live")).not.toContainText("#412");
  // A plan in a time window says when it runs.
  await expect(page.locator(".npl-window-line")).toContainText("23:00 – 07:00");
});

test("the overnight strip places each part in the night, with quota pauses, now and the morning summary", async ({ page }) => {
  await page.addInitScript(shiftClock, { hours: 2, minutes: 40 });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/e2e/plans.html?plan=plan-night");
  const night = page.locator(".npl-night");
  await expect(night).toContainText("Cette nuit");
  // Three parts ran or run, the last one is estimated after its dependencies.
  await expect(night.locator(".npl-slot")).toHaveCount(4);
  await expect(night.locator(".npl-slot.planned")).toHaveText("4");
  await expect(night.locator(".npl-slot.running")).toHaveText("2");
  await expect(night.locator(".npl-band")).toHaveCount(1);
  await expect(night.locator(".npl-now")).toContainText("02:40");
  await expect(night.locator(".npl-quota")).toHaveCount(3);
  await expect(page.locator(".npl-overnight .npl-summary")).toContainText("Bilan de la nuit");
  // Dependencies drawn as lines: b and c after a, d after b and c.
  await expect(page.locator(".npl-edges path")).toHaveCount(4);
  await expect(page.locator(".npl-edges path.live")).toHaveCount(1);
  await expect(page.locator(".npl-live-part.running")).toContainText("en cours depuis");
});

test("with no plan, the empty state fills the composer with an example", async ({ page }) => {
  await page.goto("/e2e/plans.html?empty=1");
  await page.locator(".npl-example").click();
  await expect(page.getByRole("textbox", { name: "Décris le travail" })).toHaveValue(/CSV/);
  await expect(page.getByRole("button", { name: "Proposer un plan" })).toBeEnabled();
});

test("on a phone the plan opens as a sheet over the list and closes back to it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/e2e/plans.html");
  await page.locator(".npl-row").first().click();
  const sheet = page.locator(".npl-main");
  await expect(sheet).toHaveCSS("position", "fixed");
  await expect(sheet.locator(".npl-edges")).toBeHidden();
  const back = sheet.getByRole("button", { name: /Tous les plans/ });
  expect(Math.round((await back.boundingBox()).height)).toBeGreaterThanOrEqual(44);
  await back.click();
  await expect(page.locator(".npl-main")).toBeHidden();
  await expect(page.locator(".npl-row")).toHaveCount(3);
});

for (const [width, height] of [[1280, 860], [390, 844]]) for (const theme of ["dark", "light"]) test(`plans audit ${width} ${theme}`, async ({ page }) => {
  await page.setViewportSize({ width, height });
  const touchMin = width < 760 ? 40 : 36;
  const findings = [];
  const check = async (name) => {
    // A pointer left over a row from the last click would audit its hover colour.
    await page.mouse.move(width - 1, height - 1);
    await page.screenshot({ path: shotPath(`plans-${name}-${width}-${theme}.png`), fullPage: true });
    findings.push(...(await auditUi(page, { scope: ".npl", touchMin })).map((item) => `${name}: ${typeof item === "string" ? item : JSON.stringify(item)}`));
  };
  await page.addInitScript(shiftClock, { hours: 2, minutes: 40 });
  const open = async (url) => {
    await page.goto(url);
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
  };
  await open("/e2e/plans.html?empty=1");
  await expect(page.locator(".npl-example")).toBeVisible();
  await check("empty");
  await open("/e2e/plans.html");
  await expect(page.locator(".npl-row")).toHaveCount(3);
  await check("list");
  await page.getByRole("textbox", { name: "Décris le travail" }).fill("Ajoute un export CSV des factures, puis écris les tests");
  await page.getByRole("button", { name: "Proposer un plan" }).click();
  await expect(page.locator(".npl-part")).toHaveCount(3);
  await page.getByText("Cette nuit").click();
  await check("draft");
  await open("/e2e/plans.html?plan=plan-night");
  await expect(page.locator(".npl-live-part")).toHaveCount(4);
  await page.locator(".npl-live-part.failed").getByRole("button", { name: "Replanifier" }).click();
  await check("live");
  await open("/e2e/plans.html?plan=plan-quota");
  await expect(page.locator(".npl-live-heading")).toContainText("reprise à 04:00");
  await check("paused");
  expect(findings).toEqual([]);
});

test("loading shows a skeleton the size of the list", async ({ page }) => {
  await page.addInitScript(() => { window.apiDelay = 3000; });
  await page.goto("/e2e/plans.html");
  await expect(page.locator(".npl-skeleton")).toBeVisible();
  expect(await auditUi(page, { scope: ".npl" })).toEqual([]);
});
