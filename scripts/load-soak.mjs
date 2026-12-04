#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Light load test on an isolated Noyau (temp folder, free ports, fake profiles); never on the live instance.
// node scripts/load-soak.mjs [--minutes 10] [--upload-mb 200] [--sockets 50] [--logins 200] [--json rapport.json]
import fs from "node:fs/promises";
import { performance } from "node:perf_hooks";
import WebSocket from "ws";
import { ATLAS, hasTmux, request, startServer } from "../apps/server/test-support/real-server.js";

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) => (value.startsWith("--") ? [...pairs, [value.slice(2), all[index + 1]]] : pairs), []));
const MINUTES = Number(args.minutes ?? 10);
const UPLOAD_MB = Number(args["upload-mb"] ?? 200);
const SOCKETS = Number(args.sockets ?? 50);
const LOGINS = Number(args.logins ?? 200);
const PASSWORD = "motdepasse-test-1";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const percentile = (values, p) => { const sorted = [...values].sort((a, b) => a - b); return sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]) : 0; };
const mb = (kb) => Math.round(kb / 102.4) / 10;

async function probe(pid) {
  const status = await fs.readFile(`/proc/${pid}/status`, "utf8");
  const field = (name) => Number(status.match(new RegExp(`^${name}:\\s+(\\d+)`, "m"))?.[1] || 0);
  return { rssKb: field("VmRSS"), hwmKb: field("VmHWM"), threads: field("Threads"), fds: (await fs.readdir(`/proc/${pid}/fd`)).length };
}

async function logins(port, count, concurrency = 10) {
  const times = [];
  const statuses = {};
  let next = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (next < count) {
      next += 1;
      const started = performance.now();
      const result = await request(port, "", "POST", "/api/auth", { json: { identifier: "sam", password: PASSWORD } });
      times.push(performance.now() - started);
      statuses[result.status] = (statuses[result.status] || 0) + 1;
    }
  }));
  return { count, statuses, p50: percentile(times, 0.5), p95: percentile(times, 0.95), max: percentile(times, 1) };
}

async function upload(port, token, pid, sizeMb) {
  const content = Buffer.alloc(sizeMb * 1048576, 7);
  let peak = 0;
  const sampler = setInterval(() => { probe(pid).then((sample) => { peak = Math.max(peak, sample.rssKb); }, () => {}); }, 100);
  const started = performance.now();
  const result = await request(port, token, "POST", `/api/projects/${ATLAS}/files`, { form: { file: { name: `charge-${sizeMb}.bin`, content } } });
  const seconds = (performance.now() - started) / 1000;
  clearInterval(sampler);
  if (result.status !== 201) throw new Error(`Upload of ${sizeMb} MB failed: ${result.status} ${JSON.stringify(result.data)}`);
  const name = result.data.file.name;
  const removed = await request(port, token, "DELETE", `/api/projects/${ATLAS}/files/${encodeURIComponent(name)}`);
  return { sizeMb, status: result.status, seconds: Math.round(seconds * 10) / 10, mbPerSecond: Math.round(sizeMb / seconds), peakRssMb: mb(peak), deleted: removed.status };
}

function openTerminal(port, token, sessionId) {
  return new Promise((resolve) => {
    const started = performance.now();
    const socket = new WebSocket(`wss://127.0.0.1:${port}/ws/terminal/${sessionId}?cols=80&rows=24`, { rejectUnauthorized: false, headers: { authorization: `Bearer ${token}`, origin: `https://127.0.0.1:${port}` } });
    const done = (ok) => resolve({ socket, ok, ms: performance.now() - started });
    socket.once("message", () => done(true));
    socket.once("unexpected-response", () => done(false));
    socket.once("error", () => done(false));
    setTimeout(() => done(false), 15_000);
  });
}

async function sockets(port, token, sessionId, count) {
  const opened = await Promise.all(Array.from({ length: count }, () => openTerminal(port, token, sessionId)));
  const ok = opened.filter((entry) => entry.ok).length;
  await sleep(300);
  await Promise.all(opened.map(({ socket }) => new Promise((resolve) => {
    if (socket.readyState === WebSocket.CLOSED) return resolve();
    socket.once("close", resolve);
    socket.close();
    setTimeout(() => { socket.terminate(); resolve(); }, 3000);
  })));
  return { count, ok, p50: percentile(opened.map((entry) => entry.ms), 0.5), max: percentile(opened.map((entry) => entry.ms), 1) };
}

