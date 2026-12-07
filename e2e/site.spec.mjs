// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { DESKTOP, desktopUrl } from "../apps/site/constants.mjs";
import { shotPath } from "./helpers/shots.mjs";

// getnoyau.com site (scripts/build-site.mjs): SITE_URL=http://127.0.0.1:<port> of a static server on dist-site.
const site = process.env.SITE_URL;
test.skip(!site, "SITE_URL missing: no static site to test");

// .sr: text reserved for screen readers, deliberately clipped to 1 px.
const audit = (page, scope) => auditUi(page, { scope, ignore: [".sr"] });

// Expected title: exact text, regex, or null (title only needs to be non-empty).
const pages = [
  ["accueil en", "/", "The command center for your AI agents."],
  ["accueil fr", "/fr/", "Le centre de commande de vos agents IA."],
  ["accueil es", "/es/", null],
  ["accueil de", "/de/", "Die Kommandozentrale für deine KI-Agenten."],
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
  ["comparer en", "/compare/", null],
  ["comparer fr", "/fr/comparer/", null],
  ["comparer open-webui en", "/compare/open-webui/", "Noyau vs Open WebUI"],
  ["comparer t3-code fr", "/fr/comparer/t3-code/", "Noyau vs T3 Code"],
  ["comparer librechat es", "/es/comparar/librechat/", "Noyau vs LibreChat"],
  ["comparer paseo de", "/de/vergleich/paseo/", "Noyau vs Paseo"],
  ["cas usage en", "/use-cases/", null],
  ["cas usage tel fr", "/fr/cas-usage/piloter-agents-telephone/", null],
  ["cas usage quota es", "/es/casos-de-uso/cambio-cuota-memoria/", null],
  ["cas usage team de", "/de/anwendungsfaelle/team-server-sandbox/", null],
];
// Languages added later: home, pricing, download, one comparison and one use case each.
const NEW_LANG_PAGES = {
  it: ["/it/", "/it/prezzi/", "/it/scarica/", "/it/confronto/open-webui/", "/it/casi-d-uso/controllare-agenti-dal-telefono/"],
  pt: ["/pt/", "/pt/precos/", "/pt/baixar/", "/pt/comparar/librechat/", "/pt/casos-de-uso/troca-cota-memoria/"],
  nl: ["/nl/", "/nl/prijzen/", "/nl/downloaden/", "/nl/vergelijken/t3-code/", "/nl/toepassingen/zelfgehost-team-sandbox/"],
  pl: ["/pl/", "/pl/cennik/", "/pl/pobierz/", "/pl/porownanie/paseo/", "/pl/zastosowania/powiadomienia-claude-code/"],
  ja: ["/ja/", "/ja/pricing/", "/ja/download/", "/ja/compare/orca/", "/ja/use-cases/run-coding-agents-in-parallel/"],
  ko: ["/ko/", "/ko/pricing/", "/ko/download/", "/ko/compare/claude-code/", "/ko/use-cases/keep-claude-code-running/"],
  zh: ["/zh/", "/zh/pricing/", "/zh/download/", "/zh/compare/claude-code-vs-codex-vs-opencode/", "/zh/use-cases/share-ollama-openai-api-team/"],
};
for (const [lang, urls] of Object.entries(NEW_LANG_PAGES)) for (const url of urls) pages.push([`${lang} ${url}`, url, null]);

