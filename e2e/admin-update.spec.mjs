// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Observe whether a member triggers an update request.
const NO_UPDATE_REQUEST_WINDOW_MS = 800;

// The demo announces the next minor of the running version (apps/web/src/demo/admin-demo.js).
const CURRENT = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
const [MAJOR, MINOR] = CURRENT.split(".").map(Number);
const NEXT = `${MAJOR}.${MINOR + 1}.0`;

// Administration > Update (demo): badge and banner for the admin, notes rendered without HTML, confirmation, progress, never for a member.
test.use({ serviceWorkers: "block", locale: "fr-FR" });

const prepare = (page, { member = false, theme = "noyau", lang = "fr", latency = 0, pluginUpdates = null } = {}) => page.addInitScript(([asMember, value, language, delay, waitingPlugins]) => {
  localStorage.setItem("noyau:lang", language); localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:demo-theme", value);
  if (delay) localStorage.setItem("noyau:demo-latency", String(delay));
  window.updateRequests = [];
  // The demo replaces window.fetch: wrap it to count calls and, for a member, remove the admin role.
  let demoFetch = window.fetch;
  const wrapped = async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    if (url.includes("/api/admin/update")) window.updateRequests.push(url);
    if (waitingPlugins) {
      const { pathname } = new URL(url, location.href);
      if (pathname === "/api/plugins/updates") return Response.json({ automatic: false, checkedAt: null, error: null, updates: waitingPlugins });
      if (pathname === "/api/admin/update") return Response.json({ ...await (await demoFetch(input, init)).json(), available: false });
    }
    const response = await demoFetch(input, init);
    if (!asMember || !/\/api\/(profiles|auth\/session)$/.test(new URL(url, location.href).pathname)) return response;
    const body = await response.json();
    const demote = (profile) => (profile ? { ...profile, primary: false, role: "user" } : profile);
    if (body.profiles) body.profiles = body.profiles.map(demote);
    if (body.profile) body.profile = demote(body.profile);
    return new Response(JSON.stringify(body), { status: response.status, headers: { "content-type": "application/json" } });
  };
  Object.defineProperty(window, "fetch", { configurable: true, get: () => wrapped, set: (value) => { demoFetch = value; } });
}, [member, theme, lang, latency, pluginUpdates]);

test("admin, desktop: badge, banner, release notes, password asked again, progress then success", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepare(page);
  await page.goto("/?demo=1");
  const entry = page.getByRole("button", { name: `Administration · Noyau ${NEXT} disponible` });
  await expect(entry).toBeVisible();
  await expect(entry.locator(".ny-update-pin")).toBeVisible();
  await entry.click();

  const admin = page.locator(".ny-admin");
  const banner = admin.locator(".nyupd-banner");
  await expect(banner).toContainText(`Noyau ${NEXT} disponible`);
  await banner.click();
  const section = admin.locator("#reglages-mise-a-jour");
  await expect(section).toBeInViewport();
  await expect(section).toContainText(`Tu as la ${CURRENT}`);

  const notes = section.locator(".nyupd-notes");
  await expect(notes.getByRole("heading", { name: "Nouveautés" })).toBeVisible();
  await expect(notes.locator("li")).toHaveCount(3);
  await expect(notes).not.toContainText("##");
  const github = section.getByRole("link", { name: "Voir sur GitHub" });
  await expect(github).toHaveAttribute("href", `https://github.com/getnoyau/noyau/releases/tag/v${NEXT}`);
  await expect(github).toHaveAttribute("target", "_blank");
  await expect(github).toHaveAttribute("rel", /noopener/);

  await section.getByRole("button", { name: `Mettre à jour vers ${NEXT}` }).click();
  const confirm = section.getByRole("button", { name: "Confirmer et mettre à jour" });
  await expect(confirm).toBeDisabled();
  await expect(section).toContainText("indisponible une à deux minutes");
  await section.getByLabel("Confirme ton mot de passe").fill("mot-de-passe-demo");
  await confirm.click();

  await expect(section.locator(".nyupd-live")).toHaveText(`Mise à jour vers Noyau ${NEXT} en cours…`);
  await expect(section.locator(".nyupd-steps li")).not.toHaveCount(0);
  await expect(section.getByRole("button", { name: "Vérifier maintenant" })).toBeDisabled();
  await expect(section.getByRole("status")).toContainText(`Noyau ${NEXT} est installé.`, { timeout: 15_000 });
  await expect(section.locator(".nyupd-steps li.done")).toHaveCount(10);
  await expect(section.getByRole("button", { name: "Recharger" })).toBeVisible();
  await expect(section.locator(".nyupd-notes")).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Administration · Noyau ${NEXT} disponible` })).toHaveCount(0);

  const nav = admin.getByRole("navigation", { name: "Sections de l'administration" });
  await nav.getByRole("button", { name: "Journal", exact: true }).click();
  await expect(admin.locator("#reglages-journal")).toContainText(`Noyau mis à jour : ${CURRENT} → ${NEXT}`);
});

test("admin: turning off the check removes the announcement, the beta channel can be chosen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await prepare(page);
  await page.goto("/?demo=1");
  await page.getByRole("button", { name: /^Administration( ·|$)/ }).first().click();
  const nav = page.getByRole("navigation", { name: "Sections de l'administration" });
  await expect(nav.getByRole("img", { name: `Noyau ${NEXT} disponible` })).toBeVisible();
  await nav.getByRole("button", { name: /^Mise à jour/ }).click();
  const section = page.locator("#reglages-mise-a-jour");
  await expect(section).toBeInViewport();
  await section.getByRole("button", { name: "Canal des mises à jour" }).click();
  await page.getByRole("option", { name: "Bêta" }).click();
  await expect(section.getByRole("button", { name: "Canal des mises à jour" })).toHaveText(/Bêta/);
  const toggle = section.getByRole("switch", { name: "Vérifier les nouvelles versions" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(section).toContainText("La vérification des nouvelles versions est coupée.");
  await expect(section.locator(".nyupd-notes")).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Administration · Noyau ${NEXT} disponible` })).toHaveCount(0);
  await expect(nav.getByRole("img", { name: `Noyau ${NEXT} disponible` })).toHaveCount(0);
});

