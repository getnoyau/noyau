// SPDX-License-Identifier: AGPL-3.0-only
// Stop button on a real isolated server. The fake Claude does what the real one was seen doing (2.1.358): a queued
// message starts right after Escape, subagents ignore Escape, an unanswered message goes back to the input.
import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { startIsolatedNoyau } from "./isolated-noyau.mjs";
import { auditUi } from "./ui-audit.mjs";
import { waitForAnimations } from "./helpers/settle.mjs";

const FAKE_CLAUDE = `#!/usr/bin/env node
const fs = require("fs"), path = require("path");
const argv = process.argv.slice(2);
if (argv.includes("--version")) { console.log("2.1.358 (Claude Code)"); process.exit(0); }
const home = process.env.HOME, sid = argv[argv.indexOf("--session-id") + 1] || "none";
const base = path.join(home, ".claude/projects", process.cwd().replace(/[^a-zA-Z0-9]/g, "-"));
const child = path.join(base, sid, "subagents", "agent-a1.jsonl");
const line = (file, type, content, extra) => fs.appendFileSync(file, JSON.stringify({ type, timestamp: new Date().toISOString(), message: { role: type, content, ...extra } }) + "\\n");
const codex = argv.includes("--no-alt-screen");
let terminals = 0;
const TERMINAL = "1 background terminal running · /ps to view · /stop to close";
let input = "", working = "", queue = [], subagent = false, armed = false, note = "Ready";
const log = (text) => fs.appendFileSync(path.join(home, "turns.log"), text + "\\n");
const rule = "─".repeat(50);
// Like the real one, cuts long lines and leaves no old "esc to interrupt" in the scrollback, also after a resize.
const drawCodex = () => process.stdout.write("\\x1b[H" + [note, working ? "• Working (16s • esc to interrupt) · " + TERMINAL : terminals ? "  " + TERMINAL : "", rule, "› " + (input || "Ask Codex to do anything"), rule, "  GPT-6.3 Astra default · ~/work"].filter(Boolean).map((text) => text.slice(0, (process.stdout.columns || 80) - 1)).join("\\x1b[K\\r\\n") + "\\x1b[J");
const draw = () => codex ? drawCodex() : process.stdout.write("\\x1b[2J\\x1b[H" + [note, ...queue.map((text) => "❯ " + text + "\\n  ⎿  Queued"), working ? "✻ Working… (6s · ↓ 48 tokens)" : "", subagent ? "✻ Waiting for 1 background agent to finish" : "", rule, "❯ " + input, rule, working ? "  ⏸ manual mode on · esc to interrupt" : "  ⏸ manual mode on · ? for shortcuts"].filter(Boolean).join("\\r\\n"));
const start = (text) => {
  if (codex) { if (text === "/stop") { terminals = 0; note = "• Stopping all background terminals."; return; } terminals = 1; note = "› " + text; working = text; return; }
  log(text); note = "❯ " + text;
  if (!/HANG/.test(text)) { fs.mkdirSync(base, { recursive: true }); line(path.join(base, sid + ".jsonl"), "user", text); }
  if (/SUBAGENT/.test(text)) { fs.mkdirSync(path.dirname(child), { recursive: true }); fs.writeFileSync(child, ""); line(child, "user", "child"); line(child, "assistant", [{ type: "tool_use", id: "t", name: "Bash", input: {} }], { stop_reason: "tool_use" }); subagent = true; working = ""; return; }
  working = text;
};
const press = (key) => {
  if (key === "\\x18") { armed = "x"; return; }
  if (key === "\\x0b" && armed) {
    if (armed === "x" && !press.asked) { press.asked = true; note = subagent ? "ctrl+x ctrl+k again to stop background agents" : "No background agents running"; return; }
    press.asked = false;
    if (subagent) { subagent = false; line(child, "user", [{ type: "text", text: "[Request interrupted by user for tool use]" }]); start("NOTICE child stopped"); }
    return;
  }
  if (key === "\\x15") { input = ""; return; }
  if (key === "\\x1b") {
    if (!working || /STUBBORN/.test(working)) return;
    if (/HANG/.test(working) && !queue.length) input = working;
    note = "Interrupted · What should Claude do instead?"; working = "";
    if (queue.length) start(queue.shift());
    return;
  }
  if (key === "\\r") { const text = input.trim(); input = ""; if (!text) return; if (working) queue.push(text); else start(text); return; }
  if (key >= " ") input += key;
};
process.stdin.setRawMode?.(true); process.stdin.setEncoding("utf8");
process.stdin.on("data", (data) => { for (const key of data.replace(/\\x1b\\[20[01]~/g, "").replace(/\\x1b\\[[0-9;?]*[A-Za-z]/g, "")) press(key); draw(); });
process.stdout.on("resize", () => { process.stdout.write("\\x1b[2J\\x1b[3J"); draw(); });
draw(); setInterval(() => {}, 1e6);
`;

