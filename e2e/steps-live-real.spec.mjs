// SPDX-License-Identifier: AGPL-3.0-only
// Steps of a conversation on a real server and a real link: they end on screen when they end, and a lost link is said.
import { test, expect, request } from "@playwright/test";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { startIsolatedNoyau, TOKEN } from "./isolated-noyau.mjs";
import { flakyLink } from "./helpers/flaky-link.mjs";
import { shotPath } from "./helpers/shots.mjs";
import { auditUi } from "./ui-audit.mjs";

const ENDS_WITHIN_MS = 2_000;
// Draws what Claude Code draws: a turn in progress as long as the test has not said "idle".
const CLI = `#!${process.execPath}
const fs = require("fs"), path = require("path"), argv = process.argv.slice(2);
if (argv.includes("--version")) { console.log("2.1.358 (Claude Code)"); process.exit(0); }
const rule = "─".repeat(50);
const MENU = ["Bash command", "  npm run migrate", "Do you want to proceed?", "❯ 1. Yes", "  2. No, and tell Claude what to do differently (esc)", "", "Esc to cancel"];
const draw = () => { let state = ""; try { state = fs.readFileSync(path.join(process.cwd(), "state"), "utf8"); } catch {} const idle = state === "idle"; if (state === "menu") return process.stdout.write("\\x1b[2J\\x1b[H" + MENU.join("\\n")); process.stdout.write("\\x1b[2J\\x1b[H" + ["Ready", idle ? "" : "✻ Working… (6s · ↓ 48 tokens)", rule, "❯ ", rule, idle ? "  ? for shortcuts" : "  esc to interrupt"].filter(Boolean).join("\\n")); };
process.stdin.setRawMode?.(true); process.stdin.resume(); draw(); setInterval(draw, 500);
`;

let noyau;
test.describe.configure({ mode: "parallel", timeout: 150_000 });
test.beforeAll(async () => { noyau = await startIsolatedNoyau({ claudeScript: CLI }); });
test.afterAll(async () => { await noyau?.stop(); });

// Neither wheel nor clock on a command that has not started: it waits for the reader.
async function expectWaiting({ page, row, spinning }) {
  await expect(row("npm run migrate").locator(".tool-status")).toHaveText("waiting for you", { timeout: 10_000 });
  await expect(spinning("npm run migrate")).toHaveCount(0);
  await expect(row("npm run migrate").locator(".tool-clock")).toHaveCount(0);
  await expect(page.locator(".tool-chip.waiting > svg:last-child > *")).not.toHaveCount(0);
}

