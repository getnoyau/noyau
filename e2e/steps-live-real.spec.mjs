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

// Neither wheel nor clock on a command that has not started: it waits for the reader.
async function expectWaiting({ page, row, spinning }) {
  await expect(row("npm run migrate").locator(".tool-status")).toHaveText("waiting for you", { timeout: 10_000 });
  await expect(spinning("npm run migrate")).toHaveCount(0);
  await expect(row("npm run migrate").locator(".tool-clock")).toHaveCount(0);
  await expect(page.locator(".tool-chip.waiting > svg:last-child > *")).not.toHaveCount(0);
}

const clockOf = async (line) => { const [minutes, seconds] = (await line.locator(".tool-clock").textContent()).split(":").map(Number); return minutes * 60 + seconds; };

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

test("a step ends on screen within two seconds, and says what it does", async ({ browser }) => {
  await atBothWidths(async (width) => {
    const { agent, page, row, spinning, endsAfter, close } = await openAgent(browser, width);
    try {
      const delays = [];
      for (let turn = 1; turn <= 5; turn += 1) {
        const command = `npm test -- part-${turn}`;
        await agent.run(`call-${turn}`, command, "Run the shop tests");
        await agent.print(`f${turn}`, `PASS cart.test.js\nRunning part ${turn} of 5\n`);
        await expect(spinning(command)).toHaveCount(1, { timeout: 20_000 });
        // Ends at different moments of the reading period.
        await page.waitForTimeout(2_000 + turn * 700);
        if (turn === 1) {
          await expect(row(command).locator(".tool-run-line")).toHaveText(/Run the shop tests.*Running part 1 of 5/);
          const left = (selector) => row(command).locator(selector).evaluate((node) => node.getBoundingClientRect().left);
          expect(Math.abs(await left(".tool-run-line") - await left(".tool-title"))).toBeLessThanOrEqual(1);
          await expect(row(command).locator(".tool-clock")).toHaveText(/^00:0\d$/);
          expect(await auditUi(page, { scope: ".tool-group" })).toEqual([]);
          await page.screenshot({ path: shotPath(`steps-running-${width}.png`) });
        }
        const heightBefore = (await row(command).boundingBox()).height;
        // The last one ends as the agent goes idle.
        if (turn === 5) await agent.become("idle");
        const endedAtMs = Date.now();
        await agent.result(`call-${turn}`, "PASS\n12 tests passed");
        delays.push(await endsAfter(command, endedAtMs));
        expect((await row(command).boundingBox()).height).toBe(heightBefore);
      }
      console.log(`steps ${width}: ended on screen after ${delays.join(", ")} ms`);
      expect(Math.max(...delays)).toBeLessThanOrEqual(ENDS_WITHIN_MS);
    } finally { await close(); }
  });
});

