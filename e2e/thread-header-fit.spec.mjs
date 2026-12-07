// SPDX-License-Identifier: AGPL-3.0-only
import { waitForAnimations } from "./helpers/settle.mjs";
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Thread header on desktop: actions never cover the name; what does not fit goes into "•••".
test.use({ serviceWorkers: "block", locale: "fr-FR" });

async function boot(page, width, theme = "noyau") {
  await page.setViewportSize({ width, height: 800 });
  await seedStorage(page, { demo: true, demoTheme: theme });
  await page.goto("/?demo=1&session=demo-atlas-checkout");
  await page.locator(".terminal-toolbar .terminal-actions").waitFor();
  await waitForAnimations(page);
}

// Visible header controls that overlap the name or overflow the bar.
function overlaps(page) {
  return page.evaluate(() => {
    const bar = document.querySelector(".terminal-toolbar");
    const frame = bar.getBoundingClientRect();
    const name = bar.querySelector(".terminal-identity strong > span").getBoundingClientRect();
    const found = [];
    for (const el of bar.querySelectorAll(".terminal-actions > *")) {
      const box = el.getBoundingClientRect();
      if (!box.width || getComputedStyle(el).visibility === "hidden") continue;
      const label = `${el.className.split(" ")[0] || el.tagName} « ${(el.getAttribute("aria-label") || el.textContent).trim().slice(0, 30)} »`;
      if (box.left < name.right - 1 && box.right > name.left + 1) found.push(`sur le nom : ${label}`);
      if (box.right > frame.right + 1 || box.left < frame.left - 1) found.push(`hors de la barre : ${label}`);
    }
    if (name.width < 40) found.push(`nom illisible (${Math.round(name.width)} px)`);
    return found;
  });
}

// Common layout: same height for all actions, row aligned to the right edge, avatar present.
function layout(page) {
  return page.evaluate(() => {
    const bar = document.querySelector(".terminal-toolbar").getBoundingClientRect();
    const row = [...document.querySelectorAll(".terminal-toolbar .terminal-actions > *")].map((el) => el.matches(".project-inbox, .context-control") ? el.firstElementChild : el).filter((el) => el && el.getBoundingClientRect().width && !el.matches(".terminal-held-pill, .terminal-link-pill"));
    const avatar = document.querySelector(".terminal-toolbar > .agent-icon")?.getBoundingClientRect();
    return { heights: [...new Set(row.map((el) => Math.round(el.getBoundingClientRect().height)))], gap: Math.round(bar.right - Math.max(...row.map((el) => el.getBoundingClientRect().right))), count: row.length, avatar: Boolean(avatar?.width) };
  });
}

for (const width of [768, 820, 1024, 1280, 1440, 1920]) for (const theme of ["noyau", "light"]) {
  test(`thread header at ${width}px (${theme}): nothing over the name, nothing out of frame, same layout`, async ({ page }) => {
    await boot(page, width, theme);
    expect(await overlaps(page)).toEqual([]);
    const box = await layout(page);
    expect(box.heights).toEqual([36]);
    expect(box.gap).toBeLessThanOrEqual(24);
    // Changes, files, view, inbox, context, "•••", plus thread search; the split-pane toggle only above 960 px.
    expect(box.count).toBeLessThanOrEqual(width > 960 ? 8 : 7);
    expect(box.avatar).toBe(true);
    if (theme === "noyau" && [1024, 1440].includes(width)) await page.locator(".terminal-toolbar").screenshot({ path: shotPath(`entete-fil-${width}.png`) });
  });
}

for (const width of [1024, 1920]) {
  test(`"•••" menu at ${width}px: anchored under the button, on screen, with Exchanges and Map`, async ({ page }) => {
    await boot(page, width);
    await expect(page.locator(".terminal-actions").getByRole("button", { name: "Échanges entre agents" })).toHaveCount(0);
    const trigger = page.locator(".terminal-actions").getByRole("button", { name: "Actions de l’agent" });
    await trigger.click();
    const menu = page.getByRole("dialog", { name: "Actions du fil" });
    await expect(menu.getByRole("button", { name: /Échanges entre agents/ })).toBeVisible();
    await expect(menu.getByRole("button", { name: /Carte du projet/ })).toBeVisible();
    await expect(menu.getByRole("button", { name: /Réglages de l'agent/ })).toBeVisible();
    await expect(menu.getByRole("button", { name: /Navigateur intégré/ })).toBeVisible();
    const [t, m] = [await trigger.boundingBox(), await menu.boundingBox()];
    expect(Math.abs(t.x + t.width - (m.x + m.width))).toBeLessThanOrEqual(2);
    expect(m.y).toBeGreaterThanOrEqual(t.y + t.height);
    expect(m.x).toBeGreaterThanOrEqual(0);
    expect(m.y + m.height).toBeLessThanOrEqual(800);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  });
}

// "Navigateur intégré" lives in "•••", not in the header; the menu opens its tab in the right panel.
for (const width of [1280, 390]) for (const theme of ["noyau", "light"]) {
  test(`built-in browser from "•••" at ${width}px (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await seedStorage(page, { demo: true, demoTheme: theme });
    await page.goto("/?demo=1&session=demo-atlas-checkout");
    const toolbar = page.locator(".terminal-toolbar");
    await expect(toolbar.getByRole("button", { name: "Navigateur intégré" })).toHaveCount(0);
    await (width < 760 ? toolbar.getByRole("button", { name: "Actions du fil" }) : toolbar.locator(".terminal-actions").getByRole("button", { name: "Actions de l’agent" })).click();
    const menu = page.getByRole("dialog", { name: "Actions du fil" });
    const item = menu.getByRole("button", { name: /Navigateur intégré/ });
    await expect(item).toBeVisible();
    expect(await auditUi(page, { scope: ".ny-tmenu", touchMin: width < 760 ? 40 : 36 })).toEqual([]);
    await item.click();
    await expect(menu).toBeHidden();
    // The browser is a tab of the conversation's right panel (a full drawer on phones).
    await expect(page.getByRole("tab", { name: /Navigateur intégré/ })).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".agent-workbench .mission-browser")).toBeVisible();
    await expect(page.locator(".agent-workbench .nysk")).toHaveCount(0);
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`workbench-browser-${width}-${theme}.png`) });
    expect(await auditUi(page, { scope: ".agent-workbench .mission-browser", touchMin: width < 760 ? 40 : 36 })).toEqual([]);
  });
}