async function openAgent(browser, width, theme = "noyau") {
  const isPhone = width < 760;
  const link = await flakyLink(Number(new URL(noyau.url).port));
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport: { width, height: 844 }, hasTouch: isPhone, isMobile: isPhone });
  await noyau.login(context);
  await noyau.api(context, "PUT", "/api/setup", { completed: true });
  await context.addInitScript((value) => { localStorage.setItem("noyau:lang", "en"); localStorage.setItem("noyau:onboarding-dismissed", "1"); localStorage.setItem("noyau:theme", value); }, theme);
  // The profile's theme wins over the browser's.
  await noyau.api(context, "PATCH", "/api/profiles/admin", { theme });
  const cwd = await fs.realpath(await fs.mkdtemp(path.join(noyau.directory, "work-")));
  const id = await noyau.createSession(context, `Atlas ${path.basename(cwd).slice(-6)}`, null, cwd);
  const sid = randomUUID();
  const slug = cwd.replace(/[^a-zA-Z0-9]/g, "-");
  const folder = path.join(noyau.directory, ".claude", "projects", slug);
  const root = path.join(process.platform === "darwin" ? "/private/tmp" : "/tmp", `claude-${os.userInfo().uid}`, slug);
  const tasks = path.join(root, sid, "tasks");
  await fs.mkdir(folder, { recursive: true });
  await fs.mkdir(tasks, { recursive: true });
  const write = (entry) => fs.appendFile(path.join(folder, `${sid}.jsonl`), `${JSON.stringify({ timestamp: new Date().toISOString(), sessionId: sid, ...entry })}\n`);
  const agent = {
    ask: (text) => write({ type: "user", message: { role: "user", content: text } }),
    run: (callId, command, description, extra = {}) => write({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: callId, name: "Bash", input: { command, description, ...extra } }] } }),
    result: (callId, content) => write({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: callId, content }] } }),
    notify: (callId) => write({ type: "queue-operation", operation: "enqueue", content: `<task-notification>\n<task-id>b1</task-id>\n<tool-use-id>${callId}</tool-use-id>\n<status>completed</status>\n<summary>Background command completed (exit code 0)</summary>\n</task-notification>` }),
    print: (name, text) => fs.writeFile(path.join(tasks, `${name}.output`), text),
    // "idle", "menu" (a permission is asked) or "" (at work).
    become: (state) => fs.writeFile(path.join(cwd, "state"), state),
  };
  await agent.ask("Check the shop before the release");
  // Claude Code names its conversation through this hook.
  const hooks = await request.newContext({ baseURL: noyau.url, ignoreHTTPSErrors: true, extraHTTPHeaders: { Authorization: `Bearer ${TOKEN}` } });
  const named = await hooks.post("/api/hooks/notify", { data: { source: "claude", sessionId: id, event: { hook_event_name: "SessionStart", source: "startup", session_id: sid, transcript_path: path.join(folder, `${sid}.jsonl`) } } });
  expect(named.ok()).toBe(true);
  await hooks.dispose();
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await page.goto(`https://127.0.0.1:${link.port}/?session=${id}`);
  const thread = page.locator(".agent-chat-feed");
  await expect(thread).toContainText("Check the shop before the release", { timeout: 30_000 });
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  const row = (title) => thread.locator(".tool-row", { hasText: title });
  const spinning = (title) => row(title).locator(".tool-status.running");
  // Really ended: a lost link hides the spinner too.
  const endsAfter = async (title, sinceMs, within = 20_000) => { await expect(row(title).locator(".tool-status.ok")).toHaveCount(1, { timeout: within }); return Date.now() - sinceMs; };
  const close = async () => { await context.close(); link.close(); await fs.rm(root, { recursive: true, force: true }); };
  return { agent, page, cdp, link, row, spinning, endsAfter, close };
}

// The header names the link on a computer, and only its loss on a phone.
const linkSaid = (page, width) => page.locator(width < 760 ? ".ny-m-thead-offline" : ".ny-sub-connection");

for (const width of [1280, 390]) {
  test(`a step ends on screen within two seconds, and says what it does, ${width} px`, async ({ browser }) => {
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

  test(`a cut link is said instead of a spinner, and the end shows once it is back, ${width} px`, async ({ browser }) => {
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
      await agent.result("call-cut", "built in 9 s");
      await page.waitForTimeout(8_000);
      const backAtMs = Date.now();
      link.restore();
      await expect(row("npm run build")).not.toContainText("Connection lost", { timeout: 6_000 });
      await expect(row("npm run build")).toContainText("built in 9 s");
      if (width < 760) await expect(linkSaid(page, width)).toHaveCount(0, { timeout: 15_000 });
      else await expect(linkSaid(page, width)).toHaveText(/Connected$/, { timeout: 15_000 });
      console.log(`link ${width}: right again after ${Date.now() - backAtMs} ms, step ended ${await endsAfter("npm run build", backAtMs)} ms`);
    } finally { await close(); }
  });

  test(`a phone locked during a step is right as soon as it opens, ${width} px`, async ({ browser }) => {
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

  test(`a background command stays marked until it really ends, ${width} px`, async ({ browser }) => {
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

  test(`a hidden page is right as soon as it is looked at again, ${width} px`, async ({ browser }) => {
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

  test(`a command cut with its session is interrupted, one that waits for a permission is not, ${width} px`, async ({ browser }) => {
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

  test(`beside a running command, only the one that asks says it waits, then runs once allowed, ${width} px`, async ({ browser }) => {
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
      await expect(page.locator(".pane-prompt-context")).toHaveText("Migrate the shop data");
      expect((await row("npm run migrate").boundingBox()).height).toBe(heightBefore);
      expect(await auditUi(page, { scope: ".tool-group" })).toEqual([]);
      await page.screenshot({ path: shotPath(`steps-permission-${width}-light.png`) });
      await agent.become("");
      await expect(spinning("npm run migrate")).toHaveCount(1, { timeout: 10_000 });
      const endedAtMs = Date.now();
      await agent.result("call-ask", "migrated");
      expect(await endsAfter("npm run migrate", endedAtMs)).toBeLessThanOrEqual(ENDS_WITHIN_MS);
    } finally { await close(); }
  });

  test(`a cut link reads well in the light theme, ${width} px`, async ({ browser }) => {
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
}
