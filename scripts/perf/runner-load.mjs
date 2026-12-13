#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Light load test of the runner tunnel: the hub, the runner and an echo service each in their own process.
// node scripts/perf/runner-load.mjs   (RUNNER_MB=256 RUNNER_STREAMS=50 RUNNER_RTT=0,40)
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fork } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { Runner } from "../../apps/runner/noyau-runner.mjs";
import { RunnerHub } from "../../apps/server/runner-hub.js";
import { RunnerService } from "../../apps/server/runner-service.js";
import { latencyProxy } from "./latency-proxy.mjs";
import { percentiles, processUsage, round } from "./load-stats.mjs";

const megabytes = Number(process.env.RUNNER_MB || 256);
const streams = Number(process.env.RUNNER_STREAMS || 50);
const rtts = (process.env.RUNNER_RTT || "0,40").split(",").map(Number);
const self = fileURLToPath(import.meta.url);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const roles = {
  // One byte selects the service: "s" swallows, "d" sends the requested size, "e" echoes.
  async target() {
    const block = crypto.randomBytes(1024 * 1024);
    const server = net.createServer({ allowHalfOpen: true }, (socket) => {
      socket.on("error", () => {});
      socket.once("readable", () => {
        const mode = socket.read(1)?.toString();
        if (mode === "e") return socket.pipe(socket);
        let received = 0;
        if (mode === "s") return socket.on("data", (chunk) => { received += chunk.length; }).on("end", () => socket.end(String(received)));
        let left = megabytes;
        const push = () => { while (left > 0) { left -= 1; if (!socket.write(block)) return socket.once("drain", push); } socket.end(); };
        return push();
      });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    process.send({ port: server.address().port });
  },
  async hub() {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-runner-load-"));
    const service = new RunnerService({ dataDir });
    await service.load();
    const hub = new RunnerHub({ service, bundle: () => ({ hash: "load" }) });
    const server = http.createServer();
    server.on("upgrade", (request, socket, head) => hub.handleUpgrade(request, socket, head));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { code } = service.createCode("load");
    const paired = await service.pair(code, { name: "load", hostname: "load", os: process.platform }, "127.0.0.1");
    process.send({ port: server.address().port, token: paired.token });
    process.on("message", async (message) => {
      if (message === "status") process.send({ status: hub.status(paired.id), keys: service.keys(paired.id, "load") });
      if (message === "stop") { hub.close(); await fs.rm(dataDir, { recursive: true, force: true }); process.exit(0); }
    });
  },
  async runner() {
    const [url, token, target] = process.argv.slice(3);
    const runner = new Runner({ config: { url, token, resources: [{ id: "load", kind: "tcp", target }] }, log: () => {}, exit: () => {}, detect: async () => [] });
    void runner.start();
    process.send({ ready: true });
  },
};

const children = [];
async function start(role, ...args) {
  const child = fork(self, [role, ...args], { env: process.env });
  children.push(child);
  const [message] = await once(child, "message");
  return { child, ...message };
}

async function tunnelled(endpoint, key, mode) {
  const socket = net.connect({ host: "127.0.0.1", port: endpoint, allowHalfOpen: true });
  socket.setNoDelay(true);
  await once(socket, "connect");
  socket.write(`${key}\n${mode}`);
  return socket;
}

async function throughput(endpoint, key, mode) {
  const socket = await tunnelled(endpoint, key, mode);
  const started = performance.now();
  let received = 0;
  socket.on("data", (chunk) => { received += chunk.length; });
  const ended = once(socket, "end");
  if (mode === "s") {
    const block = crypto.randomBytes(1024 * 1024);
    for (let index = 0; index < megabytes; index += 1) if (!socket.write(block)) await once(socket, "drain");
    socket.end();
  }
  await ended;
  const elapsed = (performance.now() - started) / 1000;
  socket.destroy();
  if (mode === "d" && received !== megabytes * 1024 * 1024) throw new Error(`Received ${received} bytes`);
  return megabytes / elapsed;
}

// Small request and answer, over and over, on every stream at once: what an agent driving a remote tool feels.
async function latency(endpoint, key, count, seconds) {
  const values = [];
  const until = performance.now() + seconds * 1000;
  await Promise.all(Array.from({ length: count }, async () => {
    const socket = await tunnelled(endpoint, key, "e");
    const message = crypto.randomBytes(512);
    while (performance.now() < until) {
      const started = performance.now();
      let left = message.length;
      const answered = new Promise((resolve) => { const onData = (chunk) => { left -= chunk.length; if (left <= 0) { socket.off("data", onData); resolve(); } }; socket.on("data", onData); });
      socket.write(message);
      await answered;
      values.push(performance.now() - started);
      await wait(20);
    }
    socket.destroy();
  }));
  return percentiles(values);
}

async function main() {
  const target = await start("target");
  for (const rtt of rtts) {
    const hub = await start("hub");
    const proxy = rtt ? await latencyProxy(hub.port, rtt) : null;
    const runner = await start("runner", `http://127.0.0.1:${proxy?.port || hub.port}`, hub.token, `127.0.0.1:${target.port}`);
    const status = async () => { hub.child.send("status"); return (await once(hub.child, "message"))[0]; };
    let state = await status();
    for (let attempt = 0; attempt < 100 && !state.status.endpoints?.load; attempt += 1) { await wait(100); state = await status(); }
    const endpoint = Number(state.status.endpoints.load.split(":")[1]);
    const key = state.keys.load;
    const report = { rttMs: rtt };
    const usage = async () => ({ hub: await processUsage(hub.child.pid), runner: await processUsage(runner.child.pid) });
    report.idle = await usage();
    const measured = async (name, run) => {
      const before = await usage();
      const result = await run();
      const after = await usage();
      report[name] = { result, hubCpuSeconds: round(after.hub.cpuSeconds - before.hub.cpuSeconds), runnerCpuSeconds: round(after.runner.cpuSeconds - before.runner.cpuSeconds) };
    };
    await measured("toRunnerMBps", async () => round(await throughput(endpoint, key, "s")));
    await measured("fromRunnerMBps", async () => round(await throughput(endpoint, key, "d")));
    await measured("smallMessagesMs", () => latency(endpoint, key, streams, 5));
    await measured("smallMessagesDuringDownloadMs", async () => {
      const bulk = throughput(endpoint, key, "d");
      const values = await latency(endpoint, key, streams, 2);
      await bulk;
      return values;
    });
    await wait(3000);
    report.after = await usage();
    const quiet = await usage();
    await wait(10_000);
    const rested = await usage();
    report.idleCpuPercent = { hub: round((rested.hub.cpuSeconds - quiet.hub.cpuSeconds) * 10), runner: round((rested.runner.cpuSeconds - quiet.runner.cpuSeconds) * 10) };
    report.streamsLeft = (await status()).status.streams;
    console.log(JSON.stringify(report, null, 1));
    runner.child.kill();
    proxy?.close();
    hub.child.send("stop");
    await once(hub.child, "exit");
  }
}

if (process.argv[2] in roles) await roles[process.argv[2]]();
else try { await main(); } finally { for (const child of children) child.kill(); }
