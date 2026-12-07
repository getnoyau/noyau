// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi, slowApi } from "./ui-audit.mjs";
import { startShiftLog, readShiftLog } from "./layout-shift.mjs";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// Views open at the top and keep their layout while data loads: nothing moves more than 4 px between first paint and data.
// Observe the first load for late layout shifts.
const FIRST_LOAD_OBSERVATION_MS = 800;
// Observe the cached load for late layout shifts.
const CACHED_LOAD_OBSERVATION_MS = 6_500;
const LATENCY = 900;
const settle = (page) => page.waitForTimeout(LATENCY * 2 + 800);

async function startDemo(browser, width, theme) {
  const phone = width < 760;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, serviceWorkers: "block", locale: "fr-FR", colorScheme: theme === "light" ? "light" : "dark" });
  await context.addInitScript(({ theme, latency }) => {
    for (const [key, value] of Object.entries({ "noyau:lang": "fr", "noyau:demo": "1", "noyau:onboarding-dismissed": "1", "noyau:theme": theme, "noyau:demo-theme": theme, "noyau:demo-latency": String(latency) })) localStorage.setItem(key, value);
  }, { theme, latency: LATENCY });
  const page = await context.newPage();
  await page.goto("/?demo=1");
  await expect(page.locator(phone ? ".ny-pill-bar" : ".sidebar")).toBeVisible();
  await settle(page);
  return { context, page };
}

const PHONE_VIEWS = ["projects", "agents", "files", "todos", "notes", "scheduled", "shared", "admin", "settings"];

async function openPhoneView(page, view) {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.locator('.ny-pill-bar [data-tab="space"]').click();
  await expect(page.locator(".ny-space")).toBeVisible();
  await startShiftLog(page);
  if (view === "settings") await page.getByRole("button", { name: "Réglages" }).first().click();
  else await page.locator(`.ny-space [data-tile="${view}"]`).click();
  if (view === "files") await page.locator(".ny-sheet-row").first().click();
}

for (const theme of ["noyau", "light"]) {
  test(`phone 390 ${theme}: each view opens at the top and does not jump while loading`, async ({ browser }) => {
    test.setTimeout(150_000);
    const { context, page } = await startDemo(browser, 390, theme);
    try {
      for (const pass of [1, 2]) for (const view of PHONE_VIEWS) {
        // The page is scrolled to the bottom before each switch: the next view must not inherit that offset.
        await page.locator('.ny-pill-bar [data-tab="home"]').click();
        await expect(page.locator(".ny-pill-bar [data-tab=\"home\"]")).toHaveAttribute("aria-current", "page");
        await openPhoneView(page, view);
        // Loading state of the views this lot reshaped: skeletons only, nothing raw or overflowing.
        const scope = { files: ".pf", notes: ".nyn" }[view];
        if (pass === 1 && scope) { await expect(page.locator(scope)).toBeVisible(); expect(await auditUi(page, { scope, touchMin: 40 }), `${view} while loading`).toEqual([]); }
        await settle(page);
        const log = await readShiftLog(page);
        expect(log.scrollAtOpen ?? 0, `${view} (visit ${pass}) opens shifted`).toBe(0);
        expect(log.shifts, `${view} (visite ${pass})`).toEqual([]);
      }
    } finally { await context.close(); }
  });

  test(`desktop 1280 ${theme}: views open at the top, no jump while loading`, async ({ browser }) => {
    test.setTimeout(120_000);
    const { context, page } = await startDemo(browser, 1280, theme);
    const nav = (name) => page.locator(".sidebar").getByRole("button", { name, exact: true }).first();
    try {
      for (const pass of [1, 2]) {
        for (const name of ["Tâches", "Notes", "Partages", "Projets"]) {
          await nav("Accueil").click();
          await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
          await startShiftLog(page);
          await nav(name).click();
          if (pass === 1 && name === "Notes") { await expect(page.locator(".nyn")).toBeVisible(); expect(await auditUi(page, { scope: ".nyn" }), "Notes while loading").toEqual([]); }
          await settle(page);
          const log = await readShiftLog(page);
          expect(log.scrollAtOpen ?? 0, `${name} (visit ${pass}) opens shifted`).toBe(0);
          expect(log.shifts, `${name} (visite ${pass})`).toEqual([]);
        }
        await page.locator('.pw-card:has-text("Atlas")').first().click();
        await startShiftLog(page);
        await page.locator(".content").getByRole("tab", { name: /^Fichiers/ }).or(page.locator(".content").getByRole("button", { name: /^Fichiers/ })).first().click();
        await expect(page.locator(".pf-list")).toBeVisible();
        expect(await auditUi(page, { scope: ".pf" }), `Fichiers (visite ${pass})`).toEqual([]);
        await settle(page);
        expect((await readShiftLog(page)).shifts, `Fichiers (visite ${pass})`).toEqual([]);
      }
    } finally { await context.close(); }
  });
}

