#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Long-lived tabs against a busy isolated server: heap after GC, DOM nodes, listeners and long tasks over time.
// SOAK_SECONDS=1800 SOAK_INTERVAL_SECONDS=60 SOAK_AGENTS=32 SOAK_REPORT=client-soak.json node scripts/perf/client-soak.mjs
import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "@playwright/test";
import { startIsolatedNoyau } from "../../e2e/isolated-noyau.mjs";

const seconds = Number(process.env.SOAK_SECONDS || 1800);
const interval = Number(process.env.SOAK_INTERVAL_SECONDS || 60);
const agents = Number(process.env.SOAK_AGENTS || 32);
const CHATS = 6; // agents whose transcript grows
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const line = (value) => `${JSON.stringify(value)}\n`;
const stored = Object.fromEntries(Array.from({ length: agents }, (_, index) => [`soak-${index}`, {
  profileId: "admin", name: `Soak ${index}`, assistant: "claude", cwd: "/tmp", agentSessionId: `soak-chat-${index}`, createdAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
}]));
const report = { settings: { seconds, interval, agents }, pages: {} };
const noyau = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\nexec cat\n", files: { "sessions.json": JSON.stringify(stored) } });
const browser = await chromium.launch();
let writer;
try {
  const busy = `i=0; while true; do i=$((i+1)); printf '\\033[3%dmline %d: reading files and running the tests\\033[0m\\n' $((i%7+1)) $i; sleep 0.2; done`;
  for (const id of Object.keys(stored)) await noyau.tmux("new-session", "-d", "-s", id, "-x", "120", "-y", "40", "-c", noyau.directory, busy);
  const folder = path.join(noyau.directory, ".claude", "projects", "-tmp");
  await fs.mkdir(folder, { recursive: true });
  let turn = 0;
  const append = async () => {
    turn += 1;
    const timestamp = new Date().toISOString();
    await Promise.all(Array.from({ length: CHATS }, (_, index) => fs.appendFile(path.join(folder, `soak-chat-${index}.jsonl`),
      line({ type: "user", timestamp, message: { role: "user", content: `Message ${turn}: continue` } })
      + line({ type: "assistant", timestamp, message: { role: "assistant", content: [{ type: "tool_use", id: `tool-${turn}`, name: "Read", input: { file_path: `/tmp/file-${turn}.js` } }] } })
      + line({ type: "user", timestamp, message: { role: "user", content: [{ type: "tool_result", tool_use_id: `tool-${turn}`, content: "x".repeat(3000) }] } })
      + line({ type: "assistant", timestamp, message: { role: "assistant", content: [{ type: "text", text: `## Step ${turn}\n\nDone **${turn}**.\n\n\`\`\`js\nconst step = ${turn};\n\`\`\`\n\n| a | b |\n|---|---|\n| ${turn} | ok |` }] } }))));
  };
  for (let index = 0; index < 60; index += 1) await append();
  let writing = false;
  writer = setInterval(() => { if (writing) return; writing = true; append().finally(() => { writing = false; }); }, 2000);

  const open = async (name, query, prepare) => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 } });
    await noyau.login(context);
    await noyau.api(context, "PUT", "/api/setup", { completed: true });
    await context.addInitScript(() => {
      window.__long = { count: 0, total: 0, max: 0 };
      new PerformanceObserver((list) => { for (const { duration } of list.getEntries()) { window.__long.count += 1; window.__long.total += duration; window.__long.max = Math.max(window.__long.max, duration); } }).observe({ type: "longtask", buffered: true });
    });
    const page = await context.newPage();
    await page.goto(`${noyau.url}/${query}`);
    await page.locator(".ny-thread-row").first().waitFor({ timeout: 30_000 });
    await prepare?.(page);
    const cdp = await context.newCDPSession(page);
    await cdp.send("Performance.enable");
    report.pages[name] = [];
    return { name, page, cdp };
  };
  const pages = await Promise.all([
    open("home", ""),
    open("conversation", "?session=soak-0"),
    open("terminal", "?session=soak-1", async (page) => { await page.locator(".terminal-actions .agent-chat-toggle").click(); await page.locator(".xterm-screen").waitFor(); }),
    open("multichat", "?view=multichat", async (page) => { for (let index = 0; index < 4; index += 1) await page.locator(".multichat-group button").nth(index).click(); await page.locator(".multichat-cell").nth(3).waitFor(); }),
  ]);
  await Promise.all(pages.map(({ name, page }) => page.screenshot({ path: `${process.env.SOAK_REPORT || "client-soak.json"}.${name}.png` })));
  const start = Date.now();
  for (let index = 0; index <= Math.floor(seconds / interval); index += 1) {
    await wait(Math.max(0, start + index * interval * 1000 - Date.now()));
    await Promise.all(pages.map(async ({ name, page, cdp }) => {
      await cdp.send("HeapProfiler.collectGarbage");
      const { metrics } = await cdp.send("Performance.getMetrics");
      const value = (key) => metrics.find((item) => item.name === key)?.value || 0;
      const long = await page.evaluate(() => { const seen = window.__long; window.__long = { count: 0, total: 0, max: 0 }; return seen; });
      const sample = { s: Math.round((Date.now() - start) / 1000), heapMb: Math.round(value("JSHeapUsedSize") / 1e5) / 10, nodes: value("Nodes"), listeners: value("JSEventListeners"), taskS: Math.round(value("TaskDuration") * 10) / 10, longCount: long.count, longMs: Math.round(long.total), longMaxMs: Math.round(long.max) };
      report.pages[name].push(sample);
      console.log(name, JSON.stringify(sample));
    }));
    await fs.writeFile(process.env.SOAK_REPORT || "client-soak.json", JSON.stringify(report, null, 2));
  }
} finally {
  clearInterval(writer);
  await browser.close();
  await noyau.stop();
}
