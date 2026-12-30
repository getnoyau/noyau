// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { LocalLlm, runsHere } from "./local-llm.js";

async function fixture({ large = true, small = true } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-llm-"));
  await fs.mkdir(path.join(directory, "llm", "build", "bin"), { recursive: true });
  await fs.writeFile(path.join(directory, "llm", "build", "bin", "llama-server"), "");
  if (large) await fs.writeFile(path.join(directory, "llm", "qwen3b.gguf"), "");
  if (small) await fs.writeFile(path.join(directory, "llm", "qwen.gguf"), "");
  return directory;
}

test("the large model is chosen when memory allows, the small one otherwise", async () => {
  const directory = await fixture();
  const service = new LocalLlm({ dataDir: directory });

  service.largeModelFreeMb = 0;
  assert.match(await service.pickModel(), /qwen3b\.gguf$/);

  // Loaded machine: fall back to the small one rather than slow down the workstation.
  service.largeModelFreeMb = Number.MAX_SAFE_INTEGER;
  assert.match(await service.pickModel(), /qwen\.gguf$/);

  await fs.rm(directory, { recursive: true, force: true });
});

test("without a small model, the large one is used anyway", async () => {
  const directory = await fixture({ small: false });
  const service = new LocalLlm({ dataDir: directory });
  service.largeModelFreeMb = Number.MAX_SAFE_INTEGER;
  assert.match(await service.pickModel(), /qwen3b\.gguf$/);
  await fs.rm(directory, { recursive: true, force: true });
});

test("without any model the engine declares itself absent", async () => {
  const directory = await fixture({ large: false, small: false });
  const service = new LocalLlm({ dataDir: directory });
  assert.equal(await service.pickModel(), null);
  assert.equal(await service.installed(), false);
  await fs.rm(directory, { recursive: true, force: true });
});

test("requests go one at a time and the model stops after inactivity", async () => {
  const directory = await fixture();
  const order = [];
  let healthChecks = 0;
  const service = new LocalLlm({
    dataDir: directory,
    idleMs: 20,
    spawnFn: () => ({ on: () => {}, kill: () => { order.push("stop"); } }),
    fetchFn: async (url) => {
      // The first call must find the server stopped so that it gets launched.
      if (String(url).endsWith("/health")) return { ok: (healthChecks += 1) > 1 };
      order.push("start");
      await new Promise((resolve) => setTimeout(resolve, 15));
      order.push("end");
      return { ok: true, json: async () => ({ choices: [{ message: { content: "ok" } }] }) };
    },
  });

  await Promise.all([service.chat([{ role: "user", content: "a" }]), service.chat([{ role: "user", content: "b" }])]);
  assert.deepEqual(order.slice(0, 4), ["start", "end", "start", "end"]);

  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.ok(order.includes("stop"));

  await fs.rm(directory, { recursive: true, force: true });
});

test("orphaned local model servers from previous runs are stopped", async () => {
  const { LocalLlm } = await import("./local-llm.js");
  const root = await (await import("node:fs/promises")).mkdtemp(path.join(os.tmpdir(), "llm-proc-"));
  const llm = new LocalLlm({ dataDir: root });
  const fsp = await import("node:fs/promises");
  await fsp.mkdir(path.join(root, "999999991"));
  await fsp.writeFile(path.join(root, "999999991", "cmdline"), [llm.binary, "-m", "x", "--port", String(llm.port)].join("\0"));
  await fsp.mkdir(path.join(root, "999999992"));
  await fsp.writeFile(path.join(root, "999999992", "cmdline"), ["/usr/bin/other", "--port", String(llm.port)].join("\0"));
  const stopped = [];
  assert.equal(await llm.reapOrphans({ proc: root, terminate: async (pid) => { stopped.push(pid); return true; } }), 1);
  assert.deepEqual(stopped, [999999991]);
  await fsp.rm(root, { recursive: true, force: true });
});

