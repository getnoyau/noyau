// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { auditUi } from "./ui-audit.mjs";
import { DEMO_VIEWS, newDemoPage, openDemoView } from "./helpers/demo-views.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";

// The only look at the whole app: each main view once on a computer, sidebar included, and once on a phone, in both themes
// on the same page. Behaviour is checked in the other specs.
test.describe.configure({ mode: "parallel" });

const VIEWS = ["dashboard", "conversation", "projects", "todos", "notes", "playbooks", "missions", "settings", "admin"];
const THEMES = ["noyau", "light"];
// A grid whose last row holds one card, with the demo's number of projects.
const ACCEPTED = /^carte seule sur la dernière ligne de la grille : article\.panel\.project-card/;

async function expectClean(page, name, options) {
  for (const theme of THEMES) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`visual-${name}-${theme}.png`) });
    expect((await auditUi(page, options)).filter((issue) => !ACCEPTED.test(issue)), `${name}, ${theme}`).toEqual([]);
  }
}

for (const id of VIEWS) for (const width of [1280, 390]) test(`${id} at ${width} px`, async ({ browser }) => {
  const errors = [];
  const page = await newDemoPage(browser, width);
  page.on("pageerror", (error) => errors.push(String(error)));
  await openDemoView(page, { view: DEMO_VIEWS.find((view) => view.id === id), width, theme: THEMES[0], fixedClock: true });
  await expectClean(page, `${id}-${width}`, { anatomy: true });
  expect(errors).toEqual([]);
});

test("the message field on a phone: empty, with text, and its + menu", async ({ browser }) => {
  const page = await newDemoPage(browser, 390);
  await openDemoView(page, { view: DEMO_VIEWS.find((view) => view.id === "conversation"), width: 390, theme: THEMES[0] });
  const field = page.locator(".agent-chat-compose textarea");
  await expect(field).toBeVisible();
  await expectClean(page, "composer-empty", { scope: ".agent-chat-bottom" });
  await field.fill("Review the checkout page, then open a pull request with the screenshots");
  await expectClean(page, "composer-text", { scope: ".agent-chat-bottom" });
  await page.getByRole("button", { name: "More tools" }).click();
  await expect(page.getByRole("dialog").locator(".ny-cs-attach")).toBeVisible();
  await expectClean(page, "composer-menu", { scope: "[role=dialog]" });
});
