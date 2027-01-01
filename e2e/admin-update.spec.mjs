// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import fs from "node:fs";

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
  // Administration is in the Views menu: the button tells the new version, with a dot, before the menu opens.
  const views = page.getByRole("button", { name: `Administration · Noyau ${NEXT} disponible` });
  await expect(views).toBeVisible();
  await expect(views.locator(".ny-unread-dot")).toBeVisible();
  await expect(views.getByRole("img", { name: /plugins/ })).toHaveCount(0);
  await views.click();
  const entry = page.getByRole("menuitem", { name: `Administration · Noyau ${NEXT} disponible` });
  await expect(entry.locator(".nycl-version")).toHaveText(NEXT);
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
