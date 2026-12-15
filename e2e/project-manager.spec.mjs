// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { DESKTOP_VIEWPORT, PHONE_VIEWPORT } from "./helpers/devices.mjs";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { seedStorage } from "./helpers/storage.mjs";

// The founder designates a project's manager agent, then reads a review in the inbox and lands in its conversation.
test.use({ serviceWorkers: "block" });

const openAgentsTab = async (page) => {
  await page.locator(".pw-card-open", { hasText: "Atlas" }).first().click();
  await page.locator(".pw-tabs").getByRole("button", { name: /^Agents/ }).click();
};

for (const theme of ["noyau", "light"]) for (const [device, viewport] of [["desktop", DESKTOP_VIEWPORT], ["phone", PHONE_VIEWPORT]]) {
  test(`manager setting and review entry on ${device}, ${theme} theme`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await seedStorage(page, { demo: true, lang: "en" });
    await page.goto(`/?demo=1&view=projects&theme=${theme}`);
    await openAgentsTab(page);
    const section = page.getByRole("region", { name: "Manager agent" });
    const picker = section.getByRole("button", { name: /Manager agent/ });
    await expect(picker).toContainText("None");
    await expect(section.getByRole("checkbox")).toHaveCount(0);
    const audit = () => auditUi(page, { scope: ".pw-manager", touchMin: device === "phone" ? 40 : 28 });
    expect(await audit()).toEqual([]);

    await picker.click();
    const choices = page.getByRole("option");
    await expect(choices.first()).toHaveText("None");
    await page.screenshot({ path: shotPath(`manager-list-${device}-${theme}.png`) });
    const name = await choices.nth(1).innerText();
    await choices.nth(1).click();
    await expect(picker).toContainText(name);
    await expect(section.getByText(/^Next review: /)).toBeVisible();
    await section.getByRole("checkbox", { name: /Prepare fixes on a branch/ }).click();
    await expect(section.getByRole("checkbox")).toBeChecked();
    await section.getByRole("button", { name: /Reviews/ }).click();
    await page.getByRole("option", { name: "Every week" }).click();
    await expect(section.getByRole("button", { name: /Reviews/ })).toContainText("Every week");
    const level = section.getByRole("button", { name: /Review level/ });
    await expect(level).toContainText("Normal");
    await level.click();
    await page.getByRole("option", { name: "Economy" }).click();
    await expect(level).toContainText("Economy");
    await waitForAnimations(page);
    expect(await audit()).toEqual([]);
    await page.screenshot({ path: shotPath(`manager-set-${device}-${theme}.png`) });

    await page.goto(`/?demo=1&theme=${theme}`);
    await page.getByRole("button", { name: /^Inbox/ }).first().click();
    const panel = page.getByRole("dialog", { name: "Inbox" });
    const entry = panel.locator(".nyc-item", { hasText: "Atlas: 2 findings" });
    await expect(entry).toContainText("Project review");
    await waitForAnimations(page);
    expect(await auditUi(page, { scope: ".nyc-panel" })).toEqual([]);
    await page.screenshot({ path: shotPath(`manager-inbox-${device}-${theme}.png`) });
    await entry.locator(".nyc-item-main").click();
    await expect(page.locator(".terminal-identity")).toContainText("One-tap checkout");
  });
}

test("the agent's menu makes it the manager, then takes the role back", async ({ page }) => {
  await page.setViewportSize(PHONE_VIEWPORT);
  await seedStorage(page, { demo: true, lang: "en" });
  await page.goto("/?demo=1&session=demo-atlas-checkout");
  const more = page.locator(".terminal-toolbar .ny-thread-more");
  await more.click();
  await page.getByRole("button", { name: "Make project manager" }).click();
  await expect(page.locator(".ny-undo-toast")).toContainText("now reviews Atlas on its own");
  await more.click();
  const stop = page.getByRole("button", { name: "Stop managing the project" });
  await expect(stop).toBeVisible();
  await waitForAnimations(page);
  await page.screenshot({ path: shotPath("manager-menu-phone.png") });
  await stop.click();
  await expect(page.locator(".ny-undo-toast")).toContainText("no longer manages the project");
});

test("the agent list's menu offers the role too", async ({ page }) => {
  await page.setViewportSize(DESKTOP_VIEWPORT);
  await seedStorage(page, { demo: true, lang: "en" });
  await page.goto("/?demo=1&session=demo-atlas-checkout");
  await page.locator(".ny-thread-more[aria-label]").first().waitFor({ state: "attached" });
  await page.locator(".sidebar, nav, aside").getByText(/checkout/i).first().click({ button: "right" });
  const menu = page.locator(".ny-thread-menu");
  await menu.getByRole("menuitem", { name: "Make project manager" }).click();
  await expect(page.locator(".ny-undo-toast")).toContainText("now reviews Atlas on its own");
});

test("a real server keeps the manager through a project edit and gives the agent back when removed", async ({ browser }) => {
  test.setTimeout(90_000);
  const noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec sleep 600\n" });
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  try {
    await noyau.login(context);
    const { project } = await noyau.api(context, "POST", "/api/projects", { name: "Atlas" });
    expect(project.manager).toBeNull();
    const sessionId = await noyau.createSession(context, "Ada", project.id);
    const route = `/api/projects/${project.id}`;
    const { manager } = await noyau.api(context, "PUT", `${route}/manager`, { sessionId, prepareFixes: true });
    expect(manager).toMatchObject({ sessionId, cadenceHours: 24, prepareFixes: true, level: "normal", isPaused: false });
    const edited = await noyau.api(context, "PATCH", route, { name: "Atlas 2" });
    expect(edited.project.manager).toMatchObject({ sessionId, prepareFixes: true });
    const autonomous = async () => (await noyau.api(context, "GET", "/api/sessions")).sessions.find((session) => session.id === sessionId).autonomous;
    expect(await autonomous()).toMatchObject({ mission: true, cycleRunning: false });
    expect((await noyau.api(context, "PUT", `${route}/manager`, { sessionId: null })).manager).toBeNull();
    expect(await autonomous()).toBeNull();
  } finally {
    await context.close();
    await noyau.stop();
  }
});
