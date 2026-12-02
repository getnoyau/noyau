// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// Administration > Sécurité : état de l'utilisateur séparé des agents (désactivé puis actif), bureau et téléphone.
test.use({ serviceWorkers: "block" });
const IGNORE = [".ny-switch"];

for (const { width, theme, lang, state } of [
  { width: 1280, theme: "noyau", lang: "fr", state: "off" },
  { width: 1280, theme: "light", lang: "en", state: "isolated" },
  { width: 390, theme: "noyau", lang: "en", state: "off" },
  { width: 390, theme: "light", lang: "fr", state: "isolated" },
]) {
  test(`carte utilisateur des agents ${width} px, ${theme}, ${lang}, ${state}`, async ({ browser }) => {
    const phone = width < 760;
    const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, serviceWorkers: "block" });
    const page = await context.newPage();
    await page.addInitScript(({ theme, lang, state }) => {
      localStorage.setItem("noyau:lang", lang); localStorage.setItem("noyau:demo", "1");
      localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme);
      localStorage.setItem("noyau:demo-agent-user", state);
    }, { theme, lang, state });
    await page.goto("/?demo=1&view=admin");
    await page.locator(".ny-admin").waitFor();
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("noyau:admin-section", { detail: "securite" })));
    const card = page.locator("#reglages-securite .nyadm-card", { hasText: lang === "en" ? "Separate user for agents" : "Utilisateur séparé pour les agents" });
    await expect(card).toBeVisible();
    await expect(card.locator(".nyadm-badge")).toHaveText(state === "off" ? (lang === "en" ? "Disabled" : "Désactivé") : (lang === "en" ? "Active" : "Actif"));
    await expect(card).toContainText(state === "off" ? "enable-agent-user.sh" : "--disable");
    if (state === "isolated") await expect(card).toContainText("noyau-agent");
    await card.scrollIntoViewIfNeeded();
    expect(await auditUi(page, { scope: "#reglages-securite", touchMin: phone ? 40 : 36, ignore: IGNORE })).toEqual([]);
    await card.screenshot({ path: test.info().outputPath(`agent-user-${width}-${state}.png`) });
    await context.close();
  });
}
