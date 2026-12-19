// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

// Second-model review on task cards: compact pill, findings drawer (file:line for developers, plain words otherwise)
// and the project setting. ?demo=heavy: ATL-1 has changes requested, ATL-3 is approved (apps/web/src/demo/demo-mode.js).
test.use({ serviceWorkers: "block" });

const open = async (browser, { width, theme, lang, persona = "developer" }) => {
  const phone = width < 760;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, locale: lang === "en" ? "en-US" : "fr-FR", serviceWorkers: "block" });
  const page = await context.newPage();
  await page.addInitScript(({ theme, lang, persona }) => {
    localStorage.setItem("noyau:lang", lang); localStorage.setItem("noyau:demo", "heavy");
    localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme);
    document.documentElement.dataset.persona = persona;
  }, { theme, lang, persona });
  await page.goto("/?demo=heavy&view=todos");
  await page.locator(".todo-folder-card").filter({ hasText: "Atlas" }).first().click();
  await page.locator(".task-review-pill").first().waitFor();
  await page.evaluate((value) => { document.documentElement.dataset.persona = value; window.dispatchEvent(new CustomEvent("noyau:persona", { detail: value })); }, persona);
  await waitForAnimations(page);
  return { context, page };
};

// Same 22 px pills as the *N reference (40 px touch area via ::before on the phone, see todo-phone.spec.mjs).
const IGNORE = [".todo-ref-pill", ".todo-unread-pill", ".todo-comments-trigger"];
const CASES = [
  { width: 1280, theme: "noyau", lang: "fr", persona: "developer" },
  { width: 1280, theme: "light", lang: "en", persona: "developer" },
  { width: 390, theme: "noyau", lang: "fr", persona: "builder" },
  { width: 390, theme: "light", lang: "en", persona: "developer" },
];

for (const item of CASES) {
  test(`task review audit ${item.width} px, ${item.theme}, ${item.lang}, ${item.persona}`, async ({ browser }, info) => {
    const { context, page } = await open(browser, item);
    const en = item.lang === "en";
    const technical = item.persona === "developer";
    const touchMin = item.width < 760 ? 40 : 24;
    const card = page.locator(".todo-board-card").filter({ has: page.locator(".task-key-pill", { hasText: /^ATL-1$/ }) }).first();
    const pill = card.locator(".task-review-pill");
    await expect(pill).toHaveClass(/review-changes/);
    // Each state has its own tone: changes requested must not read like a neutral tag.
    expect(await pill.evaluate((node) => getComputedStyle(node).color)).not.toBe(await card.locator(".task-git-branch, .task-git-stage").first().evaluate((node) => getComputedStyle(node).color));
    await expect(pill).toHaveText(technical ? (en ? "Changes · 3" : "Corrections · 3") : (en ? "Fixes needed" : "À corriger"));
    await expect(page.locator(".task-review-pill.review-approved").first()).toBeVisible();
    expect(await auditUi(page, { scope: ".todos-page", touchMin, ignore: IGNORE })).toEqual([]);
    // Hit area: 24 px on desktop, 40 px on the phone, whatever the pill's drawn height.
    const hit = await pill.evaluate((node) => Math.max(node.getBoundingClientRect().height, parseFloat(getComputedStyle(node, "::before").height) || 0));
    expect(hit).toBeGreaterThanOrEqual(item.width < 760 ? 40 : 24);
    await card.screenshot({ path: info.outputPath("card.png") });

    // Drawer: developers get severity + file:line, other profiles a plain sentence and no paths.
    await pill.click();
    const drawer = page.getByTestId("task-review-drawer");
    await expect(drawer).toBeVisible();
    await waitForAnimations(page);
    await expect(drawer.locator(".task-review-summary")).toContainText(en ? "refund" : "remboursement");
    if (technical) {
      await expect(drawer.locator(".task-review-finding")).toHaveCount(3);
      await expect(drawer.locator(".task-review-loc").first()).toHaveText("apps/checkout/src/refunds/refund-service.ts:142-156");
      await expect(drawer.locator(".task-review-meta")).toContainText("Codex · gpt-5.5");
      await expect(drawer.locator(".task-review-lock")).toContainText(en ? "Merge locked" : "Fusion bloquée");
    } else {
      await expect(drawer.locator(".task-review-finding")).toHaveCount(0);
      await expect(drawer.locator(".task-review-plain")).toContainText(en ? "3 points to fix" : "3 points à corriger");
      await expect(drawer).not.toContainText("refund-service.ts");
    }
    expect(await auditUi(page, { scope: ".ny-modal-layer", touchMin })).toEqual([]);
    await page.screenshot({ path: info.outputPath("drawer.png") });
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);

    // Project setting in the task rules panel.
    if (await page.locator(".todo-command-more > summary").isVisible()) await page.locator(".todo-command-more > summary").click();
    await page.locator(".todo-command-btn").filter({ hasText: en ? "Settings" : "Réglages" }).click();
    const panel = page.locator(".task-settings");
    await expect(panel.getByTestId("task-review-mode")).toHaveValue("required");
    // The pull request settings below load on their own and bring a checkbox of the same class: wait for them, then leave them out.
    await expect(panel.getByTestId("pr-review-enabled")).toBeVisible();
    await expect(panel.locator('.task-settings-check:not([data-testid="pr-review-settings"] *)')).toBeVisible();
    expect(await auditUi(page, { scope: ".task-settings", touchMin })).toEqual([]);
    await panel.getByTestId("task-review-mode").scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath("settings.png") });
    await context.close();
  });
}