for (const [label, viewport] of [["bureau", { width: 1280, height: 800 }], ["téléphone", { width: 390, height: 844 }]]) {
  for (const scheme of ["dark", "light"]) {
    for (const [name, url, title] of pages) {
      test(`${name}, ${label}, ${scheme}`, async ({ page }) => {
        const errors = [];
        page.on("pageerror", (error) => errors.push(String(error)));
        page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
        await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
        await page.setViewportSize(viewport);
        await page.goto(`${site}${url}`);
        if (title) await expect(page.locator("h1")).toHaveText(title);
        else await expect(page.locator("h1")).not.toBeEmpty();
        // The site applies the system theme until it is changed.
        expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(scheme === "dark" ? "rgb(10, 13, 12)" : "rgb(246, 247, 244)");
        expect(await audit(page, "body")).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        const install = page.locator(".install-box");
        if (await install.count()) {
          await install.locator("[role=tab]").nth(1).click();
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
        }
        expect(errors).toEqual([]);
      });
    }
  }
}

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  for (const colorScheme of ["dark", "light"]) {
    test(`showcase has no placeholder address at ${viewport.width}px in ${colorScheme}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      for (const route of ["/", "/fr/", "/es/", "/de/", "/ja/", "/zh/"]) {
        await page.goto(site + route);
        const bar = page.locator(".sc-bar");
        await expect(bar.locator("em")).not.toBeEmpty();
        await expect(bar).not.toContainText(":4242");
        expect(await auditUi(page, { scope: ".sc-bar" })).toEqual([]);
        if (route === "/") {
          await page.locator(".showcase").screenshot({ path: shotPath(`showcase-${viewport.width}-${colorScheme}.png`) });
        }
      }
    });
  }
}

test("theme toggle, remembered from page to page", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(`${site}/`);
  await page.locator("header button.theme").click();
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

test("pricing: Maison marked coming soon, e-mail waiting list, expandable FAQ", async ({ page }) => {
  await page.goto(`${site}/fr/tarifs/`);
  const maison = page.locator(".plan").filter({ hasText: "Noyau Connect" });
  await expect(maison).toContainText("Bientôt");
  await expect(maison).toContainText("7,50");
  await expect(maison.locator("a.btn")).toHaveAttribute("href", /^mailto:contact@getnoyau\.com/);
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
  for (const url of ["/", "/fr/", "/es/", "/de/", "/personal/", "/fr/particuliers/", "/pricing/", "/fr/tarifs/", "/docs/install/", "/fr/nouveautes/", "/compare/", "/compare/open-webui/", "/fr/comparer/t3-code/", "/use-cases/", "/fr/cas-usage/piloter-agents-telephone/", "/it/", "/pt/precos/", "/ja/compare/open-webui/", "/zh/use-cases/control-agents-from-phone/", "/pl/zastosowania/sterowanie-agentami-z-telefonu/"]) expect(sitemap).toContain(`<loc>https://getnoyau.com${url}</loc>`);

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
  const clips = page.locator(".video.clip video");
  await expect(clips).toHaveCount(2);
  await expect.poll(() => clips.nth(0).evaluate((video) => !video.paused && video.currentSrc.endsWith(".mp4"))).toBe(true);
  // The second loop loads nothing until it is on screen.
  expect(await clips.nth(1).evaluate((video) => video.getAttribute("src"))).toBeNull();
  await clips.nth(1).scrollIntoViewIfNeeded();
  await expect.poll(() => clips.nth(1).evaluate((video) => !video.paused)).toBe(true);
  await expect.poll(() => clips.nth(0).evaluate((video) => video.paused)).toBe(true);
  await page.locator(".video.clip .play:not(.full)").nth(1).click();
  await expect(page.locator(".video.clip .play:not(.full)").nth(1)).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator('a.doc-link[href="/fr/docs/agent-map/"]')).toBeVisible();
  await page.goto(`${site}/features/`);
  await expect(page.locator('a[href="/features/maps/"]').first()).toBeVisible();

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`${site}/features/maps/`);
  await page.waitForLoadState("load");
  expect(await page.locator(".video.clip video").evaluateAll((videos) => videos.every((video) => !video.getAttribute("src") && video.paused))).toBe(true);
});

test("page introuvable", async ({ page }) => {
  const response = await page.goto(`${site}/nope/`);
  expect(response.status()).toBe(404);
  await expect(page.locator("a.btn").first()).toBeVisible();
});

