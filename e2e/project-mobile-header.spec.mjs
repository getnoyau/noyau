// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Project screen on phone: one compact header row with a "•••" menu, active tab clear of the edge fades,
// team members laid out like other agents, tight decision cards, aligned chat composer.
const shots = ".data/e2e-results";
const sizes = [["phone", { width: 390, height: 844 }], ["desktop", { width: 1280, height: 900 }]];

async function openProject(page, viewport, theme, name) {
  await page.setViewportSize(viewport);
  await page.addInitScript(() => {
    localStorage.setItem("noyau:demo", "1");
    localStorage.setItem("noyau:lang", "fr");
    localStorage.setItem("noyau:demo-team", JSON.stringify({ topic: "Perf" }));
  });
  await page.goto(`/?demo=1&view=projects&theme=${theme}`);
  await page.locator(".pw-card-open", { hasText: name }).first().click();
  await expect(page.locator(".pw-tabs")).toBeVisible();
}

const tab = (page, label) => page.locator(".pw-tabs").getByRole("button", { name: new RegExp(`^${label}`) });

// Active tab entirely clear of the edge fades, and no empty stretch before the first visible tab.
async function tabsClean(page) {
  return page.locator(".pw-tabs").evaluate((bar) => {
    const box = bar.getBoundingClientRect();
    const fade = parseFloat(getComputedStyle(bar).getPropertyValue("--ny-scroll-fade"));
    const left = box.left + (bar.hasAttribute("data-more-start") ? fade : 0);
    const right = box.right - (bar.hasAttribute("data-more-end") ? fade : 0);
    const rects = [...bar.querySelectorAll("button")].map((button) => ({ text: button.textContent, active: button.getAttribute("aria-pressed") === "true", rect: button.getBoundingClientRect() }));
    const problems = rects.filter(({ active, rect }) => active && (rect.left < left - 1 || rect.right > right + 1)).map(({ text }) => `active cut: ${text}`);
    if (!rects.some(({ rect }) => rect.left <= left + 1 && rect.right > box.left)) problems.push("empty start");
    if (bar.scrollWidth > bar.clientWidth + 1 && !bar.matches("[data-more-start], [data-more-end]")) problems.push("overflow without a fade");
    return problems;
  });
}

for (const [device, viewport] of sizes) {
  for (const theme of device === "phone" ? ["noyau", "light"] : ["noyau"]) {
    test(`project header and tabs (${device}, ${theme})`, async ({ page }) => {
      await openProject(page, viewport, theme, "Atlas");
      const head = page.locator(".pw-head");
      await page.screenshot({ path: shotPath(`project-head-${device}-${theme}.png`, shots) });
      expect(await auditUi(page, { scope: ".pw-head" })).toEqual([]);
      expect(await auditUi(page, { scope: ".pw-tabs" })).toEqual([]);

      // Header: one row of actions, delete only inside the "•••" menu, menu kept on screen.
      const actions = page.locator(".pw-head-actions > button:visible");
      const tops = await actions.evaluateAll((list) => [...new Set(list.map((item) => Math.round(item.getBoundingClientRect().top)))]);
      expect(tops).toHaveLength(1);
      if (device === "phone") expect(await actions.count()).toBeLessThanOrEqual(3);
      await expect(head.getByRole("button", { name: /^Supprimer/ })).toHaveCount(0);
      await head.getByRole("button", { name: "Plus d'actions" }).click();
      const menu = page.locator(".ny-tmenu");
      await expect(menu.getByRole("button", { name: "Supprimer le projet" })).toBeVisible();
      if (device === "phone") for (const label of ["Carte", "Partager", "Éditer"]) await expect(menu.getByRole("button", { name: label })).toBeVisible();
      await menu.evaluate((node) => Promise.all(node.getAnimations({ subtree: true }).map((item) => item.finished)));
      const menuBox = await menu.boundingBox();
      expect(menuBox.x).toBeGreaterThanOrEqual(0);
      expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(viewport.width);
      expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(viewport.height);
      await page.screenshot({ path: shotPath(`project-head-menu-${device}-${theme}.png`, shots) });
      expect(await auditUi(page, { scope: ".ny-tmenu" })).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);

      await tab(page, "Agents").click();
      await expect(page.locator(".project-agents .sidebar-team")).toBeVisible();
      expect(await tabsClean(page)).toEqual([]);
      // Team members use the same compact row as the other agents.
      const heights = await page.locator(".project-agents button").evaluateAll((list) => list.map((item) => Math.round(item.getBoundingClientRect().height)));
      expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(2);
      await page.screenshot({ path: shotPath(`project-agents-${device}-${theme}.png`, shots), fullPage: true });
      expect(await auditUi(page, { scope: ".project-agents" })).toEqual([]);
    });
  }
}

for (const [device, viewport] of sizes) {
  for (const theme of device === "phone" ? ["noyau", "light"] : ["noyau"]) {
    test(`project planning and discussion (${device}, ${theme})`, async ({ page }) => {
      await openProject(page, viewport, theme, "Orbit");
      await tab(page, "Planification").click();
      const planning = page.locator(".project-tracking");
      await planning.evaluate((node) => { node.open = true; });
      await expect(page.locator(".tracking-waiting-item").first()).toBeVisible();
      expect(await tabsClean(page)).toEqual([]);
      // Meta line starts on the card's 12 px inner padding, not lower (desktop panel is zoomed 1.14).
      const gap = await page.locator(".tracking-waiting-item").first().evaluate((card) => Math.round(card.querySelector(".tracking-waiting-board").getBoundingClientRect().top - card.getBoundingClientRect().top));
      expect(gap).toBeLessThanOrEqual(device === "phone" ? 13 : 15);
      await page.screenshot({ path: shotPath(`project-planning-${device}-${theme}.png`, shots) });
      expect(await auditUi(page, { scope: ".tracking-waiting" })).toEqual([]);

      await tab(page, "Discussion").click();
      await expect(page.locator(".project-chat-message").nth(1)).toBeVisible();
      expect(await tabsClean(page)).toEqual([]);
      const field = await page.locator(".project-chat-compose textarea").boundingBox();
      const send = await page.locator(".project-chat-compose button[type=submit]").boundingBox();
      expect(Math.abs(field.height - send.height)).toBeLessThanOrEqual(1);
      expect(Math.abs(field.y + field.height - (send.y + send.height))).toBeLessThanOrEqual(1);
      await page.screenshot({ path: shotPath(`project-chat-${device}-${theme}.png`, shots) });
      expect(await auditUi(page, { scope: ".project-chat-compose" })).toEqual([]);
    });
  }
}
