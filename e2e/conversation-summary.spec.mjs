// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "@playwright/test";
import { createGitDemo } from "../apps/web/src/demo/git-demo.js";
import { mockApi, profile, sessions } from "./helpers/shell-fixtures.mjs";
import { seedStorage } from "./helpers/storage.mjs";
import { auditUi } from "./ui-audit.mjs";

const SIDEBAR = ".agent-chat-timeline-sidebar.open";
const SAFE_TOP_PX = 47;
const EXCHANGE_COUNT = 80;
const LONG_PATH = "src/components/" + "ConversationSummary".repeat(12) + ".tsx";

async function openSummary(page, theme, isPhone) {
  const sessionId = sessions[0].id;
  await mockApi(page, { profile: { ...profile, theme } });
  const git = createGitDemo();
  await page.route("**/api/sessions/**", async (route) => {
    const request = route.request();
    const json = git(request.method(), request.url());
    if (json !== undefined) return route.fulfill({ json });
    if (!request.url().includes("/conversation?")) return route.fallback();
    const messages = [{ direction: "in", kind: "founder", text: "Review " + LONG_PATH, at: 1 }];
    return route.fulfill({ json: { available: true, messages, total: messages.length } });
  });
  const exchanges = Array.from({ length: EXCHANGE_COUNT }, (_, index) => ({
    id: String(index), fromId: sessionId, to: index % 2 ? "Design" : "Frontend",
    at: new Date(1700000000000 + index).toISOString(),
    text: `Review \`${LONG_PATH}\` before merging.`, reply: `Updated the component:\n\n\`\`\`\n${LONG_PATH}\n\`\`\``,
  }));
  await page.route("**/api/map/exchanges?**", (route) => route.fulfill({ json: { exchanges } }));
  await seedStorage(page);
  await page.goto(`/?session=${sessionId}`);
  if (isPhone) {
    await page.evaluate((top) => document.documentElement.style.setProperty("--ny-safe-top", top + "px"), SAFE_TOP_PX);
    await page.getByRole("button", { name: "Actions du fil" }).click();
    await page.getByText("Panneau latéral", { exact: true }).click();
  }
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  await expect(page.locator(SIDEBAR).getByRole("tab", { name: "Historique" })).toBeVisible();
}

async function checkPanel(page, scope, scroller, isPhone) {
  const panel = page.locator(scope);
  const elements = [page.locator("html"), panel, panel.locator(scroller)];
  for (const element of elements) {
    expect(await element.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  }
  if (isPhone && scope === SIDEBAR) {
    const header = panel.locator(".ny-modal-head");
    await expect.poll(async () => Math.round((await header.boundingBox()).y)).toBe(0);
    expect(Math.round((await header.locator(".ny-modal-close").boundingBox()).y)).toBe(SAFE_TOP_PX);
  }
  expect(await auditUi(page, { scope, touchMin: 40 })).toEqual([]);
}

for (const width of [390, 1280]) test.describe(`conversation summary at ${width}px`, () => {
  const isPhone = width === 390;
  test.use({ viewport: { width, height: isPhone ? 844 : 900 }, hasTouch: isPhone, isMobile: isPhone, serviceWorkers: "block" });
  for (const theme of ["noyau", "light"]) test(theme, async ({ page }, testInfo) => {
    await openSummary(page, theme, isPhone);
    const panel = page.locator(SIDEBAR);
    await panel.getByRole("tab", { name: "Historique" }).click();
    await panel.locator(".agent-chat-timeline-read-btn").first().click();
    await panel.locator(".agent-chat-timeline-raw-toggle").click();
    await expect(panel.locator(".agent-chat-timeline-raw-text")).toContainText(LONG_PATH);
    await checkPanel(page, SIDEBAR, ".agent-chat-timeline-list", isPhone);
    await panel.getByRole("tab", { name: "Inter-agents · 80" }).click();
    await expect(panel.locator(".agent-chat-thread-reply pre").first()).toContainText(LONG_PATH);
    await page.screenshot({ path: testInfo.outputPath("exchanges.png"), animations: "disabled" });
    await checkPanel(page, SIDEBAR, ".agent-chat-thread", isPhone);
    await panel.getByRole("tab", { name: "Diff & Git" }).click();
    await expect(panel.locator(".agent-workbench-files li").first()).toBeVisible();
    await checkPanel(page, SIDEBAR, ".agent-workbench-body", isPhone);
    await panel.getByRole("button", { name: "Ouvrir le diff complet" }).click();
    await expect(page.locator(".git-file").first()).toBeVisible();
    await checkPanel(page, ".git-panel", ".git-file:first-of-type >> nth=0", isPhone);
  });
});