// Homepage showcase: each tab plays its short motion clip from the start, on desktop and on phones, with a player bar.
test("showcase: animated clips on desktop", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto(`${site}/fr/`);
  await expect(page.locator("#sc-tab-home")).toHaveAttribute("aria-selected", "true");
  const home = page.locator("#sc-pane-home video");
  await expect(home).toBeVisible();
  await expect.poll(() => home.evaluate((v) => v.currentTime), { timeout: 8000 }).toBeGreaterThan(0.3);
  // Each scene shows its caption card, and the window title follows the tab.
  await expect(page.locator("#sc-pane-home .sc-cap")).toBeVisible();
  await expect(page.locator(".sc-title")).toContainText("Noyau ·");
  // Player bar: pause holds the clip, back 5 s rewinds, the speed cycles.
  const ctl = page.locator(".sc-ctl");
  await expect(ctl).toBeVisible();
  await ctl.getByRole("button", { name: "Pause" }).click();
  await expect.poll(() => home.evaluate((v) => v.paused)).toBe(true);
  const at = await home.evaluate((v) => v.currentTime);
  // Observe that paused playback stays still over time.
  const PAUSE_OBSERVATION_MS = 500;
  await page.waitForTimeout(PAUSE_OBSERVATION_MS);
  expect(await home.evaluate((v) => v.currentTime)).toBe(at);
  await ctl.getByRole("button", { name: "Reculer de 5 secondes" }).click();
  expect(await home.evaluate((v) => v.currentTime)).toBeLessThan(at);
  await ctl.getByRole("button", { name: "Vitesse de lecture" }).click();
  await ctl.getByRole("button", { name: "Vitesse de lecture" }).click();
  await expect(ctl.getByRole("button", { name: "Vitesse de lecture" })).toHaveText("2×");
  await ctl.getByRole("button", { name: "Lecture", exact: true }).click();
  await expect.poll(() => home.evaluate((v) => !v.paused && v.playbackRate)).toBe(2);
  expect(await audit(page, ".showcase")).toEqual([]);
  // Full screen takes the whole frame with its player bar, and the clip keeps playing.
  await ctl.getByRole("button", { name: "Plein écran" }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className)).toBe("sc-frame");
  await expect(ctl.getByRole("button", { name: "Quitter le plein écran" })).toBeVisible();
  await expect.poll(() => home.evaluate((v) => !v.paused)).toBe(true);
  await ctl.getByRole("button", { name: "Quitter le plein écran" }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBe(null);
  await page.getByRole("tab", { name: "Notes" }).click();
  await expect(page.locator(".showcase")).toHaveAttribute("data-on", "note");
  await expect.poll(() => home.evaluate((v) => v.paused)).toBe(true);
  await expect.poll(() => page.locator("#sc-pane-note video").evaluate((v) => v.currentTime), { timeout: 8000 }).toBeGreaterThan(0.3);
  expect(await audit(page, ".showcase")).toEqual([]);
  await expect(page.locator(".sc-title")).toContainText(await page.locator("#sc-tab-note").innerText());
  // The pause button beside the tabs holds the clip like the player bar does.
  const tabPause = page.locator(".sc-pause");
  await tabPause.click();
  await expect.poll(() => page.locator("#sc-pane-note video").evaluate((v) => v.paused)).toBe(true);
  await expect(tabPause).toHaveAttribute("aria-pressed", "false");
  await tabPause.click();
  await expect.poll(() => page.locator("#sc-pane-note video").evaluate((v) => v.paused)).toBe(false);
  // A picked tab still chains to the next clip when it ends, and the seek bar starts over even after being clicked.
  const seek = ctl.locator("input");
  await seek.click({ position: { x: 150, y: 18 } });
  await page.locator("#sc-pane-note video").evaluate((v) => { v.currentTime = v.duration - 0.2; });
  await expect(page.locator(".showcase")).toHaveAttribute("data-on", "chat", { timeout: 8000 });
  await expect.poll(() => seek.evaluate((input) => Number(input.value)), { timeout: 3000 }).toBeLessThan(150);
});

