// SPDX-License-Identifier: AGPL-3.0-only
// "Cite a pull request" sheet: same-shaped filters, short placeholder, 40 px targets, and a clear state for every failure.
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

const SHOTS = process.env.PR_PICKER_SHOTS || ".data/e2e-results";
const phone = (width) => width < 760;
const touch = (width) => (phone(width) ? 40 : 28);

async function openDemoPicker(page, { width, theme, lang }) {
  await page.setViewportSize({ width, height: phone(width) ? 844 : 900 });
  await page.addInitScript(({ theme, lang }) => { localStorage.setItem("noyau:lang", lang); localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:demo-theme", theme); sessionStorage.setItem("noyau:demo-tour-seen", "1"); }, { theme, lang });
  await page.goto("/?demo=1&session=demo-atlas-checkout");
  const en = lang === "en";
  await page.getByRole("button", { name: en ? "More tools" : "Plus d’outils" }).click();
  await page.getByRole("dialog", { name: en ? "Message tools" : "Outils du message" }).getByRole("button", { name: en ? "Cite a pull request" : "Citer une pull request" }).click();
  const picker = page.getByRole("dialog", { name: en ? "Cite a pull request" : "Citer une pull request" });
  await expect(picker).toBeVisible();
  return picker;
}

// Every filter segment: same height, same width, same corner radius, on one line.
async function segmentShapes(picker) {
  return picker.locator(".git-pr-states [role=tab]").evaluateAll((tabs) => tabs.map((tab) => {
    const box = tab.getBoundingClientRect();
    return { top: Math.round(box.top), height: Math.round(box.height), width: Math.round(box.width), radius: getComputedStyle(tab).borderTopLeftRadius };
  }));
}

for (const item of [{ width: 1280, theme: "noyau", lang: "en" }, { width: 1280, theme: "light", lang: "fr" }, { width: 390, theme: "noyau", lang: "en" }, { width: 390, theme: "light", lang: "fr" }]) {
  test(`demo ${item.width} px, ${item.theme}, ${item.lang}: list, filters and empty states pass the audit`, async ({ page }) => {
    const en = item.lang === "en";
    const picker = await openDemoPicker(page, item);
    await expect(picker.getByRole("option").first()).toBeVisible();
    await expect(picker.locator(".agent-pr-picker-head small")).toHaveText("demo/atelier");
    const search = picker.getByRole("searchbox", { name: en ? "Search pull requests" : "Chercher une PR" });
    const placeholder = await search.evaluate((field) => ({ text: field.placeholder, fits: field.scrollWidth <= field.clientWidth, width: field.clientWidth }));
    expect(placeholder.text).toBe(en ? "Title, #number or author" : "Titre, #numéro ou auteur");
    // The placeholder must show whole: measured with the field's own font against its inner width.
    const textWidth = await search.evaluate((field) => { const style = getComputedStyle(field); const context = document.createElement("canvas").getContext("2d"); context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`; return context.measureText(field.placeholder).width + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight); });
    expect(textWidth).toBeLessThanOrEqual(placeholder.width + 2);

    const shapes = await segmentShapes(picker);
    expect(shapes).toHaveLength(4);
    for (const shape of shapes) expect(shape).toEqual({ ...shapes[0], width: shape.width });
    expect(Math.max(...shapes.map((shape) => shape.width)) - Math.min(...shapes.map((shape) => shape.width))).toBeLessThanOrEqual(1);
    expect(shapes[0].height).toBeGreaterThanOrEqual(touch(item.width));

    await waitForAnimations(page);
    await page.screenshot({ path: `${SHOTS}/pr-picker-${item.width}-${item.theme}.png` });
    const box = await picker.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(item.width);
    expect(await auditUi(page, { scope: ".agent-pr-picker", touchMin: touch(item.width) })).toEqual([]);

    // Closed filter: nothing there, the sheet says so for this repo and offers every state.
    await picker.getByRole("tab", { name: en ? "Closed" : "Fermées" }).click();
    await expect(picker.getByText(en ? "No closed pull requests" : "Aucune PR fermée")).toBeVisible();
    await expect(picker.getByText(en ? "Repository: demo/atelier" : "Dépôt : demo/atelier")).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/pr-picker-empty-${item.width}-${item.theme}.png` });
    expect(await auditUi(page, { scope: ".agent-pr-picker", touchMin: touch(item.width) })).toEqual([]);
    await picker.getByRole("button", { name: en ? "Show all pull requests" : "Voir toutes les PR" }).click();
    await expect(picker.getByRole("tab", { name: en ? "All" : "Toutes" })).toHaveAttribute("aria-selected", "true");
    await expect(picker.getByRole("option")).not.toHaveCount(0);

    await search.fill("zzz");
    await expect(picker.getByText(en ? "No pull request matches “zzz”" : "Aucune PR ne correspond à « zzz »")).toBeVisible();
  });
}

test.describe("states, 390 px", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const open = async (page) => {
    await page.goto("/e2e/agent-conversation.html");
    await page.getByRole("button", { name: "Plus d’outils" }).click();
    await page.getByRole("dialog", { name: "Outils du message" }).getByRole("button", { name: "Citer une pull request" }).click();
    return page.getByRole("dialog", { name: "Citer une pull request" });
  };

  test("loading shows a skeleton, then the list", async ({ page }) => {
    await page.addInitScript(() => { localStorage.setItem("noyau:lang", "fr"); window.fixtureStatus = "idle"; window.fixturePrHold = true; window.fixturePrRepo = "getnoyau/noyau"; window.fixturePrs = [{ number: 5, title: "Un titre de pull request assez long pour passer sur deux lignes au téléphone sans déborder", state: "OPEN", author: "octocat", head: "agent/une-branche-au-nom-tres-long", base: "main", checks: { state: "pending" } }]; });
    const picker = await open(page);
    await expect(picker.locator(".git-pr-skeleton")).toBeVisible();
    await expect(picker.getByText("Aucune PR")).toHaveCount(0);
    // The skeleton can show before the held request reaches the fixture.
    await page.waitForFunction(() => typeof window.releasePrs === "function");
    await page.evaluate(() => { window.fixturePrHold = false; window.releasePrs(); });
    await expect(picker.locator(".git-pr-skeleton")).toHaveCount(0);
    await expect(picker.getByRole("option")).toHaveCount(1);
    expect(await auditUi(page, { scope: ".agent-pr-picker", touchMin: 40 })).toEqual([]);
  });

  for (const [code, title, extra] of [
    ["no-remote", "Aucun dépôt distant", null],
    ["gh-auth", "GitHub CLI non connecté", "gh auth login"],
    ["gh-missing", "GitHub CLI absent", "https://cli.github.com"],
    ["host-github", "Réservé aux administrateurs", null],
    ["", "Impossible de charger les PR", "HTTP 502 : passerelle"],
  ]) {
    test(`failure ${code || "other"}: a clear message instead of « Aucune PR »`, async ({ page }) => {
      await page.addInitScript((failure) => { localStorage.setItem("noyau:lang", "fr"); window.fixtureStatus = "idle"; window.fixturePrs = [{ number: 9, title: "Revenue", state: "OPEN", author: "a", head: "x", base: "main" }]; window.fixturePrErrors = [failure]; }, { error: code === "" ? "HTTP 502 : passerelle" : "message serveur", code: code || undefined, status: code === "host-github" ? 403 : code === "gh-missing" ? 501 : 409 });
      const picker = await open(page);
      const notice = picker.getByRole("alert");
      await expect(notice).toContainText(title);
      if (extra) await expect(notice).toContainText(extra);
      await expect(picker.getByText("Aucune PR")).toHaveCount(0);
      await page.screenshot({ path: `${SHOTS}/pr-picker-error-${code || "other"}.png` });
      expect(await auditUi(page, { scope: ".agent-pr-picker", touchMin: 40 })).toEqual([]);
      const retry = notice.getByRole("button", { name: "Réessayer" });
      if (await retry.count()) {
        await retry.click();
        await expect(picker.getByRole("option")).toHaveCount(1);
      }
    });
  }
});
