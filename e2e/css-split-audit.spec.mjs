// SPDX-License-Identifier: AGPL-3.0-only
import { waitForAnimations } from "./helpers/settle.mjs";
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";

// View-only CSS now loads with each view's chunk: every main view must still get its rules and pass the audit.
test.use({ serviceWorkers: "block" });
const VIEWS = [
  { name: "accueil", url: "/?demo=1", root: "main" },
  // Exception: the demo's 4 projects leave one card alone on a 3-column row; the grid layout is out of scope here.
  { name: "projets", url: "/?demo=1&view=projects", root: ".projects-page", rule: ".projects-page .project-card.pw-workspace", ignore: [".pw-grid"] },
  { name: "tâches", url: "/?demo=1&view=todos", root: ".todos-page", rule: ".todo-board > .todo-board-column" },
  { name: "réglages", url: "/?demo=1&view=settings", root: ".settings-page", rule: ".settings-list .setting-threshold" },
  { name: "session", url: "/?demo=1&session=demo-atlas-checkout", root: ".terminal-page", rule: ".terminal-page" },
];
const CASES = [
  { width: 1280, theme: "noyau" },
  { width: 1280, theme: "light" },
  { width: 390, theme: "noyau" },
  { width: 390, theme: "light" },
];
const hasRule = (page, selector) => page.evaluate((wanted) => [...document.styleSheets].some((sheet) => {
  try { return [...sheet.cssRules].some(function walk(rule) { return rule.selectorText === wanted || [...(rule.cssRules || [])].some(walk); }); } catch { return false; }
}), selector);

for (const item of CASES) {
  test(`main views ${item.width} px, ${item.theme}: view styles loaded, empty audit`, async ({ browser }) => {
    const phone = item.width < 760;
    const context = await browser.newContext({ viewport: { width: item.width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, serviceWorkers: "block" });
    const page = await context.newPage();
    await page.addInitScript((theme) => {
      localStorage.setItem("noyau:lang", "fr"); localStorage.setItem("noyau:demo", "1"); localStorage.setItem("noyau:guide", JSON.stringify({ tourDone: true, tourSeen: true }));
      localStorage.setItem("noyau:theme", theme); localStorage.setItem("noyau:demo-theme", theme);
    }, item.theme);
    const report = [];
    for (const view of VIEWS) {
      await page.goto(view.url);
      await page.locator(view.root).first().waitFor();
      await expect(page.locator(".nysk")).toHaveCount(0, { timeout: 8000 });
      if (view.rule) expect(await hasRule(page, view.rule), `${view.name} : ${view.rule}`).toBe(true);
      await waitForAnimations(page);
      const issues = await auditUi(page, { scope: view.root, touchMin: phone ? 40 : 36, ignore: view.ignore || [] });
      report.push(...issues.map((line) => `${view.name} · ${line}`));
    }
    expect(report).toEqual([]);
    await context.close();
  });
}
