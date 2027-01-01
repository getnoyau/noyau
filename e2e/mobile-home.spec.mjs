// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Phone home (mockups 01, 02, 09). MOBILE_NAV_CAPTURE=<folder> keeps the screenshots.
const dir = process.env.MOBILE_NAV_CAPTURE;
test.use({ serviceWorkers: "block", locale: "fr-FR", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

async function start(page, theme) {
  await page.addInitScript((value) => {
    localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1");
    localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:demo-theme", value);
    localStorage.setItem("noyau:guide", JSON.stringify({ tourDone: true, tourSeen: true })); sessionStorage.setItem("noyau:demo-tour-seen", "1");
  }, theme);
  await page.goto("/?demo=1");
  await expect(page.locator(".ny-home")).toBeVisible();
}

// The demo's agents, twelve of which wait: three for an answer, nine for a quota that is used up.
async function keepTwelveWaiting(page) {
  await page.addInitScript(() => {
    let demoFetch = window.fetch;
    const wrapped = async (input, init) => {
      const response = await demoFetch(input, init);
      const url = new URL(typeof input === "string" ? input : input.url, location.href);
      if (url.pathname !== "/api/sessions" || (init?.method || "GET") !== "GET") return response;
      const body = await response.json();
      const model = body.sessions.find((session) => session.agentStatus?.state === "limited");
      const others = body.sessions.filter((session) => !["waiting", "limited", "error"].includes(session.agentStatus?.state));
      const waiting = Array.from({ length: 12 }, (_, index) => ({ ...model, id: `asking-${index}`, name: `Agent ${index + 1}`, agentStatus: { ...model.agentStatus, state: index < 9 ? "limited" : "waiting" } }));
      return Response.json({ ...body, sessions: [...waiting, ...others] });
    };
    Object.defineProperty(window, "fetch", { configurable: true, get: () => wrapped, set: (value) => { demoFetch = value; } });
  });
}

for (const theme of ["noyau"]) test.describe(`theme ${theme}`, () => {

  test("home: twelve agents wait, four cards show, the others open in place", async ({ page }) => {
    await keepTwelveWaiting(page);
    await start(page, theme);
    const cards = page.locator(".ny-home-card");
    await expect(cards).toHaveCount(4);
    // Those that wait for an answer come before the limits.
    for (const index of [0, 1, 2]) await expect(cards.nth(index)).toHaveAttribute("data-state", "waiting");
    await expect(cards.nth(3)).toHaveAttribute("data-state", "limited");
    await expect(page.locator(".ny-home-project").first()).toBeInViewport();
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".ny-home-agents", touchMin: 44 })).toEqual([]);
    expect(await auditUi(page, { scope: ".ny-home" })).toEqual([]);
    const others = page.getByRole("region", { name: "Pour toi" }).locator(".ny-home-others");
    await expect(others).toContainText("8");
    await others.tap();
    await expect(cards).toHaveCount(12);
    await others.tap();
    await expect(cards).toHaveCount(4);
  });

  test("home: the input grows, picks engine and project, then starts the agent", async ({ page }) => {
    await start(page, theme);
    const field = page.getByRole("textbox", { name: "Demande à un agent" });
    await field.click();
    await field.fill("Ajoute un mode sombre à la page tarifs");
    const composer = page.locator(".ny-home-composer");
    await expect(composer).toHaveClass(/open/);
    await expect(page.locator(".ny-home")).toHaveClass(/is-composing/);
    // The cards stay in place under a scrim that folds the field when tapped.
    await expect(page.locator(".ny-home-scrim")).toBeVisible();
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".ny-home-composer", touchMin: 44 })).toEqual([]);
    if (dir) await page.screenshot({ path: shotPath(`02-saisie-${theme}.png`, dir) });

    await composer.getByRole("button", { name: /^Moteur/ }).click();
    const engines = page.getByRole("dialog", { name: "Moteur" });
    await expect(engines.locator(".ny-sheet-row").first()).toBeVisible();
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: '[role="dialog"] .ny-sheet-list', touchMin: 44 })).toEqual([]);
    if (dir) await page.screenshot({ path: shotPath(`08-moteur-${theme}.png`, dir) });
    await engines.getByRole("button", { name: /Codex/ }).click();
    await expect(composer.getByRole("button", { name: "Moteur : Codex" })).toBeVisible();

    await composer.getByRole("button", { name: /^Projet/ }).click();
    const projects = page.getByRole("dialog", { name: "Projet" });
    await projects.locator(".ny-sheet-row").nth(1).click();
    await expect(composer.getByRole("button", { name: "Projet : Sans projet" })).toHaveCount(0);

    await composer.getByRole("button", { name: "Envoyer" }).click();
    await expect(page.locator(".ny-home")).toHaveCount(0);
    await expect(page.locator('form[data-tour="composer"]')).toBeVisible();
    await expect(page.getByRole("region", { name: "Conversation avec Ajoute un mode sombre à la page tarifs" })).toBeVisible();
  });
});
