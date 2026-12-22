// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect, devices } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { PLAY_STORE } from "../apps/site/constants.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { HOME_COPY } from "../apps/site/home-copy.mjs";
import { SCENES_COPY } from "../apps/site/scenes-copy.mjs";
import { ROUTES } from "../apps/site/routes.mjs";
import fs from "node:fs";
import { onPageError } from "./helpers/page-errors.mjs";

const registry = JSON.parse(fs.readFileSync(new URL("../apps/site/plugins-registry.json", import.meta.url), "utf8"));

// getnoyau.com site (scripts/build-site.mjs): SITE_URL=http://127.0.0.1:<port> of a static server on dist-site.
const site = process.env.SITE_URL;
test.skip(!site, "SITE_URL missing: no static site to test");

// .sr: text reserved for screen readers, deliberately clipped to 1 px.
const audit = (page, scope) => auditUi(page, { scope, ignore: [".sr"] });

// Expected title: exact text, regex, or null (title only needs to be non-empty).
const pages = [
  ["accueil en", "/", HOME_COPY.en.hero.title],
  ["accueil fr", "/fr/", HOME_COPY.fr.hero.title],
  ["accueil es", "/es/", null],
  ["accueil de", "/de/", HOME_COPY.de.hero.title],
  ["particuliers en", "/personal/", /old PC/],
  ["particuliers fr", "/fr/particuliers/", /vieux PC/],
  ["tarifs en", "/pricing/", /^Free and open source\. Pay only/],
  ["tarifs fr", "/fr/tarifs/", /^Libre et gratuit\. Payez seulement/],
  ["fonctions en", "/features/", null],
  ["fonction comptes fr", "/fr/fonctions/comptes-memoire/", null],
  ["fonctions de", "/de/funktionen/", null],
  ["fonction cartes en", "/features/maps/", "Your agents and your machine, on a live map."],
  ["fonction cartes fr", "/fr/fonctions/cartes/", "Vos agents et votre machine, sur une carte vivante."],
  ["fonction cartes es", "/es/funciones/mapas/", null],
  ["fonction cartes de", "/de/funktionen/karten/", null],
  ["doc carte fr", "/fr/docs/agent-map/", "Carte des agents et de la machine"],
  ["télécharger es", "/es/descargar/", null],
  ["télécharger fr", "/fr/telecharger/", null],
  ["app mobile en", "/mobile/", null],
  ["journal fr", "/fr/nouveautes/", null],
  ["doc accueil en", "/docs/", null],
  ["doc installer fr", "/fr/docs/install/", "Installer Noyau"],
  ["doc api en", "/docs/api/", null],
  ["plugins en", "/plugins/", null],
  ["plugins fr", "/fr/plugins/", null],
  ["faq en", "/faq/", "Frequently asked questions"],
  ["faq fr", "/fr/faq/", null],
  ["faq de", "/de/faq/", null],
  ["comparer en", "/compare/", null],
  ["comparer fr", "/fr/comparer/", null],
  ["comparer open-webui en", "/compare/open-webui/", "Noyau vs Open WebUI"],
  ["comparer t3-code fr", "/fr/comparer/t3-code/", "Noyau vs T3 Code"],
  ["comparer librechat es", "/es/comparar/librechat/", "Noyau vs LibreChat"],
  ["comparer paseo de", "/de/vergleich/paseo/", "Noyau vs Paseo"],
  ["comparer timon en", "/compare/timon/", "Noyau vs Timon"],
  ["comparer timon fr", "/fr/comparer/timon/", "Noyau vs Timon"],
  ["comparer timon ja", "/ja/compare/timon/", "Noyau vs Timon"],
  ["cas usage en", "/use-cases/", null],
  ["cas usage tel fr", "/fr/cas-usage/piloter-agents-telephone/", null],
  ["cas usage quota es", "/es/casos-de-uso/cambio-cuota-memoria/", null],
  ["cas usage team de", "/de/anwendungsfaelle/team-server-sandbox/", null],
];
// Languages added later: home, pricing, download, one comparison and one use case each.
const NEW_LANG_PAGES = {
  it: ["/it/", "/it/faq/", "/it/prezzi/", "/it/scarica/", "/it/confronto/open-webui/", "/it/casi-d-uso/controllare-agenti-dal-telefono/"],
  pt: ["/pt/", "/pt/faq/", "/pt/precos/", "/pt/baixar/", "/pt/comparar/librechat/", "/pt/casos-de-uso/troca-cota-memoria/"],
  nl: ["/nl/", "/nl/faq/", "/nl/prijzen/", "/nl/downloaden/", "/nl/vergelijken/t3-code/", "/nl/toepassingen/zelfgehost-team-sandbox/"],
  pl: ["/pl/", "/pl/faq/", "/pl/cennik/", "/pl/pobierz/", "/pl/porownanie/paseo/", "/pl/zastosowania/powiadomienia-claude-code/"],
  ja: ["/ja/", "/ja/faq/", "/ja/pricing/", "/ja/download/", "/ja/compare/orca/", "/ja/use-cases/run-coding-agents-in-parallel/"],
  ko: ["/ko/", "/ko/faq/", "/ko/pricing/", "/ko/download/", "/ko/compare/claude-code/", "/ko/use-cases/keep-claude-code-running/"],
  zh: ["/zh/", "/zh/faq/", "/zh/pricing/", "/zh/download/", "/zh/compare/claude-code-vs-codex-vs-opencode/", "/zh/use-cases/share-ollama-openai-api-team/"],
};
for (const [lang, urls] of Object.entries(NEW_LANG_PAGES)) for (const url of urls) pages.push([`${lang} ${url}`, url, null]);

