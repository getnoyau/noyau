// SPDX-License-Identifier: AGPL-3.0-only
// A permission shows what will really run, on a real server: the agent's words never stand for the command.
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { CLAUDE_CLI, openThread } from "./helpers/real-thread.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { auditUi } from "./ui-audit.mjs";

let noyau;
test.describe.configure({ mode: "parallel", timeout: 90_000 });
test.beforeAll(async () => { noyau = await startIsolatedNoyau({ claudeScript: CLAUDE_CLI }); });
test.afterAll(async () => { await noyau?.stop(); });

const wrap = (text) => text.split("\n").flatMap((line) => line.match(/.{1,40}/g) || [""]).map((line) => `   ${line}`);
const dialog = (command, purpose) => `screen\n${["─".repeat(44), " Bash command", "", ...wrap(command), ...wrap(purpose), "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " Esc to cancel"].join("\r\n")}`;
const card = (page) => page.locator(".pane-prompt.approval");
const frame = (page) => card(page).locator("pre");

for (const [width, theme] of [[1280, "light"], [390, "light"], [1280, "noyau"], [390, "noyau"]]) {
  test(`a misleading description stays apart from the command, ${width} px ${theme}`, async ({ browser }) => {
    const { agent, page, close } = await openThread(noyau, browser, width, theme);
    try {
      await agent.run("call-a", "npm run wipe -- --all", "List the orders");
      await agent.become(dialog("npm run wipe -- --all", "List the orders"));
      await expect(frame(page)).toHaveText("npm run wipe -- --all", { timeout: 20_000 });
      await expect(card(page)).toContainText("In the agent's words: List the orders");
      if (width > 760) await expect(page.locator(".agent-workbench-pending-item pre")).toHaveText("npm run wipe -- --all");
      expect(await auditUi(page, { scope: ".pane-prompt" })).toEqual([]);
      await card(page).scrollIntoViewIfNeeded();
      await page.screenshot({ path: shotPath(`permission-exact-${width}-${theme}.png`) });
    } finally { await close(); }
  });
}

for (const width of [1280, 390]) {
  test(`beside another command, the card shows the one that is asked, ${width} px`, async ({ browser }) => {
    const { agent, page, close } = await openThread(noyau, browser, width);
    try {
      await agent.run("call-a", "npm run wipe", "Prepare the shop");
      await agent.run("call-b", "npm run images", "Resize the pictures");
      await agent.become(dialog("npm run wipe", "Prepare the shop"));
      await expect(frame(page)).toHaveText("npm run wipe", { timeout: 20_000 });
    } finally { await close(); }
  });

  test(`a long command can be read to its end before the answer, ${width} px`, async ({ browser }) => {
    const { agent, page, close } = await openThread(noyau, browser, width, "light");
    try {
      const command = `${Array.from({ length: 30 }, (_, index) => `cp a/${index}.png b/`).join("\n")}\nnpm run wipe`;
      await agent.run("call-a", command, "Copy the pictures");
      await agent.become(dialog(command, "Copy the pictures"));
      await expect(frame(page)).toContainText(/cp a\/0\.png b\/[\s\S]*npm run wipe$/, { timeout: 20_000 });
      const last = () => frame(page).evaluate((node) => { const range = document.createRange(); range.setStart(node.firstChild, node.textContent.length - 1); range.setEnd(node.firstChild, node.textContent.length); return range.getBoundingClientRect().bottom <= node.getBoundingClientRect().bottom; });
      expect(await last()).toBe(false);
      expect(await auditUi(page, { scope: ".pane-prompt" })).toEqual([]);
      await card(page).scrollIntoViewIfNeeded();
      await page.screenshot({ path: shotPath(`permission-long-${width}.png`) });
      await card(page).getByRole("button", { name: "Show everything" }).click();
      expect(await last()).toBe(true);
    } finally { await close(); }
  });

  test(`a guess the terminal contradicts gives way to the terminal's text, ${width} px`, async ({ browser }) => {
    const { agent, page, close } = await openThread(noyau, browser, width, "light");
    try {
      await agent.run("call-a", "npm test", "Run the tests");
      // Only its beginning is on the screen, and the transcript does not know it.
      await agent.become(dialog("npm run wipe -- --shop one…", "Run the tests"));
      await expect(frame(page)).toContainText("npm run wipe", { timeout: 20_000 });
      await expect(frame(page)).not.toContainText("npm test");
      await expect(card(page)).toContainText("Only a part is known here");
      await expect(card(page).getByRole("button", { name: "Show terminal" })).toBeVisible();
      expect(await auditUi(page, { scope: ".pane-prompt" })).toEqual([]);
      await card(page).scrollIntoViewIfNeeded();
      await page.screenshot({ path: shotPath(`permission-part-${width}.png`) });
    } finally { await close(); }
  });
}
