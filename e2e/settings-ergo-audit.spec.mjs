// SPDX-License-Identifier: AGPL-3.0-only
import { waitForAnimations } from "./helpers/settle.mjs";
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// Settings and Administration ergonomics audit: every section, desktop and phone, dark and light, FR and EN.
test.use({ serviceWorkers: "block" });
test.describe.configure({ timeout: 240_000 });

const SETTINGS = ["general", "aide", "accueil", "apparence", "notifications", "moteurs", "agents", "skills", "fils", "workers", "automations", "api", "passerelle", "runners", "appareil", "compte", "administration", "machine"];
const CASES = [
  { width: 1280, theme: "noyau", lang: "fr" },
  { width: 1280, theme: "light", lang: "en" },
  { width: 390, theme: "noyau", lang: "en" },
  { width: 390, theme: "light", lang: "fr" },
];
// Switches draw 20 px but their touch area is 44 px (::before, design/touch.css).
const IGNORE = [".ny-switch"];
const phone = (width) => width < 760;
const scopeOf = (width, id) => (phone(width) ? ".ny-m-settings-page" : `#reglages-${id}`);

async function demoPage(browser, { width, theme, lang }) {
  const context = await browser.newContext({ viewport: { width, height: phone(width) ? 844 : 900 }, isMobile: phone(width), hasTouch: phone(width), locale: lang === "en" ? "en-US" : "fr-FR", serviceWorkers: "block" });
  await context.addInitScript(({ theme, lang }) => {
    localStorage.setItem("noyau:lang", lang); localStorage.setItem("noyau:demo", "1");
    localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme);
  }, { theme, lang });
  return { context, page: await context.newPage() };
}

for (const item of CASES) {
  test(`settings ${item.width} px, ${item.theme}, ${item.lang}: every section passes the audit`, async ({ browser }) => {
    const { context, page } = await demoPage(browser, item);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const report = [];
    for (const id of SETTINGS) {
      await page.goto(`/?demo=1&view=settings&section=${id}`);
      await expect(page.locator(phone(item.width) ? ".ny-m-settings-page" : `#reglages-${id}`)).toBeVisible({ timeout: 15_000 });
      await expect(page.locator(`${scopeOf(item.width, id)} .nysk`)).toHaveCount(0, { timeout: 8000 });
      await waitForAnimations(page);
      const issues = await auditUi(page, { scope: scopeOf(item.width, id), touchMin: phone(item.width) ? 40 : 36, ignore: IGNORE });
      report.push(...issues.map((line) => `${id} · ${line}`));
    }
    expect(report).toEqual([]);
    expect(errors).toEqual([]);
    await context.close();
  });
}

for (const width of [1280, 390]) {
  test(`settings ${width} px: open menus stay anchored and on screen`, async ({ browser }) => {
    const { context, page } = await demoPage(browser, { width, theme: "light", lang: "en" });
    for (const id of ["general", "fils", "compte"]) {
      await page.goto(`/?demo=1&view=settings&section=${id}`);
      const scope = scopeOf(width, id);
      const trigger = page.locator(`${scope} .ny-menu-select-trigger`).first();
      await trigger.click();
      const list = page.locator(".ny-menu-select-list").first();
      await expect(list).toBeVisible();
      const box = await list.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(await auditUi(page, { scope: ".ny-menu-select-list", touchMin: phone(width) ? 40 : 36, ignore: IGNORE })).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(list).toBeHidden();
    }
    await context.close();
  });
}

for (const width of [1280, 390]) {
  test(`agent behaviour ${width} px: forced compaction is off by default, its switch stays on the title line once the threshold shows`, async ({ browser }) => {
    const { context, page } = await demoPage(browser, { width, theme: "noyau", lang: "en" });
    await page.goto("/?demo=1&view=settings&section=agents");
    const row = page.locator("#reglages-agents article.setting-compact");
    const toggle = row.getByRole("switch", { name: "Forced compaction by Noyau" });
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect(row.getByRole("spinbutton")).toHaveCount(0);
    await toggle.click();
    const field = row.getByRole("spinbutton", { name: "Threshold in thousands of tokens" });
    await expect(field).toHaveValue("200");
    const title = await row.locator("strong").boundingBox();
    const knob = await toggle.boundingBox();
    expect(Math.abs((knob.y + knob.height / 2) - (title.y + title.height / 2))).toBeLessThan(6);
    expect((await field.boundingBox()).height).toBeGreaterThanOrEqual(phone(width) ? 40 : 32);
    // An out-of-range threshold falls back to the saved value.
    await field.fill("5");
    await field.press("Enter");
    await expect(field).toHaveValue("200");
    expect(await auditUi(page, { scope: "#reglages-agents", touchMin: phone(width) ? 40 : 36, ignore: IGNORE })).toEqual([]);
    await context.close();
  });
}

