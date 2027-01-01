// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { PLAY_STORE } from "../apps/site/constants.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { HOME_COPY } from "../apps/site/home-copy.mjs";
import { SCENES_COPY } from "../apps/site/scenes-copy.mjs";
import fs from "node:fs";
import { onPageError } from "./helpers/page-errors.mjs";

const registry = JSON.parse(fs.readFileSync(new URL("../apps/site/plugins-registry.json", import.meta.url), "utf8"));

// getnoyau.com site (scripts/build-site.mjs): SITE_URL=http://127.0.0.1:<port> of a static server on dist-site.
const site = process.env.SITE_URL;
test.skip(!site, "SITE_URL missing: no static site to test");

// .sr: text reserved for screen readers, deliberately clipped to 1 px.
const audit = (page, scope) => auditUi(page, { scope, ignore: [".sr"] });

// Expected title: exact text, regex, or null (title only needs to be non-empty).
// One page per template; the other languages by their home page.
const pages = [
  ["accueil en", "/", HOME_COPY.en.hero.title],
  ["accueil fr", "/fr/", HOME_COPY.fr.hero.title],
  ["particuliers fr", "/fr/particuliers/", /vieux PC/],
  ["tarifs fr", "/fr/tarifs/", /^Libre et gratuit\. Payez seulement/],
  ["fonctions en", "/features/", null],
  ["fonction comptes fr", "/fr/fonctions/comptes-memoire/", null],
  ["télécharger fr", "/fr/telecharger/", null],
  ["app mobile en", "/mobile/", null],
  ["journal fr", "/fr/nouveautes/", null],
  ["doc installer fr", "/fr/docs/install/", "Installer Noyau"],
  ["plugins en", "/plugins/", null],
  ["faq en", "/faq/", "Frequently asked questions"],
  ["comparer t3-code fr", "/fr/comparer/t3-code/", "Noyau vs T3 Code"],
  ["cas usage tel fr", "/fr/cas-usage/piloter-agents-telephone/", null],
];
for (const lang of ["es", "de", "it", "pt", "nl", "pl", "ja", "ko", "zh"]) pages.push([`home ${lang}`, `/${lang}/`, null]);

for (const [label, viewport] of [["bureau", { width: 1280, height: 800 }], ["téléphone", { width: 390, height: 844 }]]) {
  for (const [name, url, title] of pages) {
    test(`${name}, ${label}`, async ({ page }) => {
      const errors = [];
      onPageError(page, (error) => errors.push(String(error)));
      page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
      await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
      await page.setViewportSize(viewport);
      await page.goto(`${site}${url}`);
      if (title) await expect(page.locator("h1")).toHaveText(title);
      else await expect(page.locator("h1")).not.toBeEmpty();
      expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(10, 13, 12)");
      expect(await audit(page, "body")).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const install = page.locator(".install-box");
      const windowsTab = install.locator('[role=tab][data-cmd*="install.ps1"]');
      if (await windowsTab.count()) {
        await windowsTab.click();
        await expect(install.locator("code")).toContainText("install.ps1");
      }
      if (label === "téléphone") {
        await expect(page.locator(".links")).toBeHidden();
        const sections = page.locator(".doc-mobile");
        if (await sections.count()) {
          await sections.locator("summary").click();
          expect(await audit(page, ".doc-mobile")).toEqual([]);
          await sections.locator("summary").click();
        }
        await page.locator(".menu summary").click();
        await expect(page.locator(".menu nav a").first()).toBeVisible();
        expect(await audit(page, ".menu nav")).toEqual([]);
        // The open menu stays inside the screen width: buttons and languages included, no sideways scroll.
        expect(await page.evaluate(() => {
          const sheet = document.querySelector(".menu-sheet");
          const outside = [...sheet.querySelectorAll("a, button")].filter((el) => { const r = el.getBoundingClientRect(); return r.width && (r.left < 0 || r.right > innerWidth + 0.5); });
          return { sheet: sheet.scrollWidth <= sheet.clientWidth, page: document.documentElement.scrollWidth <= innerWidth, outside: outside.map((el) => el.textContent.trim()) };
        })).toEqual({ sheet: true, page: true, outside: [] });
      }
      expect(errors).toEqual([]);
    });
  }
}

