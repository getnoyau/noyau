#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import https from "node:https";
import { execFileSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import { startIsolatedNoyau, TOKEN } from "../../e2e/isolated-noyau.mjs";
import { assess } from "./endurance-metrics.mjs";

const seconds = Number(process.env.ENDURANCE_SECONDS || 1800);
const interval = Number(process.env.ENDURANCE_INTERVAL_SECONDS || 30);
const count = Number(process.env.ENDURANCE_AGENTS || 5);
let port = Number(process.env.PERF_PORT || 5384);
if (!Number.isInteger(seconds) || seconds < 10 || !Number.isInteger(interval) || interval < 1 || seconds < interval * 2 || !Number.isInteger(count) || count < 2 || count > 30 || !Number.isInteger(port) || port < 1024 || port > 65534) throw new Error("Invalid endurance settings");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const report = { settings: { seconds, interval, count }, samples: [] };
const output = process.env.ENDURANCE_REPORT || "endurance-report.json";
let server;
function call(method, route, token, body) {
  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = https.request({ host: "127.0.0.1", port, method, path: route, rejectUnauthorized: false, timeout: 15_000, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(payload ? { "content-type": "application/json", "content-length": payload.length } : {}) } }, (res) => {
      const chunks = []; res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => { if (res.statusCode >= 400) return reject(new Error(`${method} ${route}: HTTP ${res.statusCode}`)); try { resolve(JSON.parse(Buffer.concat(chunks).toString())); } catch (error) { reject(error); } });
    });
    req.on("timeout", () => req.destroy(new Error(`${method} ${route}: timeout`))); req.on("error", reject); req.end(payload);
  });
}
try {
  server = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\ni=0\nwhile true; do i=$((i+1)); echo \"line $i: working on the task\"; sleep 1; done\n" });
  // The isolated server always takes free ports: read the one it got.
  port = Number(new URL(server.url).port);
  const pidText = execFileSync("ss", ["-ltnpH", `sport = :${port}`], { encoding: "utf8" });
  const pid = Number(pidText.match(/pid=(\d+)/)?.[1]);
  if (!pid) throw new Error("Cannot identify isolated server process");
  const token = (await call("POST", "/api/auth", null, { token: TOKEN })).token;
  if (!token) throw new Error("Isolated login did not return a token");
  for (let i = 0; i < count; i++) await call("POST", "/api/sessions", token, { name: `Endurance agent ${i + 1}`, assistant: "claude", cwd: server.directory });
  await wait(10_000);
  const start = performance.now();
  for (let i = 0; i <= Math.floor(seconds / interval); i++) {
    const due = start + i * interval * 1000;
    await wait(Math.max(0, due - performance.now()));
    const list = await call("GET", "/api/sessions", token);
    if (!Array.isArray(list.sessions) || list.sessions.length < count) throw new Error(`Expected ${count} fake agents in session list`);
    const panes = (await server.tmux("list-panes", "-a", "-F", "#{pane_dead}")).trim().split("\n");
    if (panes.filter((pane) => pane === "0").length < count) throw new Error(`Expected ${count} live agent panes`);
    const status = await fs.readFile(`/proc/${pid}/status`, "utf8");
    const rssKb = Number(status.match(/^VmRSS:\s+(\d+)/m)?.[1]);
    if (!rssKb) throw new Error("Cannot read server RSS");
    const sample = { seconds: (performance.now() - start) / 1000, rssMb: rssKb / 1024, fds: (await fs.readdir(`/proc/${pid}/fd`)).length };
    report.samples.push(sample); console.log(JSON.stringify(sample));
  }
  report.verdict = assess(report.samples);
  if (report.verdict.failures.length) throw new Error(report.verdict.failures.join("; "));
} catch (error) {
  report.error = error.message; console.error(error.message); process.exitCode = 1;
} finally {
  if (server) try { await server.stop(); } catch (error) { report.cleanupError = error.message; process.exitCode = 1; }
  await fs.writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
}
