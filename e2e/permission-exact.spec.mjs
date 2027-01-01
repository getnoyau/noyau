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

for (const [width, theme] of [[1280, "noyau"]]) {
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

