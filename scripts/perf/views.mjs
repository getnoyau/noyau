#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Lab view timings and React commit counts on an isolated Noyau with busy agents and long lists (needs a built dist/).
// Example: node scripts/perf/views.mjs 3
import { chromium } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";
import https from "node:https";
import { startIsolatedNoyau, TOKEN } from "../../e2e/isolated-noyau.mjs";

const runs = Number(process.argv[2] || 3);
const LIVE = 20, STORED = 480, TASKS = 1000;
const ports = [Number(process.env.PERF_PORT || 5386), Number(process.env.PERF_PORT || 5386) + 1];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Only agents with a running tmux session are listed: the idle ones run `sleep`.
const stored = Object.fromEntries(Array.from({ length: STORED }, (_, i) => [`idle-agent-${i}`, { profileId: "admin", name: `Idle agent ${i + 1}`, assistant: "claude", createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString() }]));
// The first idle agent has a 2,000-message Claude transcript (the server sends the last 200).
const CHAT = 2000;
Object.assign(stored["idle-agent-0"], { name: "Long chat", agentSessionId: "long-chat", cwd: "/tmp" });
const transcript = Array.from({ length: CHAT }, (_, i) => JSON.stringify(i % 2
  ? { type: "assistant", timestamp: new Date(Date.UTC(2026, 0, 2, 0, 0, i)).toISOString(), message: { role: "assistant", content: [{ type: "text", text: `Answer ${i + 1}: done.\n\n- first point with \`code\`\n- second point\n\n\`\`\`js\nconst value = ${i};\n\`\`\`` }] } }
  : { type: "user", timestamp: new Date(Date.UTC(2026, 0, 2, 0, 0, i)).toISOString(), message: { role: "user", content: `Message ${i + 1}: please continue` } })).join("\n") + "\n";
// A second one shaped like a real session: tool calls with 4 KB results and ~1.5 KB answers (5.8 MB), opened from the sidebar.
Object.assign(stored["idle-agent-1"], { name: "Real chat", agentSessionId: "real-chat", cwd: "/tmp", createdAt: new Date(Date.now() - 60_000).toISOString() });
const realAnswer = (i) => `Answer ${i + 1}: done.\n\n${"I checked the module and updated the tests accordingly, keeping the public API unchanged. ".repeat(12)}\n\n- first point with \`code\`\n- second point\n\n\`\`\`js\nconst value = ${i};\n\`\`\``;
const realTranscript = Array.from({ length: CHAT }, (_, i) => {
  const timestamp = new Date(Date.UTC(2026, 0, 2, 0, 0, i)).toISOString();
  return i % 2 ? [
    { type: "assistant", timestamp, message: { role: "assistant", content: [{ type: "tool_use", id: `tool-${i}`, name: "Read", input: { file_path: `/tmp/file-${i}.js` } }] } },
    { type: "user", timestamp, message: { role: "user", content: [{ type: "tool_result", tool_use_id: `tool-${i}`, content: "x".repeat(4000) }] } },
    { type: "assistant", timestamp, message: { role: "assistant", content: [{ type: "text", text: realAnswer(i) }] } },
  ].map((line) => JSON.stringify(line)).join("\n") : JSON.stringify({ type: "user", timestamp, message: { role: "user", content: `Message ${i + 1}: please continue with the next step of the plan and report back` } });
}).join("\n") + "\n";
const server = await startIsolatedNoyau({
  claudeScript: "#!/bin/sh\ni=0\nwhile true; do i=$((i+1)); echo \"line $i: working on the task\"; sleep 1; done\n",
  files: { "sessions.json": JSON.stringify(stored) },
});
// The isolated server always takes free ports: read the one it got.
ports[0] = Number(new URL(server.url).port);
function call(method, route, token, body) {
  const payload = body === undefined ? null : Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const request = https.request({ host: "127.0.0.1", port: ports[0], method, path: route, rejectUnauthorized: false, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(payload ? { "content-type": typeof body === "string" ? "text/markdown" : "application/json", "content-length": payload.length } : {}) } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => { const text = Buffer.concat(chunks).toString(); if (response.statusCode >= 400) reject(new Error(`${method} ${route} ${response.statusCode} ${text.slice(0, 200)}`)); else resolve(text ? JSON.parse(text) : null); });
    });
    request.on("error", reject);
    request.end(payload);
  });
}

