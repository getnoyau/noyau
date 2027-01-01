// SPDX-License-Identifier: AGPL-3.0-only
// The card at the bottom of the sidebar says what another agent waits for, on a real server: never its raw terminal menu.
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { CLAUDE_CLI, openThread } from "./helpers/real-thread.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { auditUi } from "./ui-audit.mjs";

// One agent waits at a time: the card shows the latest one only.
test.describe.configure({ mode: "serial", timeout: 120_000 });

for (const [width, theme] of [[1280, "noyau"], [390, "light"]]) {
  test(`the card names the command another agent asks about, and only opens it, ${width} px`, async ({ browser }) => {
    const noyau = await startIsolatedNoyau({ claudeScript: CLAUDE_CLI });
    let asking; let reading;
    try {
      asking = await openThread(noyau, browser, width, theme);
      await asking.agent.run("call-ask", "npm run migrate", "Migrate the shop data");
      // This terminal keeps its older menus on the screen, above the open one.
      await asking.agent.become("menu");
      await expect(asking.page.locator(".pane-prompt pre")).toHaveText("npm run migrate", { timeout: 20_000 });
      await asking.page.close();
      reading = await openThread(noyau, browser, width, theme);
      const { page } = reading;
      if (width < 760) {
        await page.locator(".terminal-back").click();
        await page.getByRole("button", { name: "Menu", exact: true }).first().click();
      }
      const card = page.getByTestId("sidebar-waiting").filter({ visible: true });
      await expect(card.locator(".nysb-ask > span")).toHaveText("npm run migrate", { timeout: 30_000 });
      await card.locator(".nysb-ask").click();
      await expect(card.locator("p")).toHaveText("npm run migrate");
      expect(await auditUi(page, { scope: ".nysb-status" })).toEqual([]);
      await page.screenshot({ path: shotPath(`waiting-banner-open-${width}.png`) });
      await card.locator(".nysb-ask").click();
      await page.screenshot({ path: shotPath(`waiting-banner-${width}.png`) });
      // Its button opens the conversation, where the question is still open: nothing was answered.
      const answers = [];
      page.on("request", (sent) => { if (sent.url().includes("/prompt-answer")) answers.push(sent.url()); });
      await card.getByRole("button", { name: /^Answer: / }).click();
      await expect(page.locator(".pane-prompt pre").filter({ visible: true })).toHaveText("npm run migrate", { timeout: 20_000 });
      expect(answers).toEqual([]);
    } finally { await reading?.close(); await asking?.close(); await noyau.stop(); }
  });
}
