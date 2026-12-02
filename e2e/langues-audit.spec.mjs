// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import { auditUi } from "./ui-audit.mjs";

// Allemand (le plus long), espagnol sur demande : écrans principaux audités au bureau et au téléphone, sombre et clair.
// Seules les alertes absentes en français échouent : les défauts communs relèvent de l'audit de chaque écran.
// LANG_AUDIT=de,es choisit les langues ; LANG_AUDIT_SHOTS=<dossier> garde une capture par écran et le rapport.
test.use({ serviceWorkers: "block" });
const SHOTS = process.env.LANG_AUDIT_SHOTS || "";
const LANGS = (process.env.LANG_AUDIT || "de").split(",");
const CASES = LANGS.flatMap((lang) => [1280, 390].flatMap((width) => ["noyau", "light"].map((theme) => ({ lang, width, theme }))));
// Même alerte quel que soit le texte traduit : on compare l'écran, le type d'alerte et l'élément.
const shape = (line) => line.replace(/«[^»]*»/g, "«»").replace(/\(.*?\)/g, "").trim();
// Exception : les interrupteurs gardent un dessin de 20 px mais leur zone sensible fait 44 px (::before, design/touch.css).
const IGNORE = [".ny-switch"];
const SETTINGS = ["general", "compte", "accueil", "notifications", "fils", "moteurs", "machine", "aide"];
const ADMIN = ["apercu", "comptes", "securite", "journal", "moteurs", "modules", "exterieur", "stockage"];

async function open(browser, { lang, width, theme }, { demo = true } = {}) {
  const phone = width < 760;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, locale: lang, serviceWorkers: "block" });
  const page = await context.newPage();
  await page.addInitScript(({ lang, theme, demo }) => {
    localStorage.setItem("noyau:lang", lang); localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme);
    if (demo) localStorage.setItem("noyau:demo", "1");
    sessionStorage.setItem("noyau:demo-tour-seen", "1");
  }, { lang, theme, demo });
  return { context, page, touchMin: phone ? 40 : 36 };
}

async function check(page, item, name, scope, touchMin, report) {
  await page.waitForTimeout(400);
  if (SHOTS) {
    fs.mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/${item.lang}-${item.width}-${item.theme === "light" ? "clair" : "sombre"}-${name}.png` });
  }
  report.push(...(await auditUi(page, { scope, touchMin, ignore: IGNORE })).map((line) => `${name} · ${line}`));
}

async function audit(browser, item) {
    const report = [];
    const { context, page, touchMin } = await open(browser, item);
    await page.goto("/?demo=1");
    await page.locator(".app-shell").waitFor({ timeout: 150000 });
    await check(page, item, "accueil", null, touchMin, report);
    await page.goto("/?demo=1&session=demo-atlas-checkout");
    await page.locator(".app-shell").waitFor({ timeout: 60000 });
    // The PR chip lands after the git state request; audit both languages with it, not one with and one without.
    await expect(page.locator(".terminal-identity .ny-pr-chip").first()).toBeVisible({ timeout: 30000 });
    await check(page, item, "conversation", null, touchMin, report);
    for (const section of SETTINGS) {
      await page.goto(`/?demo=1&view=settings&section=${section}`);
      await page.locator(".app-shell").waitFor({ timeout: 60000 });
      await check(page, item, `reglages-${section}`, null, touchMin, report);
    }
    await page.goto("/?demo=1&view=admin");
    await page.locator(".ny-admin").waitFor({ timeout: 60000 });
    for (const section of ADMIN) {
      await page.evaluate((id) => window.dispatchEvent(new CustomEvent("noyau:admin-section", { detail: id })), section);
      await expect(page.locator(`#reglages-${section}`)).toBeVisible();
      await expect(page.locator(`#reglages-${section} .nysk`)).toHaveCount(0, { timeout: 8000 });
      await check(page, item, `admin-${section}`, `#reglages-${section}`, touchMin, report);
    }
    await context.close();

    const login = await open(browser, item, { demo: false });
    await login.page.route("**/api/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/auth/session") return route.fulfill({ status: 401, contentType: "application/json", body: "{}" });
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(path === "/api/auth/profiles" ? { profiles: [], picker: false, signup: "closed", setupNeeded: false } : {}) });
    });
    await login.page.goto("/");
    await login.page.locator(".nyauth-card").waitFor({ timeout: 60000 });
    await check(login.page, item, "connexion", null, touchMin, report);
    await login.page.locator(".nyauth-lang button").first().click();
    await check(login.page, item, "connexion-langues", null, touchMin, report);
    await login.context.close();
    if (SHOTS) fs.writeFileSync(`${SHOTS}/${item.lang}-${item.width}-${item.theme}.json`, JSON.stringify(report, null, 1));
    return report;
}

for (const item of CASES) {
  test(`${item.lang} ${item.width} px ${item.theme} : rien ne casse de plus qu'en français`, async ({ browser }) => {
    test.setTimeout(400000);
    const french = (await audit(browser, { ...item, lang: "fr" })).map(shape);
    const extra = (await audit(browser, item)).filter((line) => {
      const index = french.indexOf(shape(line));
      if (index < 0) return true;
      french.splice(index, 1);
      return false;
    });
    expect(extra).toEqual([]);
  });
}