// Counts React commits through the DevTools hook, which production React also calls.
const initScript = () => {
  localStorage.setItem("noyau:lang", "fr");
  window.__perf = { lcp: null, commits: 0, longTasks: [] };
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { supportsFiber: true, renderers: new Map(), inject(renderer) { const id = this.renderers.size + 1; this.renderers.set(id, renderer); return id; }, onCommitFiberRoot() { window.__perf.commits += 1; }, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {}, checkDCE() {} };
  new PerformanceObserver((list) => { for (const entry of list.getEntries()) window.__perf.lcp = entry.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
  new PerformanceObserver((list) => { for (const entry of list.getEntries()) window.__perf.longTasks.push([entry.startTime, entry.duration]); }).observe({ type: "longtask", buffered: true });
};

const median = (values) => { const s = values.filter((v) => v != null).sort((a, b) => a - b); return s.length ? Math.round(s[Math.floor(s.length / 2)]) : null; };
const browser = await chromium.launch({ headless: true });
try {
  const token = (await call("POST", "/api/auth", null, { token: TOKEN })).token;
  await call("PUT", "/api/setup", token, { completed: true });
  for (const id of Object.keys(stored)) await server.tmux("new-session", "-d", "-s", id, "-c", server.directory, "sleep 86400");
  const live = [];
  for (let i = 0; i < LIVE; i++) live.push((await call("POST", "/api/sessions", token, { name: `Live agent ${i + 1}`, assistant: "claude", cwd: server.directory })).session.id);
  const tasks = Array.from({ length: TASKS }, (_, i) => `- [${i % 5 === 0 ? "x" : " "}] Synthetic task ${i + 1} with a reasonably long title to wrap`).join("\n");
  await call("PUT", "/api/todos/raw", token, { raw: `## Inbox\n${tasks}\n` });
  await fs.mkdir(path.join(server.directory, ".claude", "projects", "-tmp"), { recursive: true });
  await fs.writeFile(path.join(server.directory, ".claude", "projects", "-tmp", "long-chat.jsonl"), transcript);
  await fs.writeFile(path.join(server.directory, ".claude", "projects", "-tmp", "real-chat.jsonl"), realTranscript);
  await wait(8000);
  const views = { home: "/", agent: `/?session=${live[0]}`, tasks: "/?view=todos", notes: "/?view=notes", longChat: "/?session=idle-agent-0", openChat: "/" };
  const ready = { home: ".ny-thread-row", agent: "[class*=agent-chat-], .xterm", tasks: "text=Toutes les tâches", notes: ".nyn-item, .nyn", longChat: `text=Answer ${CHAT}: done.`, openChat: ".ny-thread-row" };
  const results = {};
  for (const [name, route] of Object.entries(views).filter(([name]) => !process.env.PERF_ONLY || process.env.PERF_ONLY.split(",").includes(name))) {
    const samples = [];
    for (let run = 0; run < runs; run++) {
      const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 }, serviceWorkers: "block" });
      try {
        // The web app authenticates with the HttpOnly session cookie only.
        await context.addCookies([{ name: "noyau_session", value: encodeURIComponent(token), url: `https://127.0.0.1:${ports[0]}`, httpOnly: true, secure: true, sameSite: "Strict" }]);
        await context.addInitScript(initScript);
        const page = await context.newPage();
        const cdp = await context.newCDPSession(page);
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
        await cdp.send("Network.enable");
        await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 1.6 * 1000 * 1000 / 8, uploadThroughput: 750 * 1000 / 8, connectionType: "cellular4g" });
        const started = Date.now();
        await page.goto(`${server.url}${route}`, { waitUntil: "load", timeout: 180_000 });
        await page.locator(ready[name]).first().waitFor({ state: "visible", timeout: 120_000 }).catch(async (error) => {
          if (process.env.PERF_DEBUG) await page.screenshot({ path: `${process.env.PERF_DEBUG}/${name}.png` });
          throw new Error(`${name}: ${error.message.split("\n")[0]} — ${(await page.locator("body").innerText()).slice(0, 300)}`);
        });
        await page.locator(".boot").waitFor({ state: "detached", timeout: 120_000 }).catch(() => {});
        const visible = Date.now() - started;
        // Interaction on the long list: open all 1,000 tasks.
        let interactionMs = null;
        if (name === "tasks") {
          const clicked = Date.now();
          await page.locator("text=Toutes les tâches").first().click();
          await page.locator("text=Synthetic task 2 with").first().waitFor({ state: "visible", timeout: 120_000 });
          interactionMs = Date.now() - clicked;
        }
        // Opening the real-sized chat from the sidebar: first time (nothing cached anywhere), then back to it after another agent.
        let openColdMs = null, openWarmMs = null;
        if (name === "openChat") {
          await page.waitForTimeout(3000);
          const reveal = async (label) => {
            const row = page.locator(".ny-thread-row", { hasText: label }).first();
            // Long lists mount their tail on scroll: bring the row in first, outside the timed part.
            for (let i = 0; i < 60 && !(await row.count()); i++) { await page.locator(".ny-thread-row").last().scrollIntoViewIfNeeded(); await page.waitForTimeout(250); }
            await row.scrollIntoViewIfNeeded();
            return row;
          };
          // Timed in the page, from the pointer press to the first frame holding the latest answer (Playwright's text engine would load the throttled main thread).
          const openTimed = async (label) => {
            const row = await reveal(label);
            await page.evaluate((text) => {
              window.__open = { start: 0, done: 0 };
              document.addEventListener("pointerdown", () => { window.__open.start = performance.now(); }, { once: true, capture: true });
              const check = () => { if ([...document.querySelectorAll(".agent-chat-markdown")].some((element) => element.textContent.includes(text))) window.__open.done = performance.now(); else requestAnimationFrame(check); };
              requestAnimationFrame(check);
            }, `Answer ${CHAT}: done.`);
            await row.click();
            await page.waitForFunction(() => window.__open.done > 0, undefined, { polling: 100, timeout: 120_000 });
            return Math.round(await page.evaluate(() => window.__open.done - window.__open.start));
          };
          const mark = await page.evaluate(() => performance.now());
          if (process.env.PERF_PROFILE) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 200 }); await cdp.send("Profiler.start"); }
          openColdMs = await openTimed("Real chat");
          if (process.env.PERF_PROFILE) {
            const { profile } = await cdp.send("Profiler.stop");
            const self = new Map(); const byId = new Map(profile.nodes.map((n) => [n.id, n]));
            profile.samples.forEach((id, i) => { const n = byId.get(id); const key = `${n.callFrame.functionName || "(anon)"} ${n.callFrame.url.split("/").pop()}:${n.callFrame.lineNumber}:${n.callFrame.columnNumber}`; self.set(key, (self.get(key) || 0) + (profile.timeDeltas[i] || 0)); });
            console.error("PROFILE", JSON.stringify([...self].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => [k, Math.round(v / 1000)])));
            console.error("OPEN", JSON.stringify(await page.evaluate((since) => ({
              press: Math.round(window.__open.start - since), shown: Math.round(window.__open.done - since),
              requests: performance.getEntriesByType("resource").filter((e) => e.startTime >= since).map((e) => [e.name.replace(location.origin, "").slice(0, 70), Math.round(e.startTime - since), Math.round(e.responseEnd - since), e.transferSize, e.decodedBodySize]),
              longTasks: window.__perf.longTasks.filter(([start]) => start >= since).map(([start, d]) => [Math.round(start - since), Math.round(d)]),
            }), mark)));
          }
          await (await reveal("Live agent 1")).click();
          await page.waitForTimeout(2000);
          openWarmMs = await openTimed("Real chat");
        }
        await page.waitForTimeout(3000);
        if (process.env.PERF_DEBUG) await page.screenshot({ path: `${process.env.PERF_DEBUG}/${name}-${run}.png` });
        const boot = await page.evaluate(() => {
          const paint = Object.fromEntries(performance.getEntriesByType("paint").map((e) => [e.name, e.startTime]));
          const tbt = window.__perf.longTasks.reduce((sum, [, d]) => sum + Math.max(0, d - 50), 0);
          const lastLong = window.__perf.longTasks.reduce((end, [s, d]) => Math.max(end, s + d), 0);
          return { fcp: paint["first-contentful-paint"] ?? null, lcp: window.__perf.lcp, tbt, lastLongTaskEnd: lastLong, commits: window.__perf.commits, domNodes: document.getElementsByTagName("*").length };
        });
        // Steady state while 20 agents write: commits and main-thread busy time over 30 s.
        const before = await page.evaluate(() => ({ commits: window.__perf.commits, long: window.__perf.longTasks.length }));
        const metricsBefore = Object.fromEntries((await cdp.send("Performance.enable").then(() => cdp.send("Performance.getMetrics"))).metrics.map((m) => [m.name, m.value]));
        await page.waitForTimeout(30_000);
        const metricsAfter = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
        const after = await page.evaluate(() => ({ commits: window.__perf.commits, long: window.__perf.longTasks.length }));
        if (process.env.PERF_ANIMATIONS) console.error(name, JSON.stringify(await page.evaluate(() => Object.entries(document.getAnimations().filter((a) => a.playState === "running").reduce((acc, a) => { const t = a.effect?.target; const key = `${a.animationName || a.constructor.name} ${t?.className?.baseVal ?? t?.className ?? ""}${a.effect?.pseudoElement || ""}`.slice(0, 80); acc[key] = (acc[key] || 0) + 1; return acc; }, {})).sort((x, y) => y[1] - x[1]).slice(0, 12))));
        const heap = await page.evaluate(() => performance.memory?.usedJSHeapSize || null);
        const end = await page.evaluate(() => ({ domNodesEnd: document.getElementsByTagName("*").length, sidebarRowsEnd: document.querySelectorAll(".ny-thread-row").length, runningAnimations: document.getAnimations().filter((a) => a.playState === "running").length, focused: Number(document.hasFocus()) }));
        if (process.env.PERF_DEBUG) await page.screenshot({ path: `${process.env.PERF_DEBUG}/${name}-${run}-end.png` });
        samples.push({ ...boot, readyMs: visible, interactionMs, openColdMs, openWarmMs, steadyCommits30s: after.commits - before.commits, steadyScriptMs30s: Math.round((metricsAfter.ScriptDuration - metricsBefore.ScriptDuration) * 1000), steadyTaskMs30s: Math.round((metricsAfter.TaskDuration - metricsBefore.TaskDuration) * 1000), steadyLongTasks30s: after.long - before.long, heap, ...end });
      } finally { await context.close(); }
    }
    results[name] = Object.fromEntries(Object.keys(samples[0]).map((key) => [key, median(samples.map((s) => s[key]))]));
  }
  console.log(JSON.stringify({ profile: `1280x800, CPU x4, 150 ms RTT, 1.6 Mbps down, cold context, SW blocked; ${LIVE} live writing agents, ${STORED} idle agents, ${TASKS} tasks, one ${CHAT}-message chat; median of ${runs}`, results, note: "readyMs is wall time to the view's first selector (includes the CPU-throttled render); tbt sums long-task time over 50 ms until 3 s after ready; steady* counts over 30 s idle on the view while agents write. Lab numbers, not field data." }, null, 2));
} finally {
  await browser.close();
  await server.stop();
}
