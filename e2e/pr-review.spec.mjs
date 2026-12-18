// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

// "@noyau" PR review: the "Review this PR" card in the PR Guide tab (git-panel bench, apps/web/src/demo/git-demo.js) and the
// project setting in the task rules panel (?demo=heavy: Atlas uses a connected GitHub account, demo/pr-review-demo.js).
test.use({ serviceWorkers: "block" });

for (const width of [1280, 390]) {
  const phone = width < 760;
  const touchMin = phone ? 40 : 24;

  test(`Review this PR in the Guide tab (${width} px)`, async ({ page }, info) => {
    await seedStorage(page, { remove: ["noyau:git-panel-settings"] });
    await page.setViewportSize({ width, height: phone ? 844 : 900 });
    await page.goto("/e2e/git-panel.html?tab=prs");
    const panel = page.getByRole("dialog", { name: "Git de Atelier" });
    await panel.locator(".git-linked-main", { hasText: "#42" }).click();
    await panel.getByRole("tab", { name: "Guide" }).click();
    const card = panel.getByTestId("noyau-review");
    await expect(card).toContainText("Relecture Noyau");
    const start = card.getByTestId("noyau-review-start");
    await expect(start).toHaveText("Relire cette PR");
    await start.click();
    await expect(card.getByTestId("noyau-review-status")).toContainText("Relecture en cours");
    await expect(start).toBeDisabled();
    await expect.poll(() => page.evaluate(() => window.calls.filter(([method, url]) => method === "POST" && url.endsWith("/prs/42/noyau-review")).length)).toBe(1);
    await expect(card.getByTestId("noyau-review-status")).toHaveText("Relecture publiée pour le commit abc123.", { timeout: 10_000 });
    await expect(start).toHaveText("Dernier commit relu");
    await expect(card.getByRole("link", { name: "Ouvrir sur GitHub" })).toHaveAttribute("href", /pullrequestreview/);
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".git-noyau-review", touchMin })).toEqual([]);
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath("guide.png") });
  });

  test(`@noyau setting in the task rules panel (${width} px)`, async ({ browser }, info) => {
    const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, locale: "en-US", serviceWorkers: "block" });
    const page = await context.newPage();
    await page.addInitScript(() => { localStorage.setItem("noyau:lang", "en"); localStorage.setItem("noyau:demo", "heavy"); document.documentElement.dataset.persona = "developer"; });
    await page.goto("/?demo=heavy&view=todos");
    await page.locator(".todo-folder-card").filter({ hasText: "Atlas" }).first().click();
    if (await page.locator(".todo-command-more > summary").isVisible()) await page.locator(".todo-command-more > summary").click();
    await page.locator(".todo-command-btn").filter({ hasText: "Settings" }).click();
    const settings = page.getByTestId("pr-review-settings");
    await expect(settings).toContainText("Review pull requests when someone writes @noyau");
    await expect(settings.getByTestId("pr-review-url")).toHaveCount(0);
    await settings.getByTestId("pr-review-enabled").check();
    await expect(settings.getByTestId("pr-review-url")).toHaveText(/\/api\/webhooks\/github$/);
    await expect(settings.getByTestId("pr-review-secret")).toHaveText(/^demo-secret-/);
    await expect(settings.getByTestId("pr-review-quota")).toContainText("Available now: Claude, Codex");
    await settings.getByTestId("pr-review-engine").selectOption("codex");
    await expect(settings.getByTestId("pr-review-engine")).toHaveValue("codex");
    const before = await settings.getByTestId("pr-review-secret").textContent();
    await settings.getByRole("button", { name: "New secret" }).click();
    await expect(settings.getByTestId("pr-review-secret")).not.toHaveText(before);
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".task-settings", touchMin })).toEqual([]);
    await settings.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath("settings.png") });
    await context.close();
  });
}