let noyau;
test.describe.configure({ mode: "parallel" });
test.beforeAll(async () => { test.setTimeout(90_000); noyau = await startIsolatedNoyau({ claudeScript: FAKE_CLAUDE }); });
test.afterAll(async () => { await noyau?.stop(); });

const turns = async () => (await fs.readFile(path.join(noyau.directory, "turns.log"), "utf8").catch(() => "")).split("\n").filter(Boolean);
const screen = (id) => noyau.tmux("capture-pane", "-p", "-t", id);
const isWorking = async (id) => /esc to interrupt/.test(await screen(id));

// A page already open sees the work of an agent typed to in its terminal up to 10 s later. firstTexts: typed before the page opens,
// for the tests about something else than that.
async function open(browser, { width = 1280, view = "conversation", assistant = "claude", firstTexts = [] } = {}) {
  const phone = width < 760;
  const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", viewport: { width, height: 844 }, hasTouch: phone, isMobile: phone });
  await noyau.login(context);
  await context.addInitScript(() => {
    localStorage.setItem("noyau:lang", "en"); localStorage.setItem("noyau:onboarding-dismissed", "1");
  });
  const cwd = await fs.mkdtemp(path.join(noyau.directory, "work-"));
  const id = (await noyau.api(context, "POST", "/api/sessions", { name: `Stopper ${path.basename(cwd).slice(-6)}`, assistant, cwd })).session.id;
  await expect.poll(() => screen(id), { timeout: 20_000 }).toContain("Ready");
  const page = await context.newPage();
  const go = async () => {
    await page.goto(`${noyau.url}/?session=${id}`);
    await expect(page.locator(".agent-conversation textarea").first()).toBeVisible({ timeout: 20_000 });
  };
  const type = async (...texts) => {
    for (const text of texts) { await noyau.tmux("send-keys", "-t", id, "-l", "--", text); await noyau.tmux("send-keys", "-t", id, "C-m"); }
  };
  await type(...firstTexts);
  if (view === "conversation") await go();
  return { context, page, id, type, go, phone };
}
const stopButton = (page) => page.locator(".agent-chat-stop-round:visible, .agent-chat-progress-stop:visible").first();
async function pressStop(page) {
  await expect(stopButton(page)).toBeEnabled({ timeout: 20_000 });
  await stopButton(page).click();
}
// The profile's own theme wins at load: both themes are checked on the open page.
async function inBothThemes(page, check) {
  for (const theme of ["noyau", "light"]) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    await waitForAnimations(page);
    await check(theme);
  }
}
const expectStopped = async (page) => { await expect(page.locator(".agent-chat-progress")).toHaveCount(0, { timeout: 20_000 }); };

for (const [name, options] of [["desktop", { width: 1280 }], ["phone", { width: 390 }]]) {
  test(`${name}: the button stops the turn and the queued messages`, async ({ browser }) => {
    const texts = ["LONG tool", "queued one", "queued two"];
    const isFirst = options.width < 760;
    const { context, page, id, type } = await open(browser, { ...options, firstTexts: isFirst ? texts : [] });
    if (!isFirst) await type(...texts);
    await pressStop(page);
    await expectStopped(page);
    expect(await isWorking(id)).toBe(false);
    await page.waitForTimeout(2_500);
    expect(await isWorking(id)).toBe(false);
    await context.close();
  });
}

