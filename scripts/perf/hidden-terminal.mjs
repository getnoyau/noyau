#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Cost of the terminal hidden behind a conversation, for an agent whose spinner redraws 10 times a second (needs a built dist/).
// Example: PERF_PORT=5314 node scripts/perf/hidden-terminal.mjs 30
import { chromium } from "playwright";
import https from "node:https";
import { startIsolatedNoyau, TOKEN } from "../../e2e/isolated-noyau.mjs";

const seconds = Number(process.argv[2] || 30);
const AGENT = "spinner-agent";
const server = await startIsolatedNoyau({
  claudeScript: "#!/bin/sh\nsleep 86400\n",
  files: { "sessions.json": JSON.stringify({ [AGENT]: { profileId: "admin", name: "Spinner", assistant: "claude", cwd: "/tmp", createdAt: new Date().toISOString() } }) },
});
// The isolated server always takes free ports: read the one it got.
const ports = [Number(new URL(server.url).port)];
const call = (method, route, token, body) => new Promise((resolve, reject) => {
  const request = https.request({ host: "127.0.0.1", port: ports[0], path: route, method, rejectUnauthorized: false, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) } }, (response) => {
    let text = ""; response.on("data", (chunk) => { text += chunk; }); response.on("end", () => resolve(text ? JSON.parse(text) : null));
  });
  request.on("error", reject); request.end(JSON.stringify(body));
});
const browser = await chromium.launch({ headless: true });
try {
  const { token } = await call("POST", "/api/auth", null, { token: TOKEN });
  await call("PUT", "/api/setup", token, { completed: true });
  await server.tmux("new-session", "-d", "-s", AGENT, "-c", "/tmp", "sh -c 'i=0; while :; do i=$((i+1)); printf \"\\rWorking %s (esc to interrupt)\" $i; sleep 0.1; done'");
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
  await context.addCookies([{ name: "noyau_session", value: encodeURIComponent(token), url: server.url, httpOnly: true, secure: true, sameSite: "Strict" }]);
  const page = await context.newPage();
  let bytes = 0, messages = 0;
  page.on("websocket", (socket) => { if (socket.url().includes("/ws/terminal/")) socket.on("framereceived", ({ payload }) => { bytes += payload.length; messages += 1; }); });
  const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable");
  const busy = async () => (await cdp.send("Performance.getMetrics")).metrics.find((metric) => metric.name === "TaskDuration").value;
  await page.goto(`${server.url}/?session=${AGENT}`);
  await page.locator(".xterm").first().waitFor({ state: "attached", timeout: 60_000 });
  await page.waitForTimeout(20_000);
  const before = { bytes, messages, busy: await busy() };
  await page.waitForTimeout(seconds * 1000);
  console.log(JSON.stringify({
    seconds,
    terminalMessagesPerSecond: Math.round((messages - before.messages) / seconds * 10) / 10,
    terminalMbPerHour: Math.round((bytes - before.bytes) / seconds * 3600 / 1e4) / 100,
    pageCpuPercent: Math.round((await busy() - before.busy) / seconds * 1000) / 10,
  }));
  // The terminal must be complete as soon as it is shown.
  const shown = Date.now();
  await page.locator(".agent-chat-toggle:visible, .ny-thread-chat:visible").first().click();
  await page.waitForFunction(() => /Working \d+/.test(document.querySelector(".xterm-rows")?.textContent || ""), undefined, { timeout: 10_000 });
  console.log(JSON.stringify({ terminalShownMs: Date.now() - shown }));
} finally { await browser.close(); await server.stop(); }