test("showcase: in fullscreen, the end of a clip starts the next one", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto(`${site}/fr/`);
  const box = page.locator(".showcase"), ctl = page.locator(".sc-ctl");
  const home = page.locator("#sc-pane-home video"), note = page.locator("#sc-pane-note video"), chat = page.locator("#sc-pane-chat video");
  await expect.poll(() => home.evaluate((v) => v.currentTime), { timeout: 8000 }).toBeGreaterThan(0.3);
  // Whole frame in full screen: the next pane plays inside it.
  await ctl.getByRole("button", { name: "Plein écran" }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className)).toBe("sc-frame");
  await home.evaluate((v) => { v.currentTime = v.duration - 0.2; });
  await expect(box).toHaveAttribute("data-on", "note", { timeout: 8000 });
  await expect.poll(() => note.evaluate((v) => !v.paused && v.currentTime > 0.2), { timeout: 8000 }).toBe(true);
  await ctl.getByRole("button", { name: "Quitter le plein écran" }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBe(null);
  // Bare video in full screen (iPhone player, browser's own full screen): the same video loads and plays the next clip.
  const noteSrc = await note.getAttribute("src");
  const nextSrc = await chat.getAttribute("src");
  await note.evaluate((v) => v.requestFullscreen());
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.tagName)).toBe("VIDEO");
  await note.evaluate((v) => { v.currentTime = v.duration - 0.2; });
  await expect.poll(() => note.evaluate((v) => v.currentSrc), { timeout: 8000 }).toContain(nextSrc);
  await expect.poll(() => note.evaluate((v) => !v.paused && v.currentTime > 0.2), { timeout: 8000 }).toBe(true);
  // Leaving full screen lands on the clip that was playing, and the first video gets its own clip back.
  await page.evaluate(() => document.exitFullscreen());
  await expect(box).toHaveAttribute("data-on", "chat", { timeout: 5000 });
  expect(await note.getAttribute("src")).toBe(noteSrc);
  await expect.poll(() => chat.evaluate((v) => !v.paused), { timeout: 8000 }).toBe(true);
});

test("showcase: clips on phone too, five tabs", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 860 });
  await page.goto(`${site}/fr/`);
  await expect(page.locator('.showcase [role="tab"]')).toHaveCount(5);
  const home = page.locator("#sc-pane-home video");
  await expect(home).toBeVisible();
  await expect.poll(() => home.evaluate((v) => v.currentTime), { timeout: 8000 }).toBeGreaterThan(0.3);
  expect(await audit(page, ".showcase")).toEqual([]);
  await page.getByRole("tab", { name: "Sur téléphone" }).click();
  await expect(page.locator(".showcase")).toHaveAttribute("data-on", "phone");
  await expect.poll(() => page.locator("#sc-pane-phone video").evaluate((v) => v.currentTime), { timeout: 8000 }).toBeGreaterThan(0.3);
});

// Each engine in the "works with" strip shows its official mark; the ACP wordmark keeps its width.
for (const scheme of ["dark", "light"]) {
  test(`official engine logos, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await page.goto(`${site}/`);
    const badges = page.locator(".engines b");
    await expect(badges).toHaveCount(10);
    const marks = await badges.evaluateAll((items) => items.map((b) => ({ name: b.textContent.trim(), paths: b.querySelectorAll("svg path").length, ratio: b.querySelector("svg").getBoundingClientRect().width / b.querySelector("svg").getBoundingClientRect().height })));
    for (const mark of marks) expect(mark.paths, mark.name).toBeGreaterThan(0);
    expect(marks.at(-1).ratio).toBeGreaterThan(2);
    expect(await audit(page, ".engines")).toEqual([]);
    await page.locator(".engines").screenshot({ path: shotPath(`engines-${scheme}.png`) });
  });
}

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
      const button = page.locator("[data-os-download]");
      await expect(button).toHaveAttribute("href", href);
      await expect(button).toContainText("Linux");
      await context.close();
    }
  }
});
