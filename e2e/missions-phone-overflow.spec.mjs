// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { missionSteps, summarizeSteps } from "../packages/shared/mission-steps.js";
import { routeSidebarFixture, sidebarFixture } from "./helpers/sidebar-fixture.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { auditUi } from "./ui-audit.mjs";

// A mission that waits for an answer keeps its card inside the screen, however long its title, steps, question and choices are.
test.use({ serviceWorkers: "block" });

const TITLE = "Mark mission as blocked with exact question and let the founder answer it from the phone";
const QUESTION = "The Windows driver needs a signing certificate before it can be installed without a warning. A standard certificate is cheaper but shows a warning for the first weeks. An extended one removes it at once but takes several days to obtain. Which one do we order, and do we hold the macOS release until it arrives?";
const CHOICES = [
  "Order the standard certificate and release both drivers now",
  "Order the extended certificate and hold the Windows driver only",
  "Order the extended certificate and hold both drivers until it arrives",
  "Not now",
];
const FEATURES = [
  { id: "f1", title: "Screenshots and clicks on Linux", status: "done", proof: {} },
  { id: "f2", title: "macOS and Windows drivers, with the same permissions and the same confirmation card on each system", status: "blocked", proof: {}, question: { text: QUESTION, choices: CHOICES } },
  { id: "f3", title: "Replace Claude in Chrome with the computer control tools in every playbook that signs in to a site", status: "inProgress", proof: {} },
];

async function openMissions(browser, { width, theme }) {
  const phone = width < 760;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, deviceScaleFactor: phone ? 2 : 1, locale: "en-US", serviceWorkers: "block" });
  const page = await context.newPage();
  await page.addInitScript((value) => { localStorage.setItem("noyau:theme", value); localStorage.setItem("noyau:lang", "en"); }, theme);
  const data = sidebarFixture(Date.now(), { theme });
  const session = data.sessions.find((item) => item.name === "Landing page");
  const board = { id: "control", title: TITLE, features: FEATURES, items: [] };
  session.mission = { projectId: session.projectId, boardId: board.id, title: TITLE, updatedAt: new Date().toISOString(), ...summarizeSteps(missionSteps(board)), features: FEATURES };
  await routeSidebarFixture(page, data);
  const text = `${QUESTION} The full comparison is in docs/computer-control/certificates-for-windows-and-macos.md.`;
  await page.route("**/api/missions", (route) => route.fulfill({ json: { missions: [{ ...session.mission, projectName: "Atlas", agentName: session.name, sessionId: session.id, isRunning: true, canAnswer: true }] } }));
  await page.route("**/api/inbox", (route) => route.fulfill({ json: { items: [{ sessionId: session.id, kind: "question", text, at: new Date().toISOString() }] } }));
  await page.goto("/?view=missions");
  return { context, page };
}

for (const [width, theme] of [[1280, "noyau"], [1280, "light"], [390, "noyau"], [390, "light"]]) {
  test(`a long question keeps the mission card inside the screen (${width}px, ${theme})`, async ({ browser }) => {
    const { context, page } = await openMissions(browser, { width, theme });
    const card = page.locator(".mission-entry").filter({ has: page.getByTestId("mission-answer-card") });
    await expect(card).toHaveAttribute("data-state", "needs-you");
    await expect(card.locator(".mission-answer-choices button")).toHaveText(CHOICES);
    await waitForAnimations(page);
    await page.screenshot({ path: shotPath(`missions-phone-overflow-${width}-${theme === "light" ? "light" : "dark"}.png`, process.env.NOYAU_SHOTS_DIR), fullPage: true });

    const layout = await page.evaluate(() => {
      const right = (selector) => Math.max(...[...document.querySelectorAll(selector)].map((element) => element.getBoundingClientRect().right));
      const size = (selector) => getComputedStyle(document.querySelector(selector)).fontSize;
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        cards: right(".mission-entry"),
        content: right(".mission-entry *"),
        clippedChoices: [...document.querySelectorAll(".mission-answer-choices .nyp-label")].filter((label) => label.scrollWidth > label.clientWidth).length,
        question: size(".mission-answer-question"),
        featureTitle: size(".mission-feature-title"),
        body: size(".mission-entry-step"),
      };
    });
    expect.soft(layout.innerWidth).toBe(width);
    expect.soft(layout.scrollWidth).toBeLessThanOrEqual(width);
    expect.soft(layout.cards, "right edge of the widest card").toBeLessThanOrEqual(width);
    expect.soft(layout.content, "right edge of what the cards hold").toBeLessThanOrEqual(width);
    expect.soft(layout.clippedChoices, "choices cut off").toBe(0);
    expect.soft(layout.question).toBe(layout.body);
    expect.soft(layout.featureTitle).toBe(layout.body);
    expect(await auditUi(page, { scope: ".missions-page", touchMin: width < 760 ? 40 : 24 })).toEqual([]);
    await context.close();
  });
}

// iOS enlarges the text of wide blocks unless the page opts out; the desktop engines never do, so the rule itself is checked.
test("the page opts out of the text enlargement of phone browsers", async ({ browser, browserName }) => {
  test.skip(browserName !== "chromium", "Playwright's Linux WebKit and Firefox do not expose text-size-adjust");
  const { context, page } = await openMissions(browser, { width: 390, theme: "noyau" });
  await expect(page.locator(".mission-answer-question")).toHaveCSS("text-size-adjust", "100%");
  await context.close();
});