// Real server: the file list comes back at once on a revisit, even after a reload, then refreshes in the background.
test.describe("Project files on a real server", () => {
  test.describe.configure({ mode: "serial" });
  let server;
  let project;
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(90_000);
    server = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nsleep 30\n", ports: [5320, 5321] });
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    await server.login(context);
    ({ project } = await server.api(context, "POST", "/api/projects", { name: "Stable loading" }));
    const page = await context.newPage();
    await page.goto(`${server.url}/version.json`);
    await page.evaluate(async (id) => {
      for (const [name, body] of [["brief.md", "# Brief"], ["chiffres.csv", "a,b\n1,2"], ["photo.svg", "<svg xmlns='http://www.w3.org/2000/svg'/>"], ["notes.txt", "notes"]]) {
        const form = new FormData();
        form.append("file", new File([body], name));
        const response = await fetch(`/api/projects/${id}/files`, { method: "POST", body: form });
        if (!response.ok) throw new Error(`upload ${name}: ${response.status}`);
      }
    }, project.id);
    await context.close();
  });
  test.afterAll(async () => { await server?.stop(); });

  async function phoneContext(browser, theme) {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: "block", locale: "fr-FR", colorScheme: theme === "light" ? "light" : "dark" });
    await server.login(context);
    await seedStorage(context, { lang: null, theme, local: { "noyau:onboarding-dismissed": "1" } });
    return context;
  }

  async function openFiles(page) {
    await page.goto(`${server.url}/`);
    const skip = page.getByRole("button", { name: "Passer l'assistant" });
    if (await skip.isVisible({ timeout: 3_000 }).catch(() => false)) await skip.click();
    await page.locator('.ny-pill-bar [data-tab="space"]').click();
    await startShiftLog(page);
    await page.locator('.ny-space [data-tile="files"]').click();
    const row = page.locator(".ny-sheet-row").filter({ hasText: "Stable loading" });
    if (await row.isVisible({ timeout: 3_000 }).catch(() => false)) await row.click();
  }

  for (const theme of ["noyau", "light"]) test(`phone 390 ${theme}: skeleton on first load, immediate list on return`, async ({ browser }) => {
    test.setTimeout(90_000);
    const context = await phoneContext(browser, theme);
    try {
      const page = await context.newPage();
      await slowApi(page, 1500);
      await openFiles(page);
      // First visit: a skeleton shaped like the rows, never a bare « Chargement… » line.
      await expect(page.locator(".pf-list.is-loading")).toBeVisible();
      await expect(page.locator(".pf")).not.toContainText("Chargement");
      expect(await auditUi(page, { scope: ".pf" })).toEqual([]);
      await expect(page.locator(".pf-list").getByText("brief.md")).toBeVisible({ timeout: 15_000 });
      await page.waitForTimeout(FIRST_LOAD_OBSERVATION_MS);
      // First start on this device only: Espace cannot know the admin and plugin tiles before the profile answers; later starts draw them from memory.
      // A late tile can open a new grid row and push the hint below it (no Shares tile on one profile since ead0416b).
      expect((await readShiftLog(page, { ignore: ["ny-space-tile", "ny-space-hint"] })).shifts).toEqual([]);

      // Revisit after a reload, with the file list held back 6 s: the cached list shows first.
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await page.route("**/api/projects/*/files**", async (route) => { await new Promise((resolve) => setTimeout(resolve, 6_000)); await route.continue().catch(() => {}); });
      await openFiles(page);
      await expect(page.locator(".pf-list").getByText("brief.md")).toBeVisible({ timeout: 4_000 });
      await expect(page.locator(".pf-list.is-loading")).toHaveCount(0);
      expect(await auditUi(page, { scope: ".pf" })).toEqual([]);
      await page.waitForTimeout(CACHED_LOAD_OBSERVATION_MS);
      expect((await readShiftLog(page)).shifts).toEqual([]);
    } finally { await context.close(); }
  });
});
