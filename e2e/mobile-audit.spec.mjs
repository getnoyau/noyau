// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditLayout, scrollAllToBottom } from "./mobile-audit.lib.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Phone audit (simulated notched iPhone, 47 px): overflow, cropped labels, double outline,
// buttons under the time or under the bottom bar. MOBILE_AUDIT_CAPTURE=<folder> to keep the captures.
const SAFE = 47;
const dir = process.env.MOBILE_AUDIT_CAPTURE;

for (const width of [375, 390]) test.describe(`${width} px`, () => {
  test.use({ serviceWorkers: "block", locale: "fr-FR", viewport: { width, height: 812 }, hasTouch: true, isMobile: true });
  for (const theme of ["noyau", "light", "moving-castle"]) test(`phone audit ${width} px, theme ${theme}`, async ({ page }) => {
    test.setTimeout(120000);
    await page.addInitScript(({ safe, theme }) => {
      localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme);
      document.addEventListener("DOMContentLoaded", () => { const s = document.createElement("style"); s.textContent = `html{--safe-top-fallback:${safe}px !important}`; document.head.append(s); });
    }, { safe: SAFE, theme });
    const report = [];
    const check = async (name, { scroll = true } = {}) => {
      await waitForAnimations(page);
      const top = await page.evaluate(auditLayout, { safe: SAFE });
      if (dir) await page.screenshot({ path: shotPath(`${width}-${theme}-${name}.png`, dir) });
      if (scroll) await scrollAllToBottom(page);
      const bottom = await page.evaluate(auditLayout, { safe: SAFE, phase: "bottom" });
      if (dir && scroll) await page.screenshot({ path: shotPath(`${width}-${theme}-${name}-bas.png`, dir) });
      for (const issue of [...top, ...bottom]) report.push(`${name} : ${issue}`);
    };
    const go = async (query = "") => { await page.goto(`/?demo=1${query}`); await expect(page.locator(".content")).toBeVisible(); };
    const open = async (query, name, button) => { await go(query); await button().first().click(); await check(name); await page.keyboard.press("Escape").catch(() => {}); };

    await go(); await check("accueil");
    for (const view of ["projects", "todos", "notes", "playbooks", "settings", "shared", "map"]) { await go(`&view=${view}`); await check(view); }
    await go("&session=demo-atlas-checkout"); await check("fil", { scroll: false });
    await go("&view=projects"); await page.locator(".content").getByText("Atlas").first().click(); await check("projet");
    await go("&view=settings"); await page.locator(".content button").filter({ hasText: "Apparence" }).first().click(); await check("reglages-apparence");
    await open("", "fils", () => page.getByRole("button", { name: /^(Fils|Agents)( ·.*)?$/ }));
    // The demo announces a Noyau update: once its status lands, the label reads « Espace · Noyau x disponible ».
    await open("", "espace", () => page.getByRole("button", { name: /^Espace( ·.*)?$/ }));
    await go(); await page.locator('.ny-dock [data-tab="space"]').click(); await page.locator(".ny-space").getByRole("button", { name: "Menu" }).click(); await check("menu"); await page.keyboard.press("Escape").catch(() => {});
    await open("", "cloche", () => page.locator(".mobile-home-quick").getByRole("button", { name: /Notifications/ }));
    await open("", "a-traiter", () => page.locator(".mobile-home-quick").getByRole("button", { name: /À traiter/ }));
    await open("", "recherche", () => page.locator(".mobile-home-quick").getByRole("button", { name: /^Rechercher$/ }));
    await open("&session=demo-atlas-checkout", "fil-actions", () => page.getByRole("button", { name: /^Actions du fil$/ }));
    await open("&session=demo-atlas-checkout", "fil-outils", () => page.getByRole("button", { name: /^Plus d['’]outils$/ }));
    expect(report).toEqual([]);
  });
});
