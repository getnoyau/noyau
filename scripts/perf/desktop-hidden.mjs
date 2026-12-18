#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// What the desktop app still does once its window is hidden in the tray: requests per route, CPU, and whether an alert still arrives.
// Linux, built dist/, Electron installed in apps/desktop/app: PERF_PORT=5380 xvfb-run -a node scripts/perf/desktop-hidden.mjs
import fs from "node:fs/promises";
import https from "node:https";
import path from "node:path";
import readline from "node:readline";
import tls from "node:tls";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { startIsolatedNoyau, TOKEN } from "../../e2e/isolated-noyau.mjs";

const seconds = Number(process.env.HIDDEN_SECONDS || 60);
const agents = Number(process.env.HIDDEN_AGENTS || 5);
let port = Number(process.env.PERF_PORT || 5380);
const views = (process.env.HIDDEN_VIEWS || "dashboard,agent,todos,map").split(",");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const electron = createRequire(path.join(root, "apps/desktop/app/package.json"))("electron");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const TICKS = 100;

function call(method, route, token, body) {
  return new Promise((resolve, reject) => {
    const request = https.request({ host: "127.0.0.1", port, method, path: route, rejectUnauthorized: false, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => (response.statusCode < 400 ? resolve(JSON.parse(Buffer.concat(chunks).toString())) : reject(new Error(`${method} ${route}: HTTP ${response.statusCode}`))));
    });
    request.on("error", reject);
    request.end(body ? JSON.stringify(body) : undefined);
  });
}

// Electron's certificate fingerprint, so that the app starts with the isolated server already trusted.
const fingerprint = () => new Promise((resolve, reject) => {
  const socket = tls.connect({ host: "127.0.0.1", port, rejectUnauthorized: false }, () => {
    resolve(`sha256/${createHash("sha256").update(socket.getPeerCertificate(true).raw).digest("base64")}`);
    socket.destroy();
  });
  socket.on("error", reject);
});

async function startDesktop(directory, url) {
  const userData = path.join(directory, "desktop");
  await fs.mkdir(userData, { recursive: true });
  await fs.writeFile(path.join(userData, "settings.json"), JSON.stringify({ server: url, pins: { [new URL(url).host]: await fingerprint() }, shortcut: false }));
  const child = spawn(electron, ["--no-sandbox", "--disable-gpu", path.join(root, "scripts/perf/desktop-hidden-main.cjs")], { env: { ...process.env, DESKTOP_USER_DATA: userData, HOME: directory, LANG: "en_US.UTF-8" }, stdio: ["pipe", "pipe", process.env.HIDDEN_DEBUG ? "inherit" : "ignore"] });
  const pending = new Map();
  let next = 0;
  const started = new Promise((resolve, reject) => {
    child.once("exit", (code) => reject(new Error(`Electron stopped (${code})`)));
    readline.createInterface({ input: child.stdout }).on("line", (line) => {
      if (!line.startsWith("@@")) return;
      const reply = JSON.parse(line.slice(2));
      if (reply.ready) { resolve(); return; }
      const waiter = pending.get(reply.id);
      pending.delete(reply.id);
      if (reply.error) waiter.reject(new Error(reply.error)); else waiter.resolve(reply.value);
    });
  });
  const send = (op, value) => new Promise((resolve, reject) => { const id = ++next; pending.set(id, { resolve, reject }); child.stdin.write(`${JSON.stringify({ id, op, value })}\n`); });
  await started;
  return { send, stop: () => child.kill("SIGKILL") };
}

async function cpuSeconds(processes) {
  let ticks = 0;
  for (const { pid } of processes) {
    const stat = await fs.readFile(`/proc/${pid}/stat`, "utf8").catch(() => "");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    ticks += (Number(fields[11]) || 0) + (Number(fields[12]) || 0);
  }
  return ticks / TICKS;
}

async function measure(desktop, label) {
  const before = await desktop.send("stats");
  const cpuBefore = await cpuSeconds(before.processes);
  await wait(seconds * 1000);
  const after = await desktop.send("stats");
  const cpu = ((await cpuSeconds(after.processes) - cpuBefore) / seconds) * 100;
  const routes = Object.entries(after.requests).map(([route, count]) => [route, count - (before.requests[route] || 0)]).filter(([, count]) => count > 0).sort((a, b) => b[1] - a[1]);
  const perMinute = (count) => Math.round((count * 60) / seconds * 10) / 10;
  const row = { label, hidden: await desktop.send("run", "document.hidden"), requestsPerMinute: perMinute(routes.reduce((sum, [, count]) => sum + count, 0)), cpuPercent: Math.round(cpu * 10) / 10, routes: Object.fromEntries(routes.slice(0, 12).map(([route, count]) => [route, perMinute(count)])) };
  console.log(JSON.stringify(row));
  return row;
}

let server;
let desktop;
try {
  server = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\necho '✻ Working… (1s · esc to interrupt)'\nwhile [ ! -f \"$HOME/finish\" ]; do sleep 1; done\nclear\necho 'All tests pass.'\nexec sleep 100000\n" });
  // The isolated server always takes free ports: read the one it got.
  port = Number(new URL(server.url).port);
  const { token } = await call("POST", "/api/auth", null, { token: TOKEN });
  const ids = [];
  for (let index = 0; index < agents; index += 1) ids.push((await call("POST", "/api/sessions", token, { name: `Agent ${index + 1}`, assistant: "claude", cwd: server.directory })).session.id);
  desktop = await startDesktop(server.directory, server.url);
  await wait(4000);
  await desktop.send("run", `fetch("/api/auth", { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify({ token: TOKEN }))} }).then((response) => response.ok)`);
  await desktop.send("load", server.url);
  await wait(10_000);
  for (const view of views) {
    await desktop.send("navigate", view === "agent" ? { session: ids[0] } : { view });
    await wait(5000);
    await measure(desktop, `${view}, visible`);
    await desktop.send("hide");
    await wait(3000);
    await measure(desktop, `${view}, hidden`);
    if (view !== views.at(-1)) { await desktop.send("show"); await wait(2000); }
  }
  // Chromium slows a hidden page down most after five minutes: HIDDEN_REST=330 checks the alert past that point.
  await wait(Number(process.env.HIDDEN_REST || 0) * 1000);
  const shownBefore = (await desktop.send("stats")).alerts.length;
  const finishedAt = Date.now();
  await fs.writeFile(path.join(server.directory, "finish"), "");
  // A real agent also reports the end of its turn through its hook, with the access token.
  await wait(1500);
  await call("POST", "/api/hooks/notify", TOKEN, { source: "claude", sessionId: ids[0], event: { hook_event_name: "Stop", last_assistant_message: "All tests pass." } });
  let alert = null;
  for (let attempt = 0; attempt < 120 && !alert; attempt += 1) { await wait(500); alert = (await desktop.send("stats")).alerts[shownBefore] || null; }
  console.log(JSON.stringify({ label: "alert while hidden", delaySeconds: alert ? (alert.at - finishedAt) / 1000 : null, title: alert?.title || null }));
  if (!alert) process.exitCode = 1;
} finally {
  desktop?.stop();
  await server?.stop();
}