test("a cut link is said instead of a spinner, and the end shows once it is back", async ({ browser }) => {
  await atBothWidths(async (width) => {
    const { agent, page, link, row, spinning, endsAfter, close } = await openAgent(browser, width);
    try {
      await agent.run("call-cut", "npm run build", "Build the shop");
      await expect(spinning("npm run build")).toHaveCount(1, { timeout: 20_000 });
      const heightBefore = (await row("npm run build").boundingBox()).height;
      const cutAtMs = Date.now();
      link.cut();
      await expect(row("npm run build")).toContainText("Connection lost. Last known state at", { timeout: 9_000 });
      console.log(`link ${width}: said lost after ${Date.now() - cutAtMs} ms`);
      // Same moment, same reading: the header does not say the opposite of the step.
      await expect(linkSaid(page, width)).toHaveText(/Reconnecting…$/, { timeout: 500 });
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

test("a phone locked during a step is right as soon as it opens", async ({ browser }) => {
  await atBothWidths(async (width) => {
    const { agent, cdp, link, row, spinning, endsAfter, close } = await openAgent(browser, width);
    try {
      await agent.run("call-lock", "npm run deploy", "Deploy the shop");
      await expect(spinning("npm run deploy")).toHaveCount(1, { timeout: 20_000 });
      link.cut();
      await cdp.send("Page.setWebLifecycleState", { state: "frozen" });
      await agent.result("call-lock", "deployed");
      await new Promise((resolve) => { setTimeout(resolve, 25_000); });
      link.restore();
      const openedAtMs = Date.now();
      await cdp.send("Page.setWebLifecycleState", { state: "active" });
      const delay = await endsAfter("npm run deploy", openedAtMs);
      console.log(`lock ${width}: right ${delay} ms after opening`);
      expect(delay).toBeLessThanOrEqual(4_000);
      await expect(row("npm run deploy")).not.toContainText("Connection lost");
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

test("a hidden page is right as soon as it is looked at again", async ({ browser }) => {
  await atBothWidths(async (width) => {
    const { agent, page, row, spinning, endsAfter, close } = await openAgent(browser, width);
    try {
      await agent.run("call-hide", "npm run lint", "Check the style");
      await expect(spinning("npm run lint")).toHaveCount(1, { timeout: 20_000 });
      const show = (state) => page.evaluate((value) => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => value });
        Object.defineProperty(document, "hidden", { configurable: true, get: () => value === "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
      }, state);
      let asked = 0;
      await show("hidden");
      await page.waitForTimeout(1_500);
      page.on("request", (sent) => { if (sent.url().includes("/running-tools")) asked += 1; });
      await agent.result("call-hide", "clean");
      await page.waitForTimeout(6_000);
      expect(asked).toBe(0);
      const seenAtMs = Date.now();
      await show("visible");
      expect(await endsAfter("npm run lint", seenAtMs)).toBeLessThanOrEqual(ENDS_WITHIN_MS);
      await expect(row("npm run lint")).not.toContainText("Connection lost");
    } finally { await close(); }
  });
});

test("a command cut with its session is interrupted, one that waits for a permission is not", async ({ browser }) => {
  await atBothWidths(async (width) => {
    const [cut, asking] = await Promise.all([openAgent(browser, width), openAgent(browser, width)]);
    try {
      await cut.agent.run("call-gone", "npm run watch", "Watch the files");
      await asking.agent.run("call-ask", "npm run migrate", "Migrate the shop data");
      await expect(cut.spinning("npm run watch")).toHaveCount(1, { timeout: 20_000 });
      await expect(asking.spinning("npm run migrate")).toHaveCount(1, { timeout: 20_000 });
      await cut.agent.become("idle");
      await asking.agent.become("menu");
      const sinceMs = Date.now();
      await cut.page.waitForTimeout(10_000);
      await expect(cut.spinning("npm run watch")).toHaveCount(1);
      await expect(cut.row("npm run watch").locator(".tool-status")).toHaveText("interrupted", { timeout: 60_000 });
      console.log(`cut ${width}: interrupted after ${Date.now() - sinceMs} ms`);
      await cut.page.screenshot({ path: shotPath(`steps-interrupted-${width}.png`) });
      // Well past the 30 s of silence, the question is still open: nothing was interrupted.
      await asking.page.waitForTimeout(Math.max(0, 55_000 - (Date.now() - sinceMs)));
      await expect(asking.page.locator(".agent-conversation")).toContainText("npm run migrate");
      await expect(asking.row("npm run migrate").locator(".tool-status")).not.toContainText("interrupted");
      await expectWaiting(asking);
      await asking.page.screenshot({ path: shotPath(`steps-permission-${width}.png`) });
    } finally { await cut.close(); await asking.close(); }
  });
});

test("beside a running command, only the one that asks says it waits, then runs once allowed", async ({ browser }) => {
  await atBothWidths(async (width) => {
    const asking = await openAgent(browser, width, "light");
    const { agent, page, row, spinning, endsAfter, close } = asking;
    try {
      await agent.run("call-ask", "npm run migrate", "Migrate the shop data");
      // Started after it: the latest running command is not the one that asks.
      await agent.run("call-other", "npm run images", "Resize the pictures");
      await expect(spinning("npm run migrate")).toHaveCount(1, { timeout: 20_000 });
      const heightBefore = (await row("npm run migrate").boundingBox()).height;
      await agent.become("menu");
      await expectWaiting(asking);
      await expect(spinning("npm run images")).toHaveCount(1);
      await expect(page.locator(".pane-prompt pre")).toHaveText("npm run migrate");
      // The narrow terminal cuts this choice; the card and the side panel show neither the cut nor the raw menu.
      await expect(page.locator(".pane-prompt-options button").last()).toContainText("No, and tell Claude what to do differently (esc)");
      if (width > 760) await expect(page.locator(".agent-workbench-pending-item")).toHaveText(/^Permission requested\s*npm run migrate\s*In the agent's words: Migrate the shop data\s*Answer$/i);
      expect((await row("npm run migrate").boundingBox()).height).toBe(heightBefore);
      expect(await auditUi(page, { scope: ".tool-group" })).toEqual([]);
      await page.screenshot({ path: shotPath(`steps-permission-${width}-light.png`) });
      // It waits long enough for the difference to show, then the reader allows it.
      await page.waitForTimeout(15_000);
      const images = () => clockOf(row("npm run images"));
      expect(await images()).toBeGreaterThanOrEqual(15);
      const allowedAtMs = Date.now();
      if (width > 760) await agent.become("");
      else { await page.locator(".pane-prompt-options button").first().click(); await agent.become(""); }
      await expect(spinning("npm run migrate")).toHaveCount(1, { timeout: 10_000 });
      const [asked, elapsed] = [await clockOf(row("npm run migrate")), Math.ceil((Date.now() - allowedAtMs) / 1000)];
      console.log(`clock ${width}: ${asked} s shown, ${elapsed} s after the answer, ${await images()} s for the other command`);
      expect(asked).toBeLessThanOrEqual(elapsed + 3);
      await page.waitForTimeout(3_000);
      await page.screenshot({ path: shotPath(`steps-allowed-${width}-light.png`) });
      const endedAtMs = Date.now();
      await agent.result("call-ask", "migrated");
      expect(await endsAfter("npm run migrate", endedAtMs)).toBeLessThanOrEqual(ENDS_WITHIN_MS);
      const ranForSeconds = Number((await row("npm run migrate").locator(".tool-status.ok").textContent()).match(/^(\d+) s$/)?.[1]);
      expect(ranForSeconds).toBeLessThanOrEqual(Math.ceil((endedAtMs - allowedAtMs) / 1000) + 3);
      // A page opened later shows the same thing: the server knows.
      await page.reload();
      await expect(row("npm run migrate").locator(".tool-status.ok")).toHaveText(`${ranForSeconds} s`, { timeout: 20_000 });
    } finally { await close(); }
  });
});

test("a cut link reads well in the light theme", async ({ browser }) => {
  await atBothWidths(async (width) => {
    const { agent, page, link, row, spinning, close } = await openAgent(browser, width, "light");
    try {
      await agent.run("call-cut", "npm run build", "Build the shop");
      await expect(spinning("npm run build")).toHaveCount(1, { timeout: 20_000 });
      link.cut();
      await expect(row("npm run build")).toContainText("Connection lost", { timeout: 9_000 });
      await expect(linkSaid(page, width)).toHaveText(/Reconnecting…$/, { timeout: 500 });
      expect(await auditUi(page, { scope: ".tool-group" })).toEqual([]);
      await page.screenshot({ path: shotPath(`steps-lost-${width}-light.png`) });
    } finally { await close(); }
  });
});
