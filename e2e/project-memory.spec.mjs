// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedDemo } from "./helpers/storage.mjs";
import { auditUi } from "./ui-audit.mjs";

test.use({ serviceWorkers: "block", locale: "en-US" });

async function openMemory(page, { width = 1280, theme = "noyau", project = "Orbit" } = {}) {
  await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
  await seedDemo(page, { lang: "en", theme });
  await page.goto("/?demo=1&view=projects");
  await page.locator(".pw-card-open", { hasText: project }).first().click();
  await page.locator(".pw-tabs button").nth(2).click();
  await expect(page.locator(".nypm")).toBeVisible();
  return page.locator(".nypm");
}

for (const width of [1280, 390]) for (const theme of ["noyau", "light"]) {
  test(`project memory passes the audit, forms and archives open (${width}px, ${theme})`, async ({ page }) => {
    const view = await openMemory(page, { width, theme });
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".nypm" })).toEqual([]);
    await page.setViewportSize({ width, height: 2000 });
    await page.screenshot({ path: shotPath(`project-memory-${width}-${theme}.png`) });
    await view.getByRole("button", { name: "Add a fact" }).click();
    await view.locator(".nypm-new").getByRole("button", { name: "Add a fact" }).click();
    await expect(view.getByRole("alert")).toHaveCount(2);
    await view.getByRole("region", { name: "Constraints" }).getByRole("button", { name: "Edit" }).first().click();
    await view.locator(".nypm-source summary").click();
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".nypm" })).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: shotPath(`project-memory-forms-${width}-${theme}.png`) });
  });
}

test("a proposal reaches the facts only once accepted, and a fact can be confirmed, archived and restored", async ({ page }) => {
  const view = await openMemory(page);
  const decisions = view.getByRole("region", { name: "Decisions" });
  await expect(decisions).not.toContainText("first name");
  await view.getByRole("button", { name: "Accept" }).click();
  await expect(decisions).toContainText("first name");
  await expect(view.getByRole("region", { name: "Proposed from your old notes" })).toHaveCount(0);

  await view.getByRole("region", { name: "To check" }).getByRole("button", { name: "Still true" }).click();
  await expect(view.getByRole("region", { name: "To check" })).toHaveCount(0);
  await expect(view.getByRole("region", { name: "Current state" })).toContainText("Twelve customers");

  const howto = view.getByRole("region", { name: "How to" });
  await howto.getByRole("button", { name: "Archive" }).click();
  await expect(howto).toHaveCount(0);
  await view.locator(".nypm-archive summary").click();
  await view.locator(".nypm-archive").getByRole("button", { name: "Restore" }).click();
  await expect(howto).toContainText("copy-db.sh");
});

test("a new fact on a known subject replaces the old one", async ({ page }) => {
  const view = await openMemory(page);
  await view.getByRole("button", { name: "Add a fact" }).click();
  await view.getByLabel("Subject").fill("Payments.provider");
  await expect(view.locator(".nypm-new .nypm-replaces")).toContainText("Payments stay with one provider until spring");
  await view.getByLabel("Fact", { exact: true }).fill("Two payment providers from April.");
  await view.locator(".nypm-new").getByRole("button", { name: "Replace the fact" }).click();
  const decisions = view.getByRole("region", { name: "Decisions" });
  await expect(decisions).toContainText("Two payment providers from April.");
  await expect(decisions).not.toContainText("until spring");
  // Bringing the old one back shows the one it would replace in turn.
  await view.locator(".nypm-archive summary").click();
  const archived = view.locator(".nypm-archive li");
  await expect(archived.locator(".nypm-replaces")).toContainText("Two payment providers from April.");
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 2000 });
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".nypm" })).toEqual([]);
    await page.screenshot({ path: shotPath(`project-memory-replace-${width}.png`) });
  }
  await archived.getByRole("button", { name: "Replace the fact" }).click();
  await expect(decisions).toContainText("until spring");
});

test("a project without facts says what will appear", async ({ page }) => {
  const view = await openMemory(page, { width: 390, project: "Atlas" });
  await expect(view).toContainText("No facts yet");
  await waitForAnimations(page);
  expect(await auditUi(page, { scope: ".nypm" })).toEqual([]);
  await page.screenshot({ path: shotPath("project-memory-empty-390.png") });
});

for (const width of [1280, 390]) test(`what the agent receives, for each moment (${width}px)`, async ({ page }) => {
  await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
  await page.goto("/e2e/agent-context-preview.html");
  const view = page.locator(".nycp").first();
  await expect(view.locator(".nycp-total strong")).toHaveText("~1,234 tokens");
  await view.locator("details summary").first().click();
  await expect(view.locator("pre").first()).toContainText("Never release on a Friday");
  expect(await auditUi(page, { scope: "main" })).toEqual([]);
  await page.screenshot({ path: shotPath(`context-preview-${width}.png`) });
  await view.getByRole("radio", { name: "Engine switch" }).click();
  await expect(view).toContainText("Nothing to pass on yet");
  await view.getByRole("radio", { name: "After compaction" }).click();
  await expect(view.getByRole("alert")).toContainText("could not be read");
});

for (const width of [1280, 390]) test(`the switch card opens what the new engine received (${width}px)`, async ({ page }) => {
  await page.setViewportSize({ width, height: width < 760 ? 844 : 900 });
  await page.goto("/e2e/agent-context-preview.html");
  const card = page.locator(".nysc-card");
  await expect(card.locator(".nysc-carried")).toHaveText("14 messages passed on, 96 older ones left aside (~5.9K tokens)");
  await card.getByRole("button", { name: "View content" }).click();
  const modal = page.getByRole("dialog");
  await expect(modal.locator(".nycp-text")).toContainText("taking over from a Claude agent");
  await modal.locator("details summary").first().click();
  await expect(modal.locator("details pre").first()).toContainText("first version of the page");
  await waitForAnimations(page);
  expect(await auditUi(page, { scope: ".ny-modal" })).toEqual([]);
  await page.screenshot({ path: shotPath(`switch-content-${width}.png`) });
});