for (const [label, viewport] of [["desktop", { width: 1280, height: 800 }], ["phone", { width: 390, height: 844 }]]) {
  test(`plugins: signed registry cards, type filter without script, detail section, ${label}`, async ({ page }, info) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`${site}/plugins/`);
    const cards = page.locator("#catalog .plug-card");
    await expect(cards).toHaveCount(registry.plugins.length);
    for (const plugin of registry.plugins) await expect(page.locator(`#catalog .plug-card[href="#plugin-${plugin.id}"]`)).toContainText(plugin.version);
    await expect(cards.first()).toContainText("Signed");
    const tool = registry.plugins.filter((plugin) => plugin.types.includes("tool")).length;
    await page.locator('.plug-filters label').filter({ hasText: "Agent tool" }).click();
    await expect(page.locator("#catalog .plug-card:visible")).toHaveCount(tool);
    await page.locator('.plug-filters label').filter({ hasText: "All" }).click();
    await expect(page.locator("#catalog .plug-card:visible")).toHaveCount(registry.plugins.length);
    const first = registry.plugins.find((plugin) => plugin.id === "noyau-calendar") || registry.plugins[0];
    await page.locator(`.plug-card[href="#plugin-${first.id}"]`).click();
    const detail = page.locator(`#plugin-${first.id}`);
    await expect(detail).toBeInViewport();
    await expect(detail).toContainText(first.commit.slice(0, 12));
    await expect(detail.locator(".plug-perms li")).toHaveCount(first.permissions.length);
    await expect(page.locator("#build .plug-card")).not.toHaveCount(0);
    await expect(page.locator("#build a.btn.primary")).toHaveAttribute("href", /plugins-guide/);
    expect(await audit(page, "main")).toEqual([]);
    await page.goto(`${site}/plugins/`);
    await page.screenshot({ path: info.outputPath(`site-plugins-${label}.png`), fullPage: true });
  });
}

test("theme toggle, remembered from page to page", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(`${site}/`);
  await page.locator("header .tools > button.theme").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.goto(`${site}/pricing/`);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(246, 247, 244)");
});

test("language selector to the equivalent page, header and footer", async ({ page }) => {
  await page.goto(`${site}/pricing/`);
  await page.locator("details.langs summary").click();
  expect(await audit(page, ".langs-list")).toEqual([]);
  await page.locator(".langs-list a[hreflang=fr]").click();
  await expect(page).toHaveURL(`${site}/fr/tarifs/`);
  await page.locator("footer .foot-langs a[hreflang=de]").click();
  await expect(page).toHaveURL(`${site}/de/preise/`);
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
  await page.locator("footer .foot-langs a[hreflang=pt-BR]").click();
  await expect(page).toHaveURL(`${site}/pt/precos/`);
  await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
  await page.locator("footer .foot-langs a[hreflang=zh-CN]").click();
  await expect(page).toHaveURL(`${site}/zh/pricing/`);
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await expect(page.locator(".nav-demo")).toHaveAttribute("href", /lang=en$/);
});