for (const [label, viewport] of [["bureau", { width: 1280, height: 800 }], ["téléphone", { width: 390, height: 844 }]]) {
  for (const scheme of ["dark", "light"]) {
    for (const [name, url, title] of pages) {
      test(`${name}, ${label}, ${scheme}`, async ({ page }) => {
        const errors = [];
        onPageError(page, (error) => errors.push(String(error)));
        page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
        await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
        // The site is dark by default; light comes from the theme toggle, remembered in localStorage.
        if (scheme === "light") await page.addInitScript(() => localStorage.setItem("noyau-site-theme", "light"));
        await page.setViewportSize(viewport);
        await page.goto(`${site}${url}`);
        if (title) await expect(page.locator("h1")).toHaveText(title);
        else await expect(page.locator("h1")).not.toBeEmpty();
        expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(scheme === "dark" ? "rgb(10, 13, 12)" : "rgb(246, 247, 244)");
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

test("every language in the menus, even on a page that exists only in English and French", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.goto(`${site}/docs/`);
  await page.locator(".menu summary").click();
  const langs = page.locator(".menu-langs a");
  await expect(langs).toHaveCount(11);
  expect(await audit(page, ".menu-prefs")).toEqual([]);
  await expect(page.locator(".menu-langs a[hreflang=fr]")).toHaveAttribute("href", "/fr/docs/");
  await page.locator(".menu-langs a[hreflang=es]").click();
  await expect(page).toHaveURL(`${site}/es/`);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${site}/docs/`);
  await page.locator("details.langs summary").click();
  await expect(page.locator(".langs-list a")).toHaveCount(11);
  expect(await audit(page, ".langs-list")).toEqual([]);
  await context.close();
});

test("Japanese, Korean and Chinese pages use a CJK font, without Latin tracking", async ({ page }) => {
  for (const [route, font] of [["/ja/", /Hiragino Sans|Noto Sans (CJK )?JP/], ["/ko/", /Apple SD Gothic Neo|Noto Sans (CJK )?KR/], ["/zh/pricing/", /PingFang SC|Noto Sans (CJK )?SC/]]) {
    await page.goto(site + route);
    const style = await page.evaluate(() => { const h1 = getComputedStyle(document.querySelector("h1")); return { font: getComputedStyle(document.body).fontFamily, spacing: h1.letterSpacing }; });
    expect(style.font).toMatch(font);
    expect(style.spacing).toBe("normal");
  }
});

test("English-only page: flagged from German", async ({ page }) => {
  await page.goto(`${site}/de/`);
  await expect(page.locator("footer a[href='/changelog/'] small.en")).toHaveCount(1);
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

test("docs: untranslated page shown in English with a banner", async ({ page }) => {
  await page.goto(`${site}/fr/docs/contributing/`);
  await expect(page.locator(".doc")).toBeVisible();
  const banner = page.locator(".doc .banner");
  if (await banner.count()) await expect(banner).toContainText("anglais");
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

test("cards: loops started once visible, nothing under reduced motion", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${site}/fr/fonctions/cartes/`);
  const clips = page.locator(".video.clip");
  const playing = (clip) => clip.evaluate((box) => { const video = box.querySelector("video"); return Boolean(video && !video.paused && video.currentSrc.endsWith(".mp4")); });
  await expect(clips).toHaveCount(2);
  await clips.nth(0).scrollIntoViewIfNeeded();
  await expect.poll(() => playing(clips.nth(0))).toBe(true);
  // The second loop loads nothing until it is on screen.
  await expect(clips.nth(1).locator("video")).toHaveCount(0);
  await clips.nth(1).scrollIntoViewIfNeeded();
  await expect.poll(() => playing(clips.nth(1))).toBe(true);
  await expect.poll(() => playing(clips.nth(0))).toBe(false);
  await clips.nth(1).locator(".play").click();
  await expect(clips.nth(1).locator(".play")).toHaveAttribute("aria-pressed", "false");
  // Paused by the visitor, it stays paused when it comes back in sight.
  await clips.nth(0).scrollIntoViewIfNeeded();
  await expect.poll(() => playing(clips.nth(0))).toBe(true);
  await clips.nth(1).scrollIntoViewIfNeeded();
  await expect.poll(() => playing(clips.nth(0))).toBe(false);
  expect(await playing(clips.nth(1))).toBe(false);
  await expect(page.locator('a.doc-link[href="/fr/docs/agent-map/"]')).toBeVisible();
  await page.goto(`${site}/features/`);
  await expect(page.locator('a[href="/features/maps/"]').first()).toBeVisible();

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`${site}/features/maps/`);
  await page.waitForLoadState("load");
  await page.locator(".video.clip").first().scrollIntoViewIfNeeded();
  await expect(page.locator(".video.clip img").first()).toBeVisible();
  await expect(page.locator("main video")).toHaveCount(0);
});

const VIDEO_FLAGS = ["muted", "loop", "playsinline"];

test("clips: no video of any page has the controls attribute, each is muted, looping and inline", async ({ page, request }) => {
  const sitemap = await (await request.get(`${site}/sitemap.xml`)).text();
  const routes = [...sitemap.matchAll(/<loc>https:\/\/getnoyau\.com([^<]*)<\/loc>/g)].map((match) => match[1]);
  expect(routes.length).toBeGreaterThan(50);
  const withClips = [];
  for (const route of routes) {
    const html = await (await request.get(site + route)).text();
    for (const [tag] of html.matchAll(/<video\b[^>]*>/g)) {
      expect(tag, route).not.toMatch(/\s(controls|autoplay)\b/);
      for (const flag of VIDEO_FLAGS) expect(tag, route).toMatch(new RegExp(`\\s${flag}\\b`));
    }
    if (html.includes("data-clip=")) withClips.push(route);
  }
  // Every page with a clip, in English and French, once its script has added the videos.
  const opened = withClips.filter((route) => !/^\/(es|de|it|pt|nl|pl|ja|ko|zh)\//.test(route));
  expect(opened).toContain("/");
  expect(opened).toContain("/features/maps/");
  for (const route of opened) {
    await page.goto(site + route);
    for (const box of await page.locator("[data-clip]").all()) {
      await box.scrollIntoViewIfNeeded();
      await expect(box.locator("video"), route).toHaveCount(1);
      const video = await box.locator("video").evaluate((el) => ({ names: el.getAttributeNames(), controls: el.controls, muted: el.muted, loop: el.loop }));
      expect(video.names, route).toEqual(expect.arrayContaining(VIDEO_FLAGS));
      expect(video.names, route).not.toContain("autoplay");
      expect({ controls: video.controls, muted: video.muted, loop: video.loop }, route).toEqual({ controls: false, muted: true, loop: true });
    }
  }
});

test.describe("clips on an iPhone", () => {
  test.skip(({ browserName }) => browserName === "firefox", "Firefox has no phone emulation");
  const { defaultBrowserType: _browser, ...iphone } = devices["iPhone 15"];
  test.use({ ...iphone, viewport: { width: 390, height: 844 } });
  const places = [["home", "/", "#now .now-card"], ["feature", "/features/maps/", ".feature-media"]];
  // The canvas as an image: it changes while the clip plays.
  const picture = (box) => box.evaluate((el) => { const canvas = el.querySelector("canvas"); return canvas ? canvas.toDataURL("image/jpeg", 0.4) : ""; });
  // The top picture layer at points where a player puts its buttons (a homepage card's link lies above them all).
  const topLayer = (box) => box.evaluate((el) => { const { left, top, width, height } = el.getBoundingClientRect(); return [[0.5, 0.5], [0.08, 0.05], [0.92, 0.05], [0.3, 0.93]].map(([x, y]) => document.elementsFromPoint(left + width * x, top + height * y).find((node) => node.matches("img, canvas, video")).tagName); });
  // In the middle of the screen, once the page's entrance animations are over.
  const center = async (box) => {
    await box.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await expect.poll(() => box.evaluate((el) => document.getAnimations().filter((move) => move.playState === "running" && move.effect.target.contains(el) && move.effect.getComputedTiming().endTime !== Infinity).length)).toBe(0);
  };

  for (const scheme of ["dark", "light"]) {
    test(`moving pictures, ${scheme}: play, pause, and never the browser's player`, async ({ page }) => {
      // A phone browser that puts its player's buttons on every video, as on the founder's screenshot.
      await page.addInitScript(() => addEventListener("play", (event) => { event.target.controls = true; }, true));
      await page.addInitScript(() => {
        window.__draws = new Map();
        for (const name of ["drawImage", "putImageData"]) {
          const paint = CanvasRenderingContext2D.prototype[name];
          CanvasRenderingContext2D.prototype[name] = function (...args) { window.__draws.set(this.canvas, (window.__draws.get(this.canvas) || 0) + 1); return paint.apply(this, args); };
        }
      });
      await page.addInitScript((theme) => localStorage.setItem("theme", theme), scheme);
      await page.emulateMedia({ colorScheme: scheme });
      for (const [name, route, scope] of places) {
        await page.goto(site + route);
        await page.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, scheme);
        const box = page.locator(`${scope} [data-clip]`).first(), button = box.locator(".play");
        await center(box);
        await expect(button).toHaveAttribute("aria-pressed", "true");
        await expect(box.locator("canvas")).toHaveCount(1);
        const first = await picture(box);
        await expect.poll(async () => (await picture(box)) !== first).toBe(true);
        expect(new Set(await topLayer(box))).toEqual(new Set(["CANVAS"]));
        await page.screenshot({ path: shotPath(`site-clip-${name}-playing-${scheme}.png`) });
        expect(await audit(page, scope)).toEqual([]);
        await button.tap();
        await expect(button).toHaveAttribute("aria-pressed", "false");
        expect(new Set(await topLayer(box))).toEqual(new Set(["CANVAS"]));
        // Paused, nothing is drawn any more.
        const drawn = () => box.locator("canvas").evaluate((canvas) => window.__draws.get(canvas) || 0);
        const before = await drawn();
        expect(before).toBeGreaterThan(1);
        await page.waitForTimeout(500);
        expect(await drawn()).toBe(before);
        await page.screenshot({ path: shotPath(`site-clip-${name}-paused-${scheme}.png`) });
        // It moves again after a pause, and after a trip off screen.
        const moves = async () => { const seen = await picture(box); await expect.poll(async () => { const now = await picture(box); return now !== "" && now !== seen; }).toBe(true); };
        await button.tap();
        await expect(button).toHaveAttribute("aria-pressed", "true");
        await moves();
        await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
        await expect(box.locator("canvas")).toHaveCount(0);
        await center(box);
        await expect(box.locator("canvas")).toHaveCount(1);
        await moves();
      }
    });
  }

  test("autoplay refused (iOS Low Power Mode): the still stays, without a player", async ({ page }) => {
    await page.addInitScript(() => { HTMLMediaElement.prototype.play = () => Promise.reject(new DOMException("refused", "NotAllowedError")); });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    for (const [name, route, scope] of places) {
      await page.goto(site + route);
      const box = page.locator(`${scope} [data-clip]`).first();
      await center(box);
      await expect(box.locator("video")).toHaveCount(1);
      await expect.poll(() => box.locator("img").evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
      await expect(box.locator("canvas")).toHaveCount(0);
      await expect(box.locator(".play")).toHaveAttribute("aria-pressed", "false");
      expect(new Set(await topLayer(box))).toEqual(new Set(["IMG"]));
      await page.screenshot({ path: shotPath(`site-clip-${name}-refused.png`) });
    }
    expect(errors).toEqual([]);
  });
});

test("feature page clips: layout at 1280px", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto(`${site}/features/maps/`);
  await expect(page.locator(".feature-media canvas")).toHaveCount(1);
  expect(await audit(page, "main")).toEqual([]);
  await page.screenshot({ path: shotPath("site-clip-feature-1280.png") });
});

test("page introuvable", async ({ page }) => {
  const response = await page.goto(`${site}/nope/`);
  expect(response.status()).toBe(404);
  await expect(page.locator("a.btn").first()).toBeVisible();
});

// Homepage: the brief is a calm page. Seven blocks, under 300 visible words, no competitor named, the long reads one link away.
test("homepage: seven blocks, few words, comparison and questions on their own pages", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const route of ["/", "/fr/", "/es/", "/de/", "/it/", "/pt/", "/nl/", "/pl/", "/ja/", "/ko/", "/zh/"]) {
    await page.goto(site + route);
    await expect(page.locator("main > section")).toHaveCount(7);
    // What the drawn terminals print is part of the picture, not copy to read.
    const text = await page.locator("main").evaluate((main) => {
      const pictures = [...main.querySelectorAll('[aria-hidden="true"]')];
      pictures.forEach((el) => { el.hidden = true; el.style.display = "none"; });
      const copy = main.innerText;
      pictures.forEach((el) => { el.hidden = false; el.style.display = ""; });
      return copy;
    });
    expect(text.split(/\s+/).length, route).toBeLessThan(300);
    expect(text).not.toMatch(/Open WebUI|LibreChat|T3 Code|Timon|Paseo|Orca/i);
    const tall = await page.locator("main p").evaluateAll((items) => items.filter((p) => p.checkVisibility({ visibilityProperty: true }) && p.getBoundingClientRect().height > 2.2 * parseFloat(getComputedStyle(p).lineHeight)).map((p) => p.textContent));
    expect(tall, route).toEqual([]);
    if (route === "/de/") await page.locator("#now .now-cards").screenshot({ path: shotPath("home-cards-de-1440.png") });
  }
  await page.goto(`${site}/`);
  await page.locator('#trust a[href="/compare/"]').click();
  await expect.poll(() => page.locator("#table tbody tr").count()).toBeGreaterThan(5);
  await page.goto(`${site}/`);
  await page.locator('#trust a[href="/faq/"]').click();
  await page.locator(".faq summary").first().click();
  await expect(page.locator(".faq details p").first()).toBeVisible();
  const graph = JSON.parse(await page.locator('script[type="application/ld+json"]').first().textContent());
  expect(graph["@graph"].some((n) => n["@type"] === "FAQPage" && n.mainEntity.length >= 5)).toBe(true);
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

test("scenes: off screen nothing is drawn, and they still play without their worker", async ({ page }) => {
  await page.addInitScript(() => { window.frames2d = window.ticks = 0; const request = window.requestAnimationFrame; window.requestAnimationFrame = (run) => { window.ticks++; return request(run); }; const { clearRect } = CanvasRenderingContext2D.prototype; CanvasRenderingContext2D.prototype.clearRect = function (...args) { window.frames2d++; return clearRect.apply(this, args); }; });
  await page.route(/film-images\.\w+\.js/, (route) => route.abort());
  await page.goto(`${site}/fr/`);
  await page.locator(".sc-stage").scrollIntoViewIfNeeded();
  await expect.poll(() => page.locator(".sc-seek").inputValue().then(Number)).toBeGreaterThan(0.5);
  await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
  await expect(page.locator(".showcase")).not.toHaveClass(/\blive\b/);
  // The loop itself stops, not only the drawing.
  await page.waitForTimeout(1500);
  const count = () => page.evaluate(() => window.frames2d + window.ticks);
  const before = await count();
  await page.waitForTimeout(500);
  expect(await count()).toBe(before);
  // Back in sight, it goes on from where it was.
  await page.locator(".sc-stage").scrollIntoViewIfNeeded();
  await expect.poll(count).toBeGreaterThan(before + 20);
});

for (const [width, height] of [[1280, 860], [390, 844]]) {
  test(`scenes: every one draws and fits at ${width}px`, async ({ page }) => {
    const errors = [];
    onPageError(page, (error) => errors.push(error.message));
    await page.setViewportSize({ width, height });
    await page.goto(`${site}/fr/`);
    const box = page.locator(".showcase");
    await box.locator(".sc-pause").click();
    const scenes = JSON.parse(await page.locator(".sc-data").textContent()).scenes;
    for (const [index, scene] of scenes.entries()) {
      // Out of sight, the player gives its captures back.
      await page.locator(".sc-stage").scrollIntoViewIfNeeded();
      const at = (time) => box.evaluate((el, [i, t]) => el.filmAt(i, t), [index, time]);
      await expect.poll(() => at(scene.d / 2)).toBe(true);
      for (const [time, line] of scene.say) {
        // Captures arrive as the scene needs them.
        await expect.poll(() => at(time + 1)).toBe(true);
        expect(await shownLine(page)).toBe(line.replaceAll("*", ""));
        // The line fits on the stage, in its own band.
        expect(await page.locator(".sc-say").evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 2)).toBe(true);
      }
      expect(await drawnShare(page)).toBeGreaterThan(0.35);
      expect(await audit(page, ".showcase")).toEqual([]);
      await box.screenshot({ path: shotPath(`scene-${scene.key}-${width}.png`) });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
  for (const scheme of ["dark", "light"]) {
    test(`scenes under reduced motion: a capture and its caption, no controls, at ${width}px in ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      if (scheme === "light") await page.addInitScript(() => localStorage.setItem("noyau-site-theme", "light"));
      await page.setViewportSize({ width, height });
      await page.goto(`${site}/fr/`);
      const box = page.locator(".showcase");
      await expect(box.locator(".sc-bar")).toBeHidden();
      for (const [key, caption] of Object.entries(SCENES_FR.caps)) {
        await tab(page, key).click();
        await expect(page.locator(`#sc-pane-${key} h2`)).toHaveText(caption);
        await expect(page.locator(`#sc-pane-${key} h2`)).toBeVisible();
        const picture = box.locator(".sc-still:visible");
        await expect(picture).toHaveCount(1);
        await expect.poll(() => picture.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
        expect(await audit(page, ".showcase")).toEqual([]);
        await box.screenshot({ path: shotPath(`scene-still-${key}-${width}-${scheme}.png`) });
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }
}

// What Noyau does today: computer control first, then voice, playbooks and plugins, each linking to its page.
for (const [width, height] of [[1280, 860], [390, 844]]) {
  test(`homepage: computer control, voice, playbooks and plugins at ${width}px`, async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width, height });
    await page.goto(`${site}/`);
    const now = page.locator("#now");
    await now.scrollIntoViewIfNeeded();
    await expect(now.locator(".now-text h2")).toHaveText("Your agents use your computer, like you would.");
    await expect(now.locator(".now-text .ticks li")).toHaveCount(4);
    await expect(now.locator(".now-text .text-link")).toHaveAttribute("href", "/features/computer-control/");
    await expect(now.locator(".now-card h3 a")).toHaveText(["Talk to Noyau.", "Work that checks itself.", "Plugins, like Social."]);
    expect(await now.locator(".now-card h3 a").evaluateAll((links) => links.map((link) => link.getAttribute("href")))).toEqual(["/features/voice-assistant/", "/features/agents/", "/plugins/"]);
    // The first card adds its looping clip once in sight, and stops it out of sight.
    const clip = now.locator(".now-card video").first();
    await expect.poll(() => clip.evaluate((video) => !video.paused)).toBe(true);
    await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
    // Off screen, no clip keeps its video or its canvas.
    await expect(now.locator("video, canvas")).toHaveCount(0);
    await now.scrollIntoViewIfNeeded();
    expect(await audit(page, "#now")).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await now.screenshot({ path: shotPath(`home-now-${width}.png`) });
    await page.goto(`${site}/fr/`);
    await expect(page.locator("#now .now-text .text-link")).toHaveAttribute("href", "/fr/fonctions/controle-ordinateur/");
    // Under reduced motion the clips stay stills: no video is ever added.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`${site}/`);
    await page.locator("#now .now-cards").scrollIntoViewIfNeeded();
    await expect(page.locator("#now [data-clip] img").first()).toBeVisible();
    await expect(page.locator("main video")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test("computer control and voice assistant: feature pages and their docs", async ({ page }) => {
  for (const [route, title, doc] of [["/features/computer-control/", "Agents that use your computer, like you would.", "/docs/computer-control/"], ["/features/voice-assistant/", "Talk to Noyau.", "/docs/voice-assistant/"]]) {
    await page.goto(site + route);
    await expect(page.locator("h1")).toHaveText(title);
    await expect(page.locator(`.doc-links a[href="${doc}"]`)).toHaveCount(1);
    await page.goto(site + doc);
    await expect(page.locator("main h1")).toHaveCount(1);
  }
  await page.goto(`${site}/features/`);
  await expect(page.locator('.feature-card[href="/features/computer-control/"]')).toHaveCount(1);
  await expect(page.locator('.feature-card[href="/features/voice-assistant/"]')).toHaveCount(1);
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

test("home hero: one button, one text link, no command line", async ({ page }) => {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`${site}/`);
    const hero = page.locator(".home-hero");
    await expect(hero.locator(".btn")).toHaveCount(1);
    await expect(hero.locator(".text-link")).toHaveText(HOME_COPY.en.demo);
    await expect(hero.locator("code")).toHaveCount(0);
    expect(await audit(page, ".home-hero")).toEqual([]);
  }
});

// The 3D logo: one still per theme, replaced by its animated image. Never a video: phones may open one in their player.
test("3D logo: loop in the current theme, still under reduced motion", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${site}/`);
  const logo = page.locator(".home-hero .logo3d"), shown = logo.locator("img:visible");
  // Drawn on a canvas where the browser decodes frames one by one, else shown as an image.
  const loops = () => logo.evaluate((el) => [...el.querySelectorAll("canvas")].map((canvas) => canvas.dataset.loop).concat([...el.querySelectorAll("img")].filter((img) => img.offsetWidth).map((img) => img.getAttribute("src"))).filter((src) => src.includes("-loop-")).join());
  await expect(page.locator("main video")).toHaveCount(0);
  await expect(shown).toHaveCount(1);
  await expect.poll(loops).toMatch(/^[^,]*logo3d-loop-dark\.[^,]*avif$/);
  const box = await logo.boundingBox();
  expect(box.x >= 0 && box.x + box.width <= 390).toBe(true);
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await expect.poll(loops).toMatch(/^[^,]*logo3d-loop-light\.[^,]*avif$/);
  // Out of sight, the loop is gone.
  await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
  await expect.poll(loops).toBe("");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`${site}/`, { waitUntil: "load" });
  await expect(shown).toHaveAttribute("src", /logo3d-dark\..*webp$/);
});

test("official engine marks on the terminals", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`${site}/`);
  const { merge } = JSON.parse(await page.locator(".sc-data").textContent()).scenes[0];
  expect(merge).toHaveLength(5);
  expect(merge.every(({ brand }) => brand.paths.length > 0)).toBe(true);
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

test("download cards stay inside the page column", async ({ page }) => {
  test.slow();
  for (const [lang, route] of Object.entries(ROUTES.download)) {
    for (const width of [390, 700, 800, 1280, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(site + route);
      const overflow = await page.locator(".dl-grid").evaluate((grid) => {
        const right = grid.getBoundingClientRect().right;
        const inside = (box, limit) => box.getBoundingClientRect().right <= limit + 1;
        return [...grid.children].filter((card) => !inside(card, right) || [...card.querySelectorAll(".btn")].some((btn) => !inside(btn, card.getBoundingClientRect().right - 16))).map((card) => card.dataset.os);
      });
      expect(overflow, `${lang} ${width}`).toEqual([]);
      if (width === 390 || width === 1280) expect(await audit(page, "main"), `${lang} ${width}`).toEqual([]);
    }
  }
});

test("hero: the highlighted words use the Noyau green", async ({ browser }) => {
  for (const [colorScheme, color] of [["dark", "rgb(184, 255, 94)"], ["light", "rgb(58, 117, 9)"]]) {
    const page = await browser.newPage({ colorScheme });
    await page.goto(`${site}/`);
    await page.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, colorScheme);
    const words = page.locator(".home-hero h1 .grad");
    await expect(words).toHaveCSS("color", color);
    await expect(words).toHaveCSS("background-image", "none");
    await page.close();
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
