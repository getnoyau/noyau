// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { shotPath } from "./helpers/shots.mjs";

// Missions that never stall, on a real isolated server with short timings: an idle agent on an unfinished mission is nudged,
// a blocked feature shows its answer card in the Missions view, and the answer reaches the agent.
test.use({ ignoreHTTPSErrors: true, serviceWorkers: "block" });
test.setTimeout(120_000);

// The agent only records what it is told.
const AGENT = "#!/bin/sh\nwhile IFS= read -r line; do printf '%s\\n' \"$line\" >> \"$HOME/agent-input.log\"; done\n";

test("an idle agent is nudged, a blocked feature asks the founder, and the answer reaches the agent", async ({ browser }) => {
  const noyau = await startIsolatedNoyau({ claudeScript: AGENT, env: { NOYAU_MISSION_TICK_MS: "1000", NOYAU_MISSION_IDLE_MS: "4000", NOYAU_MISSION_STALL_MS: "3600000" } });
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport: { width: 1280, height: 860 } });
  const heard = () => fs.readFile(path.join(noyau.directory, "agent-input.log"), "utf8").catch(() => "");
  try {
    await noyau.login(context);
    await context.addInitScript(() => localStorage.setItem("noyau:lang", "en"));
    const repo = path.join(noyau.directory, "repo");
    await fs.mkdir(repo);
    const { project } = await noyau.api(context, "POST", "/api/projects", { name: "Site", rootPath: repo });
    const agentId = await noyau.createSession(context, "Builder", project.id, repo);
    const board = `/api/projects/${project.id}/tracking/site`;
    const feature = (body) => noyau.api(context, "PUT", `${board}/features`, { agentId, agentName: "Builder", ...body });
    await feature({ feature: "Design", status: "done", commit: "abcdef1" });
    await feature({ feature: "Build pages", status: "inProgress" });
    await feature({ feature: "Launch", status: "planned" });

    // Idle on an unfinished mission: the agent is told where to continue, and how to ask for the founder.
    await expect.poll(heard, { timeout: 30_000 }).toContain('continue with "Build pages"');
    expect(await heard()).toContain("--status blocked --question");

    // A blocked feature carries a question: it shows as an answer card with buttons, and the card is the only thing waiting.
    await feature({ feature: "Launch", status: "blocked", question: "Which domain do we launch on?", choices: "example.com|example.org" });
    const asked = () => noyau.api(context, "GET", "/api/notifications/feed").then((feed) => (feed.items || []).filter((item) => item.title === "Your answer is needed"));
    await expect.poll(async () => (await asked()).length, { timeout: 20_000 }).toBe(1);
    const page = await context.newPage();
    for (const [width, height] of [[1280, 860], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await page.goto(`${noyau.url}/?view=missions`);
      const card = page.getByTestId("mission-answer-card");
      await expect(card).toContainText("Which domain do we launch on?", { timeout: 30_000 });
      await expect(card.getByRole("button", { name: "example.com" })).toBeVisible();
      await expect(page.getByTestId("mission-feature-state").filter({ hasText: "Waiting for you" })).toHaveCount(1);
      await expect(page.getByTestId("mission-feature-state").filter({ hasText: "Stalled" })).toHaveCount(1, { timeout: 20_000 }); // a board change clears the mark; the agent stays idle, so it is nudged and marked again
      // One way to answer: the card. The footer button only opens the conversation.
      await expect(page.getByRole("button", { name: "Reply", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Open conversation" })).toHaveCount(1);
      expect(await auditUi(page, { scope: ".missions-page" }), `${width}px`).toEqual([]);
      await page.screenshot({ path: shotPath(`mission-answer-${width}.png`, process.env.NOYAU_SHOTS_DIR), fullPage: true });
    }

    // The answer: the card goes, the feature is back in progress, and the agent hears it.
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto(`${noyau.url}/?view=missions`);
    await page.getByTestId("mission-answer-card").getByRole("button", { name: "example.org" }).click();
    await expect(page.getByTestId("mission-answer-card")).toHaveCount(0, { timeout: 20_000 });
    await expect.poll(heard, { timeout: 20_000 }).toContain("The founder answered your question on \"Launch\"");
    expect(await heard()).toContain("example.org");
    expect(await asked(), "the answered question leaves the inbox").toHaveLength(0);
    const after = await noyau.api(context, "GET", board);
    expect(after.features.find((item) => item.title === "Launch").status).toBe("inProgress");
  } finally {
    await context.close();
    await noyau.stop();
  }
});
