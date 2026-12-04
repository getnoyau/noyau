// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import { auditUi } from "./ui-audit.mjs";
import { mockSignedOutApi, reply } from "./helpers/api-mock.mjs";
import { newContextFor } from "./helpers/devices.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// German (the longest), Spanish on request: main screens audited on desktop and phone, dark and light.
// Only alerts absent in French fail: common defects belong to each screen's own audit.
// LANG_AUDIT=de,es picks the languages; LANG_AUDIT_SHOTS=<folder> keeps one screenshot per screen and the report.
test.use({ serviceWorkers: "block" });
const SHOTS = process.env.LANG_AUDIT_SHOTS || "";
const LANGS = (process.env.LANG_AUDIT || "de").split(",");
const CASES = LANGS.flatMap((lang) => [1280, 390].flatMap((width) => ["noyau", "light"].map((theme) => ({ lang, width, theme }))));
// Same alert whatever the translated text: compare the screen, the alert type and the element.
const shape = (line) => line.replace(/«[^»]*»/g, "«»").replace(/\(.*?\)/g, "").trim();
// Exception: switches keep a 20 px drawing but their hit area is 44 px (::before, design/touch.css).
const IGNORE = [".ny-switch"];
const SETTINGS = ["general", "compte", "accueil", "notifications", "fils", "moteurs", "machine", "aide"];
const ADMIN = ["apercu", "comptes", "securite", "journal", "moteurs", "modules", "exterieur", "stockage"];

async function open(browser, { lang, width, theme }, { demo = true } = {}) {
  const phone = width < 760;
  const context = await newContextFor(browser, width, { locale: lang });
  const page = await context.newPage();
  await seedStorage(page, { lang, theme, demoTheme: theme, demo, tourSeen: true });
  return { context, page, touchMin: phone ? 40 : 36 };
}

async function check(page, item, name, scope, touchMin, report) {
  await waitForAnimations(page);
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
    await mockSignedOutApi(login.page, { respond: (path) => (path === "/api/auth/session" ? reply(401, {}) : undefined) });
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
  test(`${item.lang} ${item.width} px ${item.theme}: nothing breaks more than in French`, async ({ browser }) => {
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
