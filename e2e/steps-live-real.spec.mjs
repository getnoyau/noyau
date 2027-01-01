// SPDX-License-Identifier: AGPL-3.0-only
// Steps of a conversation on a real server and a real link: they end on screen when they end, and a lost link is said.
import { test, expect } from "@playwright/test";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { CLAUDE_CLI, openThread } from "./helpers/real-thread.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { sideBySide } from "./helpers/side-by-side.mjs";
import { auditUi } from "./ui-audit.mjs";

const ENDS_WITHIN_MS = 2_000;
let noyau;
test.describe.configure({ mode: "parallel", timeout: 150_000 });
test.beforeAll(async () => { noyau = await startIsolatedNoyau({ claudeScript: CLAUDE_CLI }); });
test.afterAll(async () => { await noyau?.stop(); });

const openAgent = (...args) => openThread(noyau, ...args);

// During a cut, the time of the agent stands still wherever it is shown.
async function expectStill(page) {
  const clocks = page.locator(".ny-working-elapsed:visible");
  await expect(clocks).not.toHaveCount(0);
  const before = await clocks.allTextContents();
  await page.waitForTimeout(3_500);
  expect(await clocks.allTextContents()).toEqual(before);
  return before;
}

// The header names the link on a computer, and only its loss on a phone.
const linkSaid = (page, width) => page.locator(width < 760 ? ".ny-m-thead-offline" : ".ny-sub-connection");

// Each scenario lasts as long as the silences it covers: a computer and a phone live it side by side, each on its own agent.
const atBothWidths = (run) => sideBySide([1280, 390], run, (width) => `${width} px`);

test("a cut link is said instead of a spinner, and the end shows once it is back", async ({ browser }) => {
  await atBothWidths(async (width) => {
    const { agent, page, link, row, spinning, endsAfter, close } = await openAgent(browser, width);
    try {
      await agent.run("call-cut", "npm run build", "Build the shop");
      await expect(spinning("npm run build")).toHaveCount(1, { timeout: 20_000 });
      const heightBefore = (await row("npm run build").boundingBox()).height;
      const cutAtMs = Date.now();
      link.cut();
      // A cut this short often heals by itself: nothing is said of it.
      await page.waitForTimeout(7_000);
      await expect(linkSaid(page, width).filter({ hasText: "Reconnecting" })).toHaveCount(0);
      await expect(row("npm run build")).not.toContainText("Connection lost");
      await expect(row("npm run build")).toContainText("Connection lost. Last known state at", { timeout: 9_000 });
      console.log(`link ${width}: said lost after ${Date.now() - cutAtMs} ms`);
      // Same moment, same reading: the header does not say the opposite of the step.
      await expect(linkSaid(page, width)).toHaveText(/Reconnecting…$/, { timeout: 500 });
      await expect(linkSaid(page, width)).not.toHaveClass(/is-lost/);
      await expect(spinning("npm run build")).toHaveCount(0);
      expect((await row("npm run build").boundingBox()).height).toBe(heightBefore);
      await expect(row("npm run build").locator(".tool-status.lost svg > *")).not.toHaveCount(0);
      expect(await auditUi(page, { scope: ".tool-group" })).toEqual([]);
      await page.screenshot({ path: shotPath(`steps-lost-${width}.png`) });
      const stopped = await expectStill(page);
      await agent.result("call-cut", "built in 9 s");
      await page.waitForTimeout(4_500);
      const backAtMs = Date.now();
      link.restore();
      await expect(row("npm run build")).not.toContainText("Connection lost", { timeout: 6_000 });
      await expect(row("npm run build")).toContainText("built in 9 s");
      if (width < 760) await expect(linkSaid(page, width)).toHaveCount(0, { timeout: 15_000 });
      else await expect(linkSaid(page, width)).toHaveText(/Connected$/, { timeout: 15_000 });
      await expect.poll(() => page.locator(".ny-working-elapsed:visible").allTextContents(), { timeout: 5_000 }).not.toEqual(stopped);
      console.log(`link ${width}: right again after ${Date.now() - backAtMs} ms, step ended ${await endsAfter("npm run build", backAtMs)} ms`);
    } finally { await close(); }
  });
});

test("a background command stays marked until it really ends", async ({ browser }) => {
  await atBothWidths(async (width) => {
    const { agent, page, row, close } = await openAgent(browser, width);
    try {
      await agent.run("call-bg", "npx playwright test", "Run the browser tests", { run_in_background: true });
      await agent.print("b1", "Running 90 tests using 2 workers\n");
      await agent.result("call-bg", "Command running in background with ID: b1. Output is being written to: /tmp/x");
      const status = row("npx playwright test").locator(".tool-status");
      await expect(status).toContainText("in background", { timeout: 20_000 });
      await expect(row("npx playwright test")).toContainText("Running 90 tests using 2 workers");
      await expect(page.locator(".tool-group-background")).toHaveText("1 in background");
      expect(await auditUi(page, { scope: ".tool-group" })).toEqual([]);
      await page.screenshot({ path: shotPath(`steps-background-${width}.png`) });
      const endedAtMs = Date.now();
      await agent.notify("call-bg");
      await expect(status).not.toContainText("in background", { timeout: 10_000 });
      expect(Date.now() - endedAtMs).toBeLessThanOrEqual(ENDS_WITHIN_MS);
    } finally { await close(); }
  });
});
