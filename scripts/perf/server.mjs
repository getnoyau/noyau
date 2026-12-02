#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Lab measurement of server cost with N busy fake agents on an isolated Noyau (needs a built dist/).
// Example: node scripts/perf/server.mjs 20 60 480   (live writing agents, window seconds, idle agents)
import fs from "node:fs";
import https from "node:https";
import { execFileSync } from "node:child_process";
import { startIsolatedNoyau, TOKEN } from "../../e2e/isolated-noyau.mjs";

const agents = Number(process.argv[2] || 20);
const windowSeconds = Number(process.argv[3] || 60);
const idleAgents = Number(process.argv[4] || 0);
if (!Number.isInteger(agents) || agents < 1 || agents > 100) throw new Error("Agent count must be 1–100");
if (!Number.isInteger(windowSeconds) || windowSeconds < 10 || windowSeconds > 600) throw new Error("Window must be 10–600 s");
const ports = [Number(process.env.PERF_PORT || 5384), Number(process.env.PERF_PORT || 5384) + 1];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// utime + stime + children's, in clock ticks: tmux and git children spawned by the server count too.
const procTicks = (id) => { try { const f = fs.readFileSync(`/proc/${id}/stat`, "utf8").split(") ")[1].split(" "); return Number(f[11]) + Number(f[12]) + Number(f[13]) + Number(f[14]); } catch { return 0; } };
const ticks = () => procTicks(pid);
const forks = () => Number(fs.readFileSync("/proc/stat", "utf8").match(/^processes (\d+)/m)[1]);
const hz = Number(execFileSync("getconf", ["CLK_TCK"]).toString().trim()) || 100;

// Fake agent: steady output, like an agent writing.
const server = await startIsolatedNoyau({ claudeScript: "#!/bin/sh\ni=0\nwhile true; do i=$((i+1)); echo \"line $i: working on the task\"; sleep 1; done\n", ports });
let pid = 0;
function call(method, route, token, body) {
  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const started = process.hrtime.bigint();
    const request = https.request({ host: "127.0.0.1", port: ports[0], method, path: route, rejectUnauthorized: false, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(payload ? { "content-type": "application/json", "content-length": payload.length } : {}) } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        const text = Buffer.concat(chunks);
        if (response.statusCode >= 400) return reject(new Error(`${method} ${route} ${response.statusCode} ${text.toString().slice(0, 200)}`));
        resolve({ ms: Number(process.hrtime.bigint() - started) / 1e6, bytes: text.length, data: (() => { try { return JSON.parse(text); } catch { return null; } })() });
      });
    });
    request.on("error", reject);
    request.end(payload);
  });
}
const stats = (values) => { const s = [...values].sort((a, b) => a - b); return { median: +s[Math.floor(s.length / 2)].toFixed(1), p95: +s[Math.min(s.length - 1, Math.floor(s.length * 0.95))].toFixed(1), max: +s.at(-1).toFixed(1) }; };

try {
  pid = Number(execFileSync("sh", ["-c", `ss -ltnpH 'sport = :${ports[0]}' | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2`]).toString().trim());
  if (!pid) throw new Error("server pid not found");
  const token = (await call("POST", "/api/auth", null, { token: TOKEN })).data.token;
  for (let i = 0; i < agents; i++) await call("POST", "/api/sessions", token, { name: `Perf agent ${i + 1}`, assistant: "claude", cwd: server.directory });
  for (let i = 0; i < idleAgents; i++) await server.tmux("new-session", "-d", "-s", `idle-agent-${i}`, "-c", server.directory, "sleep 86400");
  await wait(10_000);
  const tmuxPid = Number((await server.tmux("display-message", "-p", "#{pid}")).trim());

  const samples = [];
  for (let i = 0; i < 15; i++) { await wait(1_700); samples.push(await call("GET", "/api/sessions", token)); }
  const listed = samples.at(-1).data?.sessions?.length || 0;

  const idleStart = { node: ticks(), tmux: procTicks(tmuxPid), forks: forks() };
  await wait(windowSeconds * 1000);
  const idle = { node: ticks() - idleStart.node, tmux: procTicks(tmuxPid) - idleStart.tmux, forks: forks() - idleStart.forks };

  // One open tab: the 5 s main refresh and the 10 s badge, as the client does.
  const clientStart = { node: ticks(), tmux: procTicks(tmuxPid), forks: forks() };
  let bytes = 0, requests = 0;
  const end = Date.now() + windowSeconds * 1000;
  for (let n = 0; Date.now() < end; n++) {
    const batch = [call("GET", "/api/sessions", token), call("GET", "/api/projects", token), call("GET", "/api/modules", token)];
    if (n % 2 === 0) batch.push(call("GET", "/api/todos/unread", token));
    for (const result of await Promise.all(batch)) { bytes += result.bytes; requests++; }
    await wait(5_000);
  }
  const client = { node: ticks() - clientStart.node, tmux: procTicks(tmuxPid) - clientStart.tmux, forks: forks() - clientStart.forks };
  const pct = (t) => +((t / hz) / windowSeconds * 100).toFixed(2);
  console.log(JSON.stringify({
    agents, idleAgents, listed, windowSeconds,
    sessions: { ...stats(samples.map((s) => s.ms)), bytes: samples.at(-1).bytes, note: "15 requests 1.7 s apart (past the 1.5 s server cache), ms" },
    idle: { nodeCpuPct: pct(idle.node), tmuxCpuPct: pct(idle.tmux), systemForks: idle.forks },
    oneClient: { nodeCpuPct: pct(client.node), tmuxCpuPct: pct(client.tmux), systemForks: client.forks, requests, responseBytes: bytes },
    note: "CPU % of one core over the window; systemForks counts every process created on the machine, so it includes unrelated load.",
  }, null, 2));
} finally {
  await server.stop();
}