test("admin, phone: badge on « Espace » and on the Administration tile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepare(page);
  await page.goto("/?demo=1");
  const space = page.getByRole("button", { name: `Espace · Noyau ${NEXT} disponible` });
  await expect(space.locator(".ny-pill-dot.update")).toBeVisible();
  await space.click();
  const tile = page.locator('.ny-space-tile[data-tile="admin"]');
  await expect(tile.locator(".ny-update-pin")).toBeVisible();
  await tile.click();
  const entry = page.getByRole("button", { name: /^Mise à jour/ });
  await expect(entry.getByRole("img", { name: `Noyau ${NEXT} disponible` })).toBeVisible();
  await entry.click();
  await expect(page.locator("#reglages-mise-a-jour")).toContainText(`Tu as la ${CURRENT}`);
  await expect(page.getByRole("button", { name: `Mettre à jour vers ${NEXT}` })).toBeVisible();
});

const WAITING = [
  { id: "noyau-social", name: "Social", version: "0.3.1", latest: "0.3.2", newPermissions: ["Read project data"] },
  { id: "noyau-weather", name: "Weather", version: "1.0.0", latest: "1.1.0", newPermissions: [] },
];
for (const width of [1280, 390]) {
  test(`plugin updates alone: a dot on Administration and Plugins, the list under Update, ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
    await prepare(page, { lang: "en", pluginUpdates: WAITING });
    await page.goto("/?demo=1");
    if (width < 760) {
      const space = page.getByRole("button", { name: "Space · plugin updates available" });
      await expect(space.locator(".ny-pill-dot.update")).toBeVisible();
      await space.click();
      const tile = page.locator('.ny-space-tile[data-tile="admin"]');
      await expect(tile.locator(".ny-update-pin")).toBeVisible();
      await tile.click();
    } else {
      const entry = page.getByRole("button", { name: "Administration · plugin updates available" });
      await expect(entry.locator(".ny-update-pin")).toBeVisible();
      await entry.click();
    }
    const plugins = page.getByRole("button", { name: /^Plugins and modules/ });
    await expect(plugins.getByRole("img", { name: "Plugin updates available" })).toBeVisible();
    await page.screenshot({ path: info.outputPath(`plugin-updates-nav-${width}.png`) });
    await page.getByRole("button", { name: /^Update/ }).first().click();
    const card = page.getByTestId("plugin-updates");
    await expect(card).toContainText("2 update(s) available");
    await expect(card).toContainText("Version 0.3.1 installed, 0.3.2 available · asks for a new permission");
    expect(await auditUi(page, { scope: '[data-testid="plugin-updates"]' })).toEqual([]);
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(`plugin-updates-card-${width}.png`) });
    await card.getByRole("button", { name: "Open plugins" }).click();
    await expect(page.getByTestId("plugin-manager")).toBeVisible();
  });
}

test("member: no badge, no banner, no update request", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepare(page, { member: true });
  await page.goto("/?demo=1");
  await expect(page.locator(".ny-foot-settings").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Administration/ })).toHaveCount(0);
  await expect(page.locator(".ny-update-pin")).toHaveCount(0);
  await page.waitForTimeout(NO_UPDATE_REQUEST_WINDOW_MS);
  expect(await page.evaluate(() => window.updateRequests)).toEqual([]);
});

const SHOTS = process.env.NOYAU_UPDATE_SHOTS || "";
for (const [width, theme, lang] of [[1280, "noyau", "fr"], [1280, "light", "en"], [390, "noyau", "fr"], [390, "light", "fr"]]) {
  test(`audit ${width} px, ${theme}, ${lang}: banner, section, confirmation`, async ({ page }) => {
    await page.setViewportSize({ width, height: width > 500 ? 900 : 844 });
    await prepare(page, { theme, lang });
    await page.goto("/?demo=1");
    if (width > 500) await page.locator(".ny-foot-admin").click();
    else { await page.locator('.ny-dock [data-tab="space"]').click(); await page.locator('.ny-space-tile[data-tile="admin"]').click(); }
    const admin = page.locator(".ny-admin");
    if (width > 500) {
      await expect(admin.locator(".nyupd-banner")).toBeVisible();
      expect(await auditUi(page, { scope: ".nyupd-banner" })).toEqual([]);
      if (SHOTS) await admin.locator("#reglages-apercu").screenshot({ path: shotPath(`apercu-${width}-${theme}-${lang}.png`, SHOTS) });
      await admin.locator(".nyupd-banner").click();
    } else await page.locator(".ny-m-settings-text", { hasText: lang === "en" ? "Update" : "Mise à jour" }).click();
    const section = page.locator("#reglages-mise-a-jour");
    await expect(section.locator(".nyupd-notes")).toBeVisible();
    expect(await auditUi(page, { scope: "#reglages-mise-a-jour" })).toEqual([]);
    if (SHOTS) await page.screenshot({ path: shotPath(`section-${width}-${theme}-${lang}.png`, SHOTS), fullPage: width < 500 });
    await section.locator(".nyupd-actions .nyp-primary").click();
    await expect(section.locator(".nyupd-confirm")).toBeVisible();
    expect(await auditUi(page, { scope: "#reglages-mise-a-jour" })).toEqual([]);
    if (SHOTS) await section.screenshot({ path: shotPath(`confirmation-${width}-${theme}-${lang}.png`, SHOTS) });
    await section.locator(".nyupd-confirm input[type=password]").fill("demo");
    await section.locator(".nyupd-confirm button[type=submit]").click();
    await expect(section.locator(".nyupd-steps li.running")).toBeVisible();
    expect(await auditUi(page, { scope: "#reglages-mise-a-jour" })).toEqual([]);
    if (SHOTS) await section.screenshot({ path: shotPath(`progression-${width}-${theme}-${lang}.png`, SHOTS) });
    await expect(section.locator(".nyupd-outcome.ok")).toBeVisible({ timeout: 15_000 });
    expect(await auditUi(page, { scope: "#reglages-mise-a-jour" })).toEqual([]);
    if (SHOTS) await section.screenshot({ path: shotPath(`termine-${width}-${theme}-${lang}.png`, SHOTS) });
  });
}

test("loading: skeleton while the state is read", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await prepare(page, { latency: 2500 });
  await page.goto("/?demo=1&view=admin");
  const nav = page.getByRole("navigation", { name: "Sections de l'administration" });
  await nav.getByRole("button", { name: /^Mise à jour/ }).click({ timeout: 20_000 });
  const section = page.locator("#reglages-mise-a-jour");
  await expect(section.locator(".nyadm-card").first()).toBeVisible();
  expect(await auditUi(page, { scope: "#reglages-mise-a-jour" })).toEqual([]);
  await expect(section.locator(".nyupd-notes")).toBeVisible({ timeout: 15_000 });
});
