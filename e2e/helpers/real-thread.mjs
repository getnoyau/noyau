// SPDX-License-Identifier: AGPL-3.0-only
// An agent whose terminal and transcript the test writes, on a real isolated server.
import { expect, request } from "@playwright/test";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { TOKEN } from "../isolated-noyau.mjs";
import { flakyLink } from "./flaky-link.mjs";

// Draws what Claude Code draws: a turn in progress as long as the test has not said "idle", or the screen it is given.
export const CLAUDE_CLI = `#!${process.execPath}
const fs = require("fs"), path = require("path"), argv = process.argv.slice(2);
if (argv.includes("--version")) { console.log("2.1.358 (Claude Code)"); process.exit(0); }
const rule = "─".repeat(50);
const MENU = ["Bash command", "  npm run migrate", "Do you want to proceed?", "❯ 1. Yes", "  2. No, and tell Claude what to do differently (esc)", "", "Esc to cancel"];
const draw = () => { let state = ""; try { state = fs.readFileSync(path.join(process.cwd(), "state"), "utf8"); } catch {} const idle = state === "idle"; if (state.startsWith("screen\\n")) return process.stdout.write("\\x1b[2J\\x1b[H" + state.slice(7)); if (state === "menu") return process.stdout.write("\\x1b[2J\\x1b[H" + MENU.join("\\n")); process.stdout.write("\\x1b[2J\\x1b[H" + ["Ready", idle ? "" : "✻ Working… (6s · ↓ 48 tokens)", rule, "❯ ", rule, idle ? "  ? for shortcuts" : "  esc to interrupt"].filter(Boolean).join("\\n")); };
process.stdin.setRawMode?.(true); process.stdin.resume(); draw(); setInterval(draw, 500);
`;

// A page on an agent of a real server, through a link that can be cut, with a hand on its transcript and its terminal.
export async function openThread(noyau, browser, width, theme = "noyau") {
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
    // "idle", "menu" (a permission is asked), "" (at work) or "screen\\n" and what the terminal shows.
    become: (state) => fs.writeFile(path.join(cwd, "state"), state),
  };
  await agent.ask("Check the shop before the release");
  // Claude Code names its conversation through this hook.
  const hooks = await request.newContext({ baseURL: noyau.url, ignoreHTTPSErrors: true, extraHTTPHeaders: { Authorization: `Bearer ${TOKEN}` } });
  const named = await hooks.post("/api/hooks/notify", { data: { source: "claude", sessionId: id, event: { hook_event_name: "SessionStart", source: "startup", session_id: sid, transcript_path: path.join(folder, `${sid}.jsonl`) } } });
  expect(named.ok()).toBe(true);
  await hooks.dispose();
  const page = await context.newPage();
  const cdp = browser.browserType().name() === "chromium" ? await context.newCDPSession(page) : null;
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