test("the model runs under a parent-death signal and shutdown waits for it", async () => {
  const directory = await fixture();
  const calls = [];
  const child = { pid: 4242, on: () => {}, kill: (signal) => calls.push(["kill", signal]) };
  const service = new LocalLlm({ dataDir: directory, setpriv: "/usr/bin/setpriv", startTimeoutMs: 50, spawnFn: (command, args) => { calls.push([command, ...args]); return child; }, fetchFn: async () => ({ ok: false }) });
  await service.ensure();
  assert.deepEqual(calls[0].slice(0, 7), ["/usr/bin/setpriv", "--pdeathsig", "TERM", "--", "nice", "-n", "15"]);
  assert.equal(calls[0][7], service.binary);
  service.server = child;
  const waited = [];
  assert.equal(await service.stopAndWait(1000, async (pid, options) => { waited.push([pid, options.timeoutMs]); return true; }), true);
  assert.deepEqual(waited, [[4242, 1000]]);
  assert.equal(service.server, null);
  await fs.rm(directory, { recursive: true, force: true });
});

test("the model stays loaded between bursts unless memory is tight", async () => {
  let free = 16_000;
  const stops = [];
  const service = new LocalLlm({ dataDir: os.tmpdir(), idleMs: 200, tightIdleMs: 10, freeMemMb: () => free });
  service.server = { kill: () => stops.push("stop") };
  service.scheduleIdleStop();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(stops, [], "plenty of memory: no reload after a short pause");
  free = 1_000;
  service.scheduleIdleStop();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(stops, ["stop"]);
  clearTimeout(service.idleTimer);
});

test("under memory pressure the model is not loaded, but one already running still answers", async () => {
  const directory = await fixture();
  let healthy = false;
  let spawned = 0;
  const service = new LocalLlm({
    dataDir: directory,
    idleMs: 0,
    spawnFn: () => { spawned += 1; return { on: () => {}, kill: () => {} }; },
    fetchFn: async (url) => (String(url).endsWith("/health") ? { ok: healthy } : { ok: true, json: async () => ({ choices: [{ message: { content: "ok" } }] }) }),
  });
  service.isHeld = async () => true;
  await assert.rejects(service.chat([{ role: "user", content: "a" }]), { code: "TASK_PAUSED" });
  assert.equal(spawned, 0);
  healthy = true;
  assert.equal(await service.chat([{ role: "user", content: "a" }]), "ok");
  await fs.rm(directory, { recursive: true, force: true });
});

const elf = (machine) => { const header = Buffer.alloc(20); header.writeUInt32BE(0x7f454c46, 0); header.writeUInt16LE(machine, 18); return header; };
const macho = (cpu) => { const header = Buffer.alloc(20); header.writeUInt32LE(0xfeedfacf, 0); header.writeUInt32LE(cpu, 4); return header; };

test("a binary made for another system or processor is recognised", () => {
  const linux = { platform: "linux", arch: "x64" };
  const mac = { platform: "darwin", arch: "arm64" };
  assert.equal(runsHere(elf(0x3e), linux), true);
  assert.equal(runsHere(elf(0x3e), mac), false);
  assert.equal(runsHere(elf(0xb7), linux), false);
  assert.equal(runsHere(macho(0x0100000c), mac), true);
  assert.equal(runsHere(macho(0x01000007), mac), true);
  assert.equal(runsHere(macho(0x0100000c), { platform: "darwin", arch: "x64" }), false);
  assert.equal(runsHere(macho(0x0100000c), linux), false);
  assert.equal(runsHere(Buffer.from("#!/bin/sh\nexec llama-server"), mac), true);
});

test("a binary from another system is not started, and the reason says to install again", async () => {
  const directory = await fixture();
  const foreign = process.platform === "linux" ? macho(0x0100000c) : elf(0x3e);
  await fs.writeFile(path.join(directory, "llm", "build", "bin", "llama-server"), foreign);
  let spawned = 0;
  const service = new LocalLlm({ dataDir: directory, spawnFn: () => { spawned += 1; }, fetchFn: async () => ({ ok: false }) });
  assert.equal(await service.ensure(), false);
  assert.equal(spawned, 0);
  assert.match(service.lastError, /another system.*local-llm-install/);
  await fs.rm(directory, { recursive: true, force: true });
});