for (const width of [1280, 390]) {
  test(`the button works while the terminal connection is dead, ${width}px`, async ({ browser }) => {
    const { context, page, id, type } = await open(browser, { width, view: "none" });
    await page.routeWebSocket(/\/ws\/terminal\//, () => {});
    await page.goto(`${noyau.url}/?session=${id}`);
    await type("LONG tool");
    await pressStop(page);
    await expect.poll(() => isWorking(id), { timeout: 12_000 }).toBe(false);
    await expectStopped(page);
    await context.close();
  });

  test(`the button stops background subagents, ${width}px`, async ({ browser }) => {
    const isFirst = width < 760;
    const { context, page, id, type } = await open(browser, { width, firstTexts: isFirst ? ["SUBAGENT go"] : [] });
    if (!isFirst) await type("SUBAGENT go");
    await expect(page.locator(".agent-chat-progress")).toContainText("1 subagent running", { timeout: 20_000 });
    await pressStop(page);
    await expectStopped(page);
    expect(await screen(id)).not.toContain("Waiting for 1 background agent");
    expect(await isWorking(id)).toBe(false);
    await context.close();
  });

  test(`a message stopped before its answer comes back to the field and is not sent again, ${width}px`, async ({ browser }) => {
    test.setTimeout(60_000);
    const { context, page, id } = await open(browser, { width });
    const text = `HANG ${id.slice(-5)}`;
    await page.locator(".agent-conversation textarea").first().fill(text);
    await page.locator(".agent-chat-send").click();
    await expect.poll(() => isWorking(id), { timeout: 10_000 }).toBe(true);
    await pressStop(page);
    await expectStopped(page);
    await expect(page.locator(".agent-conversation textarea").first()).toHaveValue(text);
    // The automatic resend acts 8 s after sending: it must stay quiet.
    await page.waitForTimeout(14_000);
    expect(await isWorking(id)).toBe(false);
    expect((await turns()).filter((turn) => turn === text)).toHaveLength(1);
    expect(await screen(id)).not.toContain(text);
    await context.close();
  });

  test(`an agent that does not stop is said to be still working, ${width}px`, async ({ browser }) => {
    test.setTimeout(60_000);
    const { context, page } = await open(browser, { width, firstTexts: ["STUBBORN run"] });
    await pressStop(page);
    await expect(page.locator(".agent-chat-progress")).toContainText("Stopping");
    const error = page.locator(".agent-chat-error");
    await expect(error).toContainText("is still working: the stop did not go through", { timeout: 25_000 });
    await expect(stopButton(page)).toBeEnabled();
    await inBothThemes(page, async (theme) => {
      expect(await auditUi(page, { scope: ".agent-chat-progress", touchMin: 24 }), theme).toEqual([]);
      expect(await auditUi(page, { scope: ".agent-chat-compose", touchMin: 24 }), theme).toEqual([]);
      await page.screenshot({ path: `.data/stop-agent/failed-${theme}-${width}.png` });
    });
    await context.close();
  });
}

test("phone terminal view: Esc on the key bar stops a working agent for good", async ({ browser }) => {
  const { context, page, id, type } = await open(browser, { width: 390 });
  await type("LONG tool", "queued one");
  await page.locator(".agent-chat-progress-terminal").click({ timeout: 20_000 });
  await page.getByRole("toolbar", { name: "Terminal keys" }).locator(".ny-pk-key", { hasText: /^Esc$/ }).tap();
  await expect.poll(() => isWorking(id), { timeout: 12_000 }).toBe(false);
  await page.waitForTimeout(2_000);
  expect(await isWorking(id)).toBe(false);
  await context.close();
});

test("phone app: the button asks the server, not the terminal socket", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    window.CapacitorCustomPlatform = { name: "ios", plugins: {} };
    window.fixtureApi = (url, options) => { if (!url.endsWith("/interrupt")) return null; window.stops = [...(window.stops || []), options.method]; return Promise.resolve({ ok: true, stopped: true }); };
  });
  await page.goto("/e2e/agent-conversation.html");
  await stopButton(page).click();
  await expect.poll(() => page.evaluate(() => window.stops)).toEqual(["POST"]);
});

for (const width of [1280, 390]) {
  test(`a command Codex left running is named once the stop is over, and can be stopped too, ${width}px`, async ({ browser }) => {
    test.setTimeout(60_000);
    const isFirst = width < 760;
    const { context, page, id, type } = await open(browser, { width, assistant: "codex", firstTexts: isFirst ? ["run the long suite"] : [] });
    if (!isFirst) await type("run the long suite");
    await pressStop(page);
    const left = page.locator(".agent-chat-unstick");
    await expect(left).toContainText("1 command it started is still running", { timeout: 20_000 });
    // The same instant: no "Stopping…" row and no stop button next to "Stopped".
    expect(await page.locator(".agent-chat-progress, .agent-chat-stop-round").count()).toBe(0);
    await inBothThemes(page, async (theme) => {
      expect(await auditUi(page, { scope: ".agent-chat-unstick", touchMin: width < 760 ? 40 : 24 }), theme).toEqual([]);
    });
    // Past the longest wait for the session list: still stopped.
    await page.waitForTimeout(11_000);
    await expect(page.locator(".agent-chat-progress")).toHaveCount(0);
    await expect(left).toBeVisible();
    await inBothThemes(page, (theme) => page.screenshot({ path: `.data/stop-agent/left-running-${theme}-${width}.png` }));
    await left.getByRole("button", { name: "Stop it too" }).click();
    await expect.poll(() => screen(id), { timeout: 10_000 }).not.toContain("1 background terminal running");
    await expect(left).toHaveCount(0);
    await context.close();
  });
}