test("download: detected system, a single panel, tabs", async ({ browser }) => {
  const context = await browser.newContext({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130 Safari/537.36" });
  const page = await context.newPage();
  await page.goto(`${site}/download/`);
  await expect(page.locator(".dl-card.is-detected")).toHaveAttribute("data-os", "windows");
  await page.locator(".dev-install > summary").click();
  await expect(page.locator(".os-tab[data-os=windows] .detected")).toBeVisible();
  await expect(page.locator(".os:visible")).toHaveCount(1);
  await expect(page.locator(".os[data-os=windows]")).toBeVisible();
  await page.locator(".os-tab[data-os=docker]").click();
  await expect(page.locator(".os[data-os=docker]")).toBeVisible();
  await expect(page).toHaveURL(/#docker$/);
  // docker run and Compose are alternatives: one copy button each, never both in one block.
  const docker = page.locator(".os[data-os=docker]");
  await expect(docker.locator(".code-card")).toHaveCount(2);
  await expect(docker.locator("#cmd-docker")).toContainText("docker run");
  await expect(docker.locator("#cmd-docker")).not.toContainText("compose");
  await expect(docker.locator("#cmd-docker-alt")).toContainText("docker compose up -d");
  await context.close();
});

test("docs: local search, keyboard navigation, table of contents and neighboring pages", async ({ page }) => {
  const external = [];
  page.on("request", (request) => { if (!request.url().startsWith(site)) external.push(request.url()); });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${site}/docs/install/`);
  await expect(page.locator(".doc-side a[aria-current=page]")).toHaveText("Install Noyau");
  await expect(page.locator(".doc-toc a").first()).toHaveAttribute("href", /^#/);
  await expect(page.locator(".pager .next")).toHaveAttribute("href", "/docs/first-run/");
  await page.keyboard.press("/");
  await page.keyboard.type("backup restore");
  const results = page.locator(".doc-side .results a");
  await expect(results.first()).toBeVisible();
  expect(await audit(page, ".doc-side .results")).toEqual([]);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/docs\//);
  expect(external).toEqual([]);
});

test("changelog: dated periods, readable sentences", async ({ page }) => {
  await page.goto(`${site}/changelog/`);
  expect(await page.locator(".release").count()).toBeGreaterThan(5);
  await expect(page.locator(".release").first().locator("time").first()).toBeVisible();
  await expect(page.locator("main")).not.toContainText(/\b(feat|fix|chore)\(/);
});

test("pricing: Noyau Connect marked coming soon, waiting list through the contact form, expandable FAQ", async ({ page }) => {
  await page.goto(`${site}/fr/tarifs/`);
  const maison = page.locator(".plan").filter({ hasText: "Noyau Connect" });
  await expect(maison).toContainText("Bientôt");
  await expect(maison).toContainText("7,50");
  await expect(maison.locator("a.btn")).toHaveAttribute("href", "/fr/contact/?topic=waitlist");
  const first = page.locator(".faq details").first();
  await first.locator("summary").click();
  await expect(first.locator("p")).toBeVisible();
});

test("SEO: canonical, hreflang, share image, sitemap, robots, llms and JSON-LD", async ({ page, request }) => {
  await page.goto(`${site}/fr/particuliers/`);
  await expect(page.locator("link[rel=canonical]")).toHaveAttribute("href", "https://getnoyau.com/fr/particuliers/");
  await expect(page.locator("link[hreflang=en]")).toHaveAttribute("href", "https://getnoyau.com/personal/");
  await expect(page.locator("meta[property='og:image:alt']")).toHaveAttribute("content", /Noyau/);
  await expect(page.locator("meta[name='twitter:title']")).toHaveAttribute("content", /Noyau/);
  const og = await page.locator("meta[property='og:image']").getAttribute("content");
  expect((await request.get(`${site}${new URL(og).pathname}`)).ok()).toBe(true);
  const homeGraph = JSON.parse(await page.locator('script[type="application/ld+json"]').first().textContent());
  expect(homeGraph["@graph"].some((n) => n["@type"] === "SoftwareApplication")).toBe(true);
  expect(homeGraph["@graph"].some((n) => n["@type"] === "BreadcrumbList")).toBe(true);

  await page.goto(`${site}/pricing/`);
  const pricingGraph = JSON.parse(await page.locator('script[type="application/ld+json"]').first().textContent());
  expect(pricingGraph["@graph"].some((n) => n["@type"] === "FAQPage" && n.mainEntity.length >= 6)).toBe(true);

  await page.goto(`${site}/download/`);
  const dlGraph = JSON.parse(await page.locator('script[type="application/ld+json"]').first().textContent());
  expect(dlGraph["@graph"].some((n) => n["@type"] === "HowTo" && n.step.length >= 3)).toBe(true);

  await page.goto(`${site}/docs/faq/`);
  const faqDocGraph = JSON.parse(await page.locator('script[type="application/ld+json"]').first().textContent());
  expect(faqDocGraph["@graph"].some((n) => n["@type"] === "FAQPage" && n.mainEntity.length >= 10)).toBe(true);

  const sitemap = await (await request.get(`${site}/sitemap.xml`)).text();
  await page.goto(`${site}/es/funciones/`);
  for (const lang of ["en", "fr", "de", "it", "pt-BR", "nl", "pl", "ja", "ko", "zh-CN", "x-default"]) await expect(page.locator(`link[hreflang="${lang}"]`)).toHaveCount(1);
  for (const url of ["/", "/fr/", "/es/", "/de/", "/personal/", "/fr/particuliers/", "/pricing/", "/fr/tarifs/", "/docs/install/", "/fr/nouveautes/", "/compare/", "/compare/open-webui/", "/compare/timon/", "/zh/compare/timon/", "/fr/comparer/t3-code/", "/use-cases/", "/fr/cas-usage/piloter-agents-telephone/", "/it/", "/pt/precos/", "/ja/compare/open-webui/", "/zh/use-cases/control-agents-from-phone/", "/pl/zastosowania/sterowanie-agentami-z-telefonu/"]) expect(sitemap).toContain(`<loc>https://getnoyau.com${url}</loc>`);

  for (const url of ["/compare/timon/", "/de/vergleich/timon/", "/ko/compare/timon/"]) {
    await page.goto(`${site}${url}`);
    for (const lang of ["en", "fr", "es", "de", "it", "pt-BR", "nl", "pl", "ja", "ko", "zh-CN", "x-default"]) await expect(page.locator(`link[hreflang="${lang}"]`)).toHaveCount(1);
    const timonGraph = JSON.parse(await page.locator('script[type="application/ld+json"]').first().textContent());
    expect(timonGraph["@graph"].some((n) => n["@type"] === "TechArticle")).toBe(true);
    expect(timonGraph["@graph"].some((n) => n["@type"] === "FAQPage" && n.mainEntity.length >= 3)).toBe(true);
  }
  await page.goto(`${site}/compare/`);
  await expect(page.locator('a.link-card[href="/compare/timon/"]')).toHaveCount(1);

  await page.goto(`${site}/compare/open-webui/`);
  const cmpGraph = JSON.parse(await page.locator('script[type="application/ld+json"]').first().textContent());
  expect(cmpGraph["@graph"].some((n) => n["@type"] === "TechArticle")).toBe(true);
  expect(cmpGraph["@graph"].some((n) => n["@type"] === "FAQPage" && n.mainEntity.length >= 2)).toBe(true);

  const robots = await (await request.get(`${site}/robots.txt`)).text();
  expect(robots).toContain("Sitemap: https://getnoyau.com/sitemap.xml");
  for (const bot of ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-SearchBot", "PerplexityBot", "Google-Extended", "Applebot-Extended", "Bingbot"]) expect(robots).toContain(`User-agent: ${bot}`);

  const llms = await (await request.get(`${site}/llms.txt`)).text();
  expect(llms).toContain("# Noyau");
  expect(llms).toContain("https://getnoyau.com/llms-full.txt");
  const llmsFull = await (await request.get(`${site}/llms-full.txt`)).text();
  expect(llmsFull.length).toBeGreaterThan(10000);
  expect(llmsFull).toContain("Source: https://getnoyau.com/docs/why-noyau/");
});

test("privacy policy, without the internal instruction", async ({ page }) => {
  await page.goto(`${site}/privacy/`);
  await expect(page.locator("h1")).toContainText("Privacy policy");
  await expect(page.locator("main")).toContainText("The Noyau software (free, self-hosted)");
  await expect(page.locator("main")).not.toContainText("À publier sur");
  expect(await audit(page, "main")).toEqual([]);
});

test("page introuvable", async ({ page }) => {
  const response = await page.goto(`${site}/nope/`);
  expect(response.status()).toBe(404);
  await expect(page.locator("a.btn").first()).toBeVisible();
});

// Homepage scenes: drawn on a canvas from one clock, one per tab, advancing on their own until paused.
const SCENES_FR = SCENES_COPY.fr;
const tab = (page, key) => page.getByRole("tab", { name: SCENES_FR.tabs[key], exact: true });
const shownLine = (page) => page.locator(".sc-line").evaluateAll((lines) => lines.find((line) => line.style.visibility === "visible")?.textContent || "");
// Share of the stage that is not the same colour as its first pixel: a blank canvas gives 0.
const drawnShare = (page) => page.locator(".sc-canvas").evaluate((canvas) => {
  const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
  let drawn = 0;
  for (let i = 3; i < data.length; i += 400) if (data[i] > 200) drawn++;
  return drawn / (data.length / 400);
});
test("scenes: tabs, keyboard, pause, seek, double speed and auto-advance on desktop", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto(`${site}/fr/`);
  const box = page.locator(".showcase"), seek = box.locator(".sc-seek"), pause = box.locator(".sc-pause"), speed = box.locator(".sc-speed");
  await expect(box.locator('[role="tab"]')).toHaveCount(10);
  await expect(tab(page, "merge")).toHaveAttribute("aria-selected", "true");
  // The first scene already plays on arrival: its top shows under the hero.
  await expect(box).toHaveClass(/\blive\b/);
  await expect.poll(() => seek.inputValue().then(Number)).toBeGreaterThan(0.5);
  await expect.poll(() => shownLine(page)).toBe(SCENES_FR.says.merge[0]);
  await tab(page, "quota").click();
  await expect(box).toHaveAttribute("data-on", "quota");
  await expect.poll(() => drawnShare(page)).toBeGreaterThan(0.5);
  await page.keyboard.press("ArrowRight");
  await expect(box).toHaveAttribute("data-on", "handoff");
  await expect(tab(page, "handoff")).toBeFocused();
  // Pause holds the clock; a click on the picture resumes.
  await pause.click();
  await expect(pause).toHaveAttribute("aria-pressed", "false");
  await expect(pause).toHaveAttribute("aria-label", SCENES_FR.play);
  const held = await seek.inputValue();
  await page.waitForTimeout(400);
  expect(await seek.inputValue()).toBe(held);
  // Moving the bar shows that moment, forwards or backwards.
  await seek.fill("9");
  expect(await shownLine(page)).toBe(SCENES_FR.says.handoff[2].replaceAll("*", ""));
  await seek.fill("1");
  expect(await shownLine(page)).toBe(SCENES_FR.says.handoff[0].replaceAll("*", ""));
  await speed.click();
  await expect(speed).toHaveText("x2");
  await expect(speed).toHaveAttribute("aria-pressed", "true");
  await box.locator(".sc-stage").click();
  await expect(pause).toHaveAttribute("aria-pressed", "true");
  // Without a click, the next scene comes once the bar is full.
  await expect(box).toHaveAttribute("data-on", "notes", { timeout: 15000 });
});

// Android is on Google Play: the store comes first everywhere, the APK stays as a direct link, iOS stays "coming soon".
test("Google Play: download card, mobile page, hero row, JSON-LD and llms.txt", async ({ browser, request }) => {
  for (const width of [1280, 390]) {
    for (const colorScheme of ["dark", "light"]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme });
      const page = await context.newPage();
      await page.goto(`${site}/download/`);
      const card = page.locator('.dl-card[data-os="mobile"]');
      await expect(card.locator(".btn.primary")).toHaveAttribute("href", PLAY_STORE);
      await expect(card.locator(".btn.primary")).toHaveText("Get it on Google Play");
      expect(await card.locator(".btn.primary").getAttribute("download")).toBeNull();
      const apk = card.locator('a[href$="-android.apk"]');
      if (await apk.count()) { await expect(apk).toHaveText("Direct APK"); await expect(apk).toHaveAttribute("download", ""); }
      await expect(card).toContainText("iOS app coming soon.");
      expect(await audit(page, '.dl-card[data-os="mobile"]')).toEqual([]);
      await card.screenshot({ path: shotPath(`play-download-card-${width}-${colorScheme}.png`) });

      await page.goto(`${site}/mobile/`);
      const stores = page.locator(".stores");
      await expect(stores.locator("a.store.is-live")).toHaveAttribute("href", PLAY_STORE);
      await expect(stores.locator("a.store.is-live .badge")).toHaveText("Available");
      await expect(stores.locator("div.store .badge")).toHaveText("Coming soon");
      expect(await audit(page, ".stores")).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.locator(".band").first().screenshot({ path: shotPath(`play-mobile-stores-${width}-${colorScheme}.png`) });

      await page.goto(`${site}/`);
      const row = page.locator(".home-hero .os-row");
      await expect(row.locator("li")).toHaveCount(5);
      await expect(row.getByRole("link", { name: "Google Play" })).toHaveAttribute("href", PLAY_STORE);
      expect(await audit(page, ".home-hero .os-row")).toEqual([]);
      await row.screenshot({ path: shotPath(`play-hero-row-${width}-${colorScheme}.png`) });
      await context.close();
    }
  }
  const page = await browser.newPage();
  await page.goto(`${site}/mobile/`);
  const graph = JSON.parse(await page.locator('script[type="application/ld+json"]').first().textContent())["@graph"];
  const android = graph.find((n) => n["@type"] === "MobileApplication");
  expect(android).toMatchObject({ operatingSystem: "Android", installUrl: PLAY_STORE });
  await page.close();
  const llms = await (await request.get(`${site}/llms.txt`)).text();
  expect(llms).toContain(PLAY_STORE);
  expect(llms).not.toMatch(/iOS and Android store apps coming soon/);
});

test("legal pages show only the current language", async ({ page }) => {
  await page.goto(`${site}/fr/support/`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Assistance");
  await expect(page.locator(".doc-body")).toContainText("Nous écrire");
  await expect(page.locator(".doc-body")).not.toContainText("Contact us");
  await page.goto(`${site}/privacy/`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Privacy policy");
  await expect(page.locator(".doc-body")).not.toContainText("Données que nous collectons");
  await expect(page.locator(".doc-body")).not.toContainText("Français");
});

test("Linux download card is detected, links to a published package, and the home button downloads it", async ({ browser }) => {
  for (const width of [390, 1280]) {
    for (const colorScheme of ["dark", "light"]) {
      const context = await browser.newContext({ viewport: { width, height: 844 }, colorScheme, userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130 Safari/537.36" });
      const page = await context.newPage();
      await page.goto(`${site}/download/`);
      const card = page.locator(".dl-card.is-detected");
      await expect(card).toHaveAttribute("data-os", "linux");
      const href = await card.locator(".btn.primary").getAttribute("href");
      expect(href).toMatch(/\/releases\/download\/v[\d.]+\/Noyau-[\d.]+-(amd64\.deb|linux-x86_64\.AppImage)$/);
      expect(await audit(page, ".dl-grid")).toEqual([]);
      await page.screenshot({ path: shotPath(`linux-download-${width}-${colorScheme}.png`) });
      await page.goto(`${site}/`);
      const button = page.locator("[data-os-download]").first();
      await expect(button).toHaveAttribute("href", href);
      await expect(button).toContainText("Linux");
      await context.close();
    }
  }
});

// Phones: the main home button names the phone, the live demo stays a tap away.
const PHONES = {
  // Android: the Google Play listing, not a file download.
  android: { ua: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36", label: "Get it on Google Play", href: PLAY_STORE, download: null, note: false },
  iphone: { ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1", label: "Get Noyau for iPhone", href: /\/mobile\/#step-1$/, download: null, note: true },
};
for (const [name, phone] of Object.entries(PHONES)) {
  test(`home button on ${name}: the phone's own download, next to the live demo`, async ({ browser }) => {
    for (const colorScheme of ["dark", "light"]) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme, userAgent: phone.ua, hasTouch: true, isMobile: true });
      const page = await context.newPage();
      await page.goto(`${site}/`);
      const button = page.locator(".home-hero [data-os-download]");
      await expect(button.locator(".dl-label")).toHaveText(phone.label);
      await expect(button).toHaveAttribute("href", phone.href);
      expect(await button.getAttribute("download")).toBe(phone.download);
      const note = page.locator(".home-hero .os-note");
      if (phone.note) await expect(note).toHaveText("iOS app coming soon"); else await expect(note).toBeHidden();
      await expect(page.locator(".home-hero .text-link")).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(await audit(page, ".home-hero")).toEqual([]);
      await page.screenshot({ path: shotPath(`home-${name}-${colorScheme}.png`) });
      if (phone.note) {
        await button.click();
        await expect(page).toHaveURL(/\/mobile\/#step-1$/);
        await expect(page.locator("#step-1")).toBeVisible();
      }
      await context.close();
    }
  });
}