test("agent behaviour: rows hold their place while loading and say when a setting failed to load", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "en-US", serviceWorkers: "block" });
  await seedStorage(context, { lang: "en" });
  const page = await context.newPage();
  const profile = { id: "owner", name: "Test", theme: "light", primary: true, hasPassword: true };
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/config/terse-replies") { await gate; return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Settings unavailable" }) }); }
    const body = path === "/api/auth/session" ? { authenticated: true, profile }
      : path === "/api/profiles" ? { profiles: [profile], activeProfileId: profile.id }
      : path === "/api/sessions" ? { sessions: [], quotas: {}, assistants: {} }
      : path === "/api/projects" ? { projects: [] }
      : path === "/api/config/core-agent" ? { enabled: true, admin: true, agent: null }
      : path === "/api/config/context-compact" ? { enabled: false, thresholdTokens: 200000, admin: true } : {};
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?view=settings&section=agents");
  const section = page.locator("#reglages-agents");
  await expect(section.locator("article[aria-busy=true]")).toHaveCount(1);
  await expect(section.locator("article[aria-busy=true]")).toContainText("Short agent replies");
  expect(await auditUi(page, { scope: "#reglages-agents", ignore: IGNORE })).toEqual([]);
  release();
  await expect(section.getByRole("alert")).toContainText("Settings unavailable");
  await expect(section.locator("article").filter({ hasText: "Short agent replies" }).getByRole("switch")).toHaveCount(0);
  await context.close();
});

test.describe("real server", () => {
  test.describe.configure({ mode: "serial" });
  let noyau;
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n" });
  });
  test.afterAll(async () => { await noyau?.stop(); });

  const ADMIN = ["apercu", "comptes", "securite", "journal", "moteurs", "modules", "exterieur", "stockage", "mise-a-jour"];
  for (const item of [{ width: 1280, theme: "noyau", lang: "en" }, { width: 1280, theme: "light", lang: "fr" }, { width: 390, theme: "light", lang: "en" }, { width: 390, theme: "noyau", lang: "fr" }]) {
    test(`administration ${item.width} px, ${item.theme}, ${item.lang}: real accounts, shares and log pass the audit`, async ({ browser }) => {
      const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: item.width, height: phone(item.width) ? 844 : 900 }, isMobile: phone(item.width), hasTouch: phone(item.width), serviceWorkers: "block" });
      await noyau.login(context);
      await context.addInitScript(({ theme, lang }) => { localStorage.setItem("noyau:lang", lang); localStorage.setItem("noyau:theme", theme); }, item);
      // Real data: a second account with a long name, so rows, the log and the overview have something to show.
      const users = await noyau.api(context, "GET", "/api/admin/users");
      if (!users.users.some((user) => user.name === "Maximilienne-Alexandra")) await noyau.api(context, "POST", "/api/admin/users", { name: "Maximilienne-Alexandra" });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const report = [];
      for (const id of ADMIN) {
        await page.goto(`${noyau.url}/?view=admin&section=${id}`);
        const scope = phone(item.width) ? ".ny-m-settings-page" : `#reglages-${id}`;
        await expect(page.locator(scope)).toBeVisible({ timeout: 30_000 });
        await expect(page.locator(`${scope} .nysk`)).toHaveCount(0, { timeout: 15_000 });
        await waitForAnimations(page);
        if (id === "comptes") await expect(page.locator(scope)).toContainText("Maximilienne-Alexandra");
        const issues = await auditUi(page, { scope, touchMin: phone(item.width) ? 40 : 36, ignore: IGNORE });
        report.push(...issues.map((line) => `${id} · ${line}`));
      }
      expect(report).toEqual([]);
      expect(errors).toEqual([]);
      await context.close();
    });
  }

  test("security: the failures filter is a switch and attempts are translated", async ({ browser }) => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
    await noyau.login(context);
    await seedStorage(context, { lang: "en" });
    const page = await context.newPage();
    // One refused sign-in, so the list is not empty.
    await page.goto(`${noyau.url}/version.json`);
    await page.evaluate(() => fetch("/api/auth", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: "wrong-token" }) }));
    await page.goto(`${noyau.url}/?view=admin&section=securite`);
    const filter = page.locator("#reglages-securite").getByRole("switch", { name: "Failures only" });
    await expect(filter).toHaveAttribute("aria-checked", "true");
    await expect(page.locator("#reglages-securite input[type=checkbox]")).toHaveCount(0);
    await filter.click();
    await expect(filter).toHaveAttribute("aria-checked", "false");
    await expect(page.locator("#reglages-securite .nyadm-attempts")).not.toContainText(/Refusée|Réussie|Bloquée/);
    await context.close();
  });
});

for (const width of [1280, 390]) {
  test(`accounts and engines ${width} px: short help, details behind an on-screen tip`, async ({ browser }) => {
    const { context, page } = await demoPage(browser, { width, theme: "light", lang: "en" });
    await page.goto("/?demo=1&view=settings&section=moteurs");
    const card = page.locator("#abonnements");
    await expect(card.getByText("Switch at the quota limit")).toBeVisible({ timeout: 15_000 });
    await expect(card.getByText("To another available account or engine.")).toBeVisible();
    await expect(card.getByRole("radio")).toHaveCount(3);
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await card.getByRole("button", { name: "Details" }).first().click();
    const tip = page.getByRole("tooltip");
    await expect(tip).toContainText("never switches to an account or engine");
    await expect(tip).toBeVisible();
    const box = await tip.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    await page.keyboard.press("Escape");
    await expect(tip).toHaveCount(0);
    await card.getByRole("button", { name: "Terms of use" }).click();
    await expect(page.getByRole("tooltip")).toContainText("Anthropic");
    await card.getByText("To another available account or engine.").click();
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await context.close();
  });
}