async function main() {
  if (!hasTmux) throw new Error("tmux is required for the terminals.");
  const cleanups = [];
  const t = { after: (fn) => cleanups.push(fn) };
  const report = { startedAt: new Date().toISOString(), settings: { minutes: MINUTES, uploadMb: UPLOAD_MB, sockets: SOCKETS, logins: LOGINS }, samples: [] };
  try {
    const server = await startServer(t);
    const { port, pid, master, alex } = server;
    const sample = async (label) => { const value = { label, at: Math.round(performance.now() / 1000), ...(await probe(pid)) }; report.samples.push(value); console.log(`[${value.at}s] ${label}: RSS ${mb(value.rssKb)} MB, ${value.fds} file descriptors, ${value.threads} threads`); return value; };
    await sample("startup");

    report.logins = await logins(port, LOGINS);
    console.log("logins", report.logins);
    report.upload = await upload(port, master, pid, UPLOAD_MB);
    console.log("upload", report.upload);
    const session = await alex("POST", "/api/sessions", { json: { assistant: "shell", name: "Charge" } });
    if (session.status !== 201) throw new Error(`Terminal creation failed: ${session.status} ${JSON.stringify(session.data)}`);
    const sessionId = session.data.session.id;
    report.sockets = await sockets(port, master, sessionId, SOCKETS);
    console.log("websockets", report.sockets);
    await sleep(3000);
    const baseline = await sample("after the first wave");

    const end = performance.now() + MINUTES * 60_000;
    let cycles = 0;
    const soak = { logins: [], uploads: [], sockets: [] };
    while (performance.now() < end) {
      cycles += 1;
      soak.logins.push(await logins(port, 20, 4));
      soak.uploads.push(await upload(port, master, pid, 20));
      soak.sockets.push(await sockets(port, master, sessionId, SOCKETS));
      await alex("GET", "/api/sessions");
      if (cycles % 5 === 0) await sample(`cycle ${cycles}`);
    }
    await sleep(15_000);
    const final = await sample("end, after a 15-second cooldown");
    const sessionsList = await alex("GET", "/api/admin/sessions");
    const samSessions = (sessionsList.data?.sessions || []).filter((entry) => entry.profileId === "sam").length;

    // Burst of password attempts: blocked after the limit, done last because the address stays blocked afterwards.
    const brute = {};
    for (let index = 0; index < 30; index += 1) {
      const result = await request(port, "", "POST", "/api/auth", { json: { identifier: "kim", password: `faux-${index}` } });
      brute[result.status] = (brute[result.status] || 0) + 1;
    }

    const soakSockets = soak.sockets.reduce((sum, entry) => sum + entry.ok, 0);
    report.soak = {
      cycles,
      logins: { total: soak.logins.reduce((sum, entry) => sum + entry.count, 0), failures: soak.logins.reduce((sum, entry) => sum + entry.count - (entry.statuses[200] || 0), 0), p95Max: Math.max(...soak.logins.map((entry) => entry.p95)) },
      uploads: soak.uploads.length,
      sockets: { opened: soakSockets, expected: cycles * SOCKETS },
      samSessions,
      bruteForce: brute,
    };
    const cyclesSamples = report.samples.filter((entry) => entry.label.startsWith("cycle"));
    const middle = cyclesSamples[Math.floor(cyclesSamples.length / 2)] || baseline;
    // RSS slope over the second half (MB/min, least squares): a leak climbs steadily, the garbage collector oscillates.
    const tail = cyclesSamples.slice(Math.floor(cyclesSamples.length / 2));
    const slope = (() => {
      if (tail.length < 3) return 0;
      const xs = tail.map((entry) => entry.at / 60), ys = tail.map((entry) => entry.rssKb / 1024);
      const mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length;
      const num = xs.reduce((sum, x, index) => sum + (x - mx) * (ys[index] - my), 0), den = xs.reduce((sum, x) => sum + (x - mx) ** 2, 0);
      return den ? Math.round((num / den) * 10) / 10 : 0;
    })();
    report.verdict = {
      fdsDelta: final.fds - baseline.fds,
      rssBaselineMb: mb(baseline.rssKb),
      rssMiddleMb: mb(middle.rssKb),
      rssFinalMb: mb(final.rssKb),
      rssSecondHalfMb: mb(final.rssKb - middle.rssKb),
      rssSlopeMbPerMin: slope,
      threadsDelta: final.threads - baseline.threads,
    };
    report.verdict.leak = report.verdict.fdsDelta > 8 || slope > 3 || report.verdict.threadsDelta > 4;
    console.log("soak test", report.soak);
    console.log("verdict", report.verdict);
    if (args.json) await fs.writeFile(args.json, `${JSON.stringify(report, null, 2)}\n`);
    process.exitCode = report.verdict.leak || report.soak.sockets.opened !== report.soak.sockets.expected || report.soak.logins.failures ? 1 : 0;
  } finally {
    for (const fn of cleanups.reverse()) await fn();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
