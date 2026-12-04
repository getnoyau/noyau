// SPDX-License-Identifier: AGPL-3.0-only
import { waitForAnimations } from "./helpers/settle.mjs";
import { test, expect } from "@playwright/test";
import { seedStorage } from "./helpers/storage.mjs";

// Phone captures (390 px) in demo mode: MOBILE_CAPTURE=<folder> MOBILE_CAPTURE_TAG=before npx playwright test mobile-capture
const dir = process.env.MOBILE_CAPTURE;
const tag = process.env.MOBILE_CAPTURE_TAG || "capture";
const themes = (process.env.MOBILE_CAPTURE_THEMES || "noyau,light").split(",");
const widths = (process.env.MOBILE_CAPTURE_WIDTHS || "390").split(",").map(Number);
const langs = (process.env.MOBILE_CAPTURE_LANGS || "fr").split(",");
test.skip(!dir, "captures seulement sur demande");
test.setTimeout(90000);

for (const width of widths) for (const lang of langs) test.describe(`${width} ${lang}`, () => {
test.use({ serviceWorkers: "block", locale: lang === "en" ? "en-US" : "fr-FR", viewport: { width, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
for (const theme of themes) test(`phone ${width} ${lang} ${theme}`, async ({ page }) => {
  await seedStorage(page, { lang: null, theme, demo: true });
  const suffix = lang === "fr" ? "" : `-${lang}`;
  const shot = async (name) => {
    await waitForAnimations(page);
    await page.screenshot({ path: `${dir}/${tag}-${width}${suffix}-${theme}-${name}.png` });
  };
  await page.goto(`/?demo=1&theme=${theme}`);
  await expect(page.locator(".content")).toBeVisible();
  await shot("1-accueil");
  await page.evaluate(() => { for (const el of [document.scrollingElement, ...document.querySelectorAll(".content, .page, main")]) if (el) el.scrollTop = el.scrollHeight; });
  await shot("1b-accueil-bas");
  await page.goto(`/?demo=1&session=demo-atlas-checkout&theme=${theme}`);
  await shot("2-fil");
  await page.locator(".agent-chat-compose textarea").first().tap().catch(() => {});
  await shot("3-fil-saisie");
  await page.goto(`/?demo=1&view=projects&theme=${theme}`);
  await shot("4-projets");
  await page.goto(`/?demo=1&view=todos&theme=${theme}`);
  await shot("5-taches");
  await page.goto(`/?demo=1&view=settings&theme=${theme}`);
  await shot("6-reglages");
  await page.goto(`/?demo=1&theme=${theme}`);
  await page.getByRole("button", { name: /^(Fils|Agents|Threads)( ·.*)?$/ }).first().click();
  await shot("7-liste-fils");
  await page.goto(`/?demo=1&theme=${theme}`);
  await page.locator('.ny-dock [data-tab="space"]').click();
  await shot("8-espace");
  await page.goto(`/?demo=1&session=demo-atlas-checkout&theme=${theme}`);
  const more = page.getByRole("button", { name: /^(Actions du fil|Thread actions)$/ });
  if (await more.isVisible().catch(() => false)) { await more.click(); await shot("9-fil-actions"); await page.keyboard.press("Escape").catch(() => {}); }
  await page.goto(`/?demo=1&session=demo-atlas-checkout&theme=${theme}`);
  const tools = page.getByRole("button", { name: /^(Plus d['’]outils|More tools)$/ });
  if (await tools.isVisible().catch(() => false)) { await tools.click(); await shot("10-composeur-outils"); }
});
});
