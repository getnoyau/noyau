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

const permission = (command, left) => `screen\n${["─".repeat(44), " Bash command", "", `   ${command}`, "", "⚠ Claude Code will automatically block this", `request in ${left}, to avoid holding up an`, "unattended session", "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " Esc to cancel"].join("\r\n")}`;

test("the cross clears one permission, not the agent's next one", async ({ browser }) => {
  const noyau = await startIsolatedNoyau({ claudeScript: CLAUDE_CLI });
  let asking; let reading;
  try {
    asking = await openThread(noyau, browser, 1280);
    const agentId = new URL(asking.page.url()).searchParams.get("session");
    await asking.agent.run("call-a", "npm run migrate", "");
    await asking.agent.become(permission("npm run migrate", "1:38"));
    await expect(asking.page.locator(".pane-prompt pre")).toHaveText("npm run migrate", { timeout: 20_000 });
    await asking.page.close();
    reading = await openThread(noyau, browser, 1280);
    const { page } = reading;
    const text = page.getByTestId("sidebar-waiting").locator(".nysb-ask > span");
    // Reads the inbox now instead of at its next turn.
    const reads = async () => { const read = page.waitForResponse((response) => response.url().endsWith("/api/inbox")); await page.evaluate(() => window.dispatchEvent(new Event("noyau:inbox-refresh"))); return (await read).json(); };
    await expect(text).toHaveText("npm run migrate", { timeout: 30_000 });
    // What an older version saved for this agent hides nothing.
    await page.evaluate((id) => localStorage.setItem("noyau:inbox-dismissed", JSON.stringify({ [`${id}|prompt|`]: 1 })), agentId);
    await reads();
    await expect(text).toHaveText("npm run migrate");
    await page.getByTestId("sidebar-waiting").locator(".nysb-dismiss").click();
    await expect(text).toHaveCount(0);

    await asking.agent.become(permission("npm run migrate", "59s"));
    // Long enough for the terminal to be drawn again and read after the server's short cache.
    await page.waitForTimeout(6_000);
    for (let turn = 0; turn < 2; turn += 1) { expect((await reads()).items.map((item) => item.text)).toContain("npm run migrate"); await page.waitForTimeout(3_000); }
    await expect(text).toHaveCount(0);

    await asking.agent.result("call-a", "done");
    await asking.agent.run("call-b", "npm run wipe", "");
    await asking.agent.become(permission("npm run wipe", "1:38"));
    await expect(async () => { await reads(); await expect(text).toHaveText("npm run wipe", { timeout: 1_000 }); }).toPass({ timeout: 30_000 });
  } finally { await reading?.close(); await asking?.close(); await noyau.stop(); }
});
