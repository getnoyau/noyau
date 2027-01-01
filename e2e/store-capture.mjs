// SPDX-License-Identifier: AGPL-3.0-only
import { waitForAnimations } from "./helpers/settle.mjs";
import { test, expect } from "@playwright/test";

// App Store and Play listing screenshots, native app simulated in demo: STORE_CAPTURE=<dossier> npx playwright test store-capture --workers=1
const dir = process.env.STORE_CAPTURE;
test.skip(!dir, "captures only on demand");
test.setTimeout(120000);

// Required sizes: iPhone 6.9" (1320×2868), 6.5" (1242×2688), iPad 13" (2064×2752), Play phone (1080×2160, ratio ≤ 2:1).
const devices = [
  { name: "iphone-6.9", width: 440, height: 956, scale: 3, mobile: true },
  { name: "iphone-6.5", width: 414, height: 896, scale: 3, mobile: true },
  { name: "ipad-13", width: 1032, height: 1376, scale: 2, mobile: false },
  { name: "play-phone", width: 360, height: 720, scale: 3, mobile: true },
];
const only = (process.env.STORE_CAPTURE_DEVICES || "").split(",").filter(Boolean);
const langs = (process.env.STORE_CAPTURE_LANGS || "fr,en").split(",");
const locales = { fr: "fr-FR", en: "en-US", es: "es-ES", de: "de-DE" };

for (const device of devices.filter((item) => !only.length || only.includes(item.name))) for (const lang of langs) test.describe(`${device.name} ${lang}`, () => {
  test.use({ serviceWorkers: "block", locale: locales[lang], viewport: { width: device.width, height: device.height }, deviceScaleFactor: device.scale, hasTouch: true, isMobile: device.mobile });
  test(`store ${device.name} ${lang}`, async ({ page }) => {
    await page.addInitScript(() => {
      window.CapacitorCustomPlatform = { name: "ios", plugins: {} };
      // Bonjour answers with one computer, as on a home Wi-Fi (a browser cannot browse mDNS).
      window.Capacitor = { PluginHeaders: [{ name: "NoyauPairing", methods: [{ name: "browse", rtype: "promise" }] }], nativePromise: async () => ({ servers: [{ id: "a1b2c3d4e5f6", name: "MacBook Pro", host: "192.168.1.8", port: 4243 }] }) };
    });
    // Embedded UI (localhost origin), like the app installed from the store.
    const base = test.info().project.use.baseURL.replace("127.0.0.1", "localhost");
    const shot = async (name) => {
      await page.addStyleTag({ content: ".native-demo-bar { display: none !important; }" }).catch(() => {});
      await waitForAnimations(page);
      await page.screenshot({ path: `${dir}/${device.name}-${lang}-${name}.png` });
    };
    await page.goto(`${base}/`);
    await expect(page.locator(".native-computers__row").first()).toBeVisible();
    await shot("5-connexion");
    await page.evaluate(() => localStorage.setItem("noyau:demo", "1"));
    await page.goto(`${base}/`);
    await expect(page.locator(".content")).toBeVisible();
    await shot("1-accueil");
    await page.goto(`${base}/?session=demo-atlas-checkout`);
    await expect(page.locator(".agent-chat-compose").first()).toBeVisible();
    await shot("2-fil");
    await page.goto(`${base}/?view=projects`);
    await shot("3-projets");
    // Tasks: the Kanban of all tasks with its cards, rather than the folder list.
    await page.goto(`${base}/?view=todos`);
    await page.getByRole("button", { name: /^(All tasks|Toutes les tâches|Todas las tareas|Alle Aufgaben)/ }).first().click();
    await waitForAnimations(page);
    await shot("4-taches");
  });
});

// Subscription screen screenshot for the in-app purchase review (STORE_CAPTURE_SUBSCRIPTION=1, server started with VITE_NOYAU_HOME=1 VITE_NOYAU_STORE=1).
test.describe("subscription review", () => {
  test.skip(process.env.STORE_CAPTURE_SUBSCRIPTION !== "1", "store build server required");
  for (const lang of langs) test(`store subscription ${lang}`, async ({ browser }) => {
    const context = await browser.newContext({ serviceWorkers: "block", locale: locales[lang], viewport: { width: 440, height: 956 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    const prices = lang === "en" ? ["€7.50", "€75.00"] : ["7,50 €", "75,00 €"]; // App Store review needs only the English screen; French serves as a check.
    await page.addInitScript((list) => {
      localStorage.setItem("noyau:home-token", "review-capture");
      window.CapacitorCustomPlatform = { name: "ios", plugins: {} };
      // Simulated native StoreKit bridge: only getProducts is answered, with the store's localized prices.
      window.Capacitor = { PluginHeaders: [{ name: "NoyauBilling", methods: [{ name: "getProducts", rtype: "promise" }] }], nativePromise: async () => ({ available: true, products: [{ id: "com.getnoyau.app.home.monthly", price: list[0] }, { id: "com.getnoyau.app.home.yearly", price: list[1] }] }) };
    }, prices);
    await page.route("https://relay.getnoyau.com/**", (route) => route.fulfill({ json: { email: "review@getnoyau.com", subscription: { active: false }, instances: [] } }));
    await page.goto(test.info().project.use.baseURL.replace("127.0.0.1", "localhost") + "/");
    await page.getByRole("button", { name: /Noyau Connect/ }).first().click();
    await expect(page.locator(".nhf-plans button").first()).toBeVisible();
    await waitForAnimations(page);
    await page.screenshot({ path: `${dir}/subscription-${lang}.png` });
    await context.close();
  });
});
