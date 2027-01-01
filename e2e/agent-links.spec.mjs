// SPDX-License-Identifier: AGPL-3.0-only
import { test, expect } from "@playwright/test";
import { mockApi } from "./helpers/api-mock.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { auditUi } from "./ui-audit.mjs";

// A reply links to another agent's conversation: the link opens it on the card that waits there, and does nothing else.
const SHOTS = process.env.NOYAU_SHOTS_DIR;
const FOREIGN = "https://example.com/?session=noyau-pages";
const startMs = Date.now() - 60 * 60_000;
const at = (minute) => new Date(startMs + minute * 60_000).toISOString();
const message = (id, text, minute) => ({ id, direction: "out", role: "assistant", text, at: at(minute) });
const agent = (id, name, details = {}) => ({ id, name, assistant: "claude", projectId: "atlas", project: { name: "Atlas" }, managed: true, canEdit: true, agentStatus: { state: "available", label: "Available" }, activityAt: at(0), createdAt: at(0), ...details });
const sessions = [
  agent("noyau-lead", "Coordinator"),
  agent("noyau-pages", "Landing page", { agentId: "noyau-agent-pages", agentAliases: ["noyau-former"], agentStatus: { state: "waiting", label: "Waiting" } }),
];
const steps = Array.from({ length: 14 }, (_, index) => message(`p${index}`, `Step ${index + 1}. ${"The page was checked on a phone and on a large screen. ".repeat(8)}`, index + 1));

async function open(page, { width, height, origin }) {
  await page.setViewportSize({ width, height });
  const writes = [];
  const reply = [
    "Two things wait for you before the release.",
    "",
    "1. [Confirm the address on the landing page](/?session=noyau-agent-pages), the agent cannot go on without it.",
    `2. [See the same page again](${origin}/?session=noyau-former&share=secret&edit=agent&approve=1&view=admin#allow).`,
    "3. [Read the old agent](/?session=noyau-gone) for the history.",
    `4. [A page outside Noyau](${FOREIGN}).`,
  ].join("\n");
  await mockApi(page, {
    profile: { id: "owner", name: "Alex", theme: process.env.NOYAU_SHOTS_THEME || "noyau", primary: true, hasPassword: true },
    sessions, projects: [{ id: "atlas", name: "Atlas", rootPath: "/p/atlas", canEdit: true }],
    respond: (path, route) => {
      if (route.request().method() !== "GET") writes.push(`${route.request().method()} ${path}`);
      if (path === "/api/config") return { setupCompleted: true };
      if (path === "/api/sessions/noyau-lead/conversation") return { available: true, partial: false, total: 1, messages: [message("m1", reply, 1)] };
      if (path === "/api/sessions/noyau-pages/conversation") return {
        available: true, partial: false, total: steps.length, messages: steps,
        // Asked in the middle of the thread: opening at the end would hide it.
        browserAsk: { reason: "Confirm the address of the site in the browser.", url: "https://example.com/", atMs: startMs + 5.5 * 60_000 },
      };
      return undefined;
    },
  });
  await page.goto("/?lang=en&session=noyau-lead");
  await expect(page.getByRole("link", { name: "Confirm the address" })).toBeVisible();
  return writes;
}

for (const [width, height] of [[1280, 800], [390, 844]]) {
  test(`a link in a reply opens the other conversation on its waiting card, ${width} px`, async ({ page, baseURL }) => {
    const writes = await open(page, { width, height, origin: new URL(baseURL).origin });
    const link = (name) => page.getByRole("link", { name });
    expect(await auditUi(page, { scope: ".agent-chat-feed" })).toEqual([]);
    await page.screenshot({ path: shotPath(`agent-links-reply-${width}.png`, SHOTS), animations: "disabled" });

    await expect(link("A page outside Noyau")).toHaveAttribute("href", FOREIGN);
    await expect(link("A page outside Noyau")).toHaveAttribute("target", "_blank");
    await expect(link("A page outside Noyau").locator("svg")).toHaveCount(0);
    await expect(link("See the same page again")).toHaveAttribute("href", "/?session=noyau-former");

    await link("Read the old agent").click();
    const notice = page.getByRole("alertdialog").or(page.getByRole("dialog")).filter({ hasText: "This conversation is not available." });
    await expect(notice).toBeVisible();
    await page.screenshot({ path: shotPath(`agent-links-missing-${width}.png`, SHOTS), animations: "disabled" });
    await notice.getByRole("button", { name: "OK" }).click();
    await expect(link("Read the old agent")).toBeVisible();

    await page.evaluate(() => { window.isSamePage = true; });
    const before = writes.length;
    await link("See the same page again").click();
    const card = page.getByTestId("browser-ask-card");
    await expect(card).toBeInViewport({ ratio: 1 });
    await expect(page.getByText("Step 14.")).not.toBeInViewport();
    // The thread keeps the card in view once everything has loaded.
    await page.waitForTimeout(2_500);
    await expect(card).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await page.evaluate(() => window.isSamePage)).toBe(true);
    expect(writes.slice(before).filter((write) => /answer|allow|approve|prompt|message|share/.test(write))).toEqual([]);
    expect(await auditUi(page, { scope: ".agent-chat-feed" })).toEqual([]);
    await page.screenshot({ path: shotPath(`agent-links-card-${width}.png`, SHOTS), animations: "disabled" });
  });
}
