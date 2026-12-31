// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import * as linux from "./linux.js";
import * as darwin from "./darwin.js";
import * as win32 from "./win32.js";
import * as systemd from "./service-systemd.js";
import * as launchd from "./service-launchd.js";
import { platformFor, openUrl, describe } from "./index.js";
import { readPlatformMemory } from "../memory-guard.js";
import { processTree, demoteAgents, backgroundCommands } from "../process-priority.js";
import { parseArgs } from "../bin/noyau.mjs";

const stat = (pid, name, ppid, { utime = 10, stime = 5, rssPages = 256, start = 1000 } = {}) => {
  const fields = new Array(50).fill("0");
  fields[0] = "S"; fields[1] = String(ppid); fields[11] = String(utime); fields[12] = String(stime); fields[19] = String(start); fields[21] = String(rssPages);
  return `${pid} (${name}) ${fields.join(" ")}`;
};

async function fakeProc() {
  const proc = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-proc-"));
  const make = async (pid, name, ppid, extra = {}) => {
    const dir = path.join(proc, String(pid));
    await fs.mkdir(path.join(dir, "task", String(pid)), { recursive: true });
    await fs.mkdir(path.join(dir, "fd"), { recursive: true });
    await fs.writeFile(path.join(dir, "stat"), stat(pid, name, ppid, extra));
    await fs.writeFile(path.join(dir, "cmdline"), `${(extra.args || [name]).join("\0")}\0`);
    await fs.writeFile(path.join(dir, "environ"), `${(extra.env || []).join("\0")}\0`);
    await fs.writeFile(path.join(dir, "status"), `Name:\t${name}\nVmSwap:\t    ${extra.swapKb || 0} kB\n`);
    await fs.writeFile(path.join(dir, "oom_score_adj"), "0");
    await fs.writeFile(path.join(dir, "task", String(pid), "children"), `${(extra.children || []).join(" ")} `);
  };
  await make(1, "systemd", 0);
  await make(100, "tmux: server", 1, { children: [200] });
  await make(200, "claude", 100, { args: ["/usr/bin/node", "/opt/claude", "--chrome"], env: ["NOYAU_SESSION_ID=abc", "HOME=/h"], children: [300], swapKb: 2048, start: 5000 });
  await make(300, "my worker", 200, { args: ["npm", "test"] });
  await fs.symlink("/tmp/rollout-x.jsonl", path.join(proc, "200", "fd", "3"));
  await fs.symlink("/srv/project", path.join(proc, "200", "cwd"));
  await fs.writeFile(path.join(proc, "meminfo"), "MemTotal:       16000000 kB\nMemFree:         1000000 kB\nMemAvailable:    8000000 kB\nSwapTotal:       4000000 kB\nSwapFree:        3000000 kB\n");
  await fs.writeFile(path.join(proc, "stat"), "cpu  100 0 50 800 50 0 0 0 0 0\nbtime 1700000000\n");
  return proc;
}

test("linux: fake /proc read as before (processes, arguments, environment, open files)", async () => {
  const proc = await fakeProc();
  const list = await linux.listProcesses({ proc });
  assert.deepEqual(list.get(300), { name: "my worker", ppid: 200, ticks: 15, rssKb: 1024 });
  assert.deepEqual(await linux.processArgs(200, { proc }), ["/usr/bin/node", "/opt/claude", "--chrome"]);
  assert.equal(await linux.processCommand(300, { proc }), "npm test");
  assert.deepEqual(await linux.processEnv(200, { proc }), ["NOYAU_SESSION_ID=abc", "HOME=/h"]);
  assert.equal(await linux.processEnv(999, { proc }), null);
  assert.equal(await linux.processCwd(200, { proc }), "/srv/project");
  assert.deepEqual(await linux.childPids(200, { proc }), [300]);
  assert.deepEqual(await linux.openFiles(200, { proc }), ["/tmp/rollout-x.jsonl"]);
  assert.equal(await linux.processSwapKb(200, { proc }), 2048);
  assert.equal(await linux.processStartMs(200, { proc }), (1700000000 + 50) * 1000);
  assert.deepEqual((await linux.listCommands({ proc })).find((item) => item.pid === 300), { pid: 300, args: "npm test" });
});

test("linux: memory, CPU and priority from /proc", async () => {
  const proc = await fakeProc();
  assert.deepEqual(await linux.memoryInfo({ file: path.join(proc, "meminfo") }), { totalKb: 16000000, availableKb: 8000000, swapTotalKb: 4000000, swapFreeKb: 3000000 });
  assert.equal(linux.parseMeminfo(""), null);
  assert.deepEqual(await linux.cpuTimes({ file: path.join(proc, "stat") }), { idle: 850, total: 1000 });
  const priorities = new Map();
  const result = await linux.lowerPriority(200, { proc, getPriority: (pid) => priorities.get(pid) || 0, setPriority: (pid, value) => priorities.set(pid, value) });
  assert.deepEqual(result, { reniced: true, oom: true });
  assert.equal(await fs.readFile(path.join(proc, "200", "oom_score_adj"), "utf8"), "500");
  assert.deepEqual(await linux.lowerPriority(200, { proc, getPriority: (pid) => priorities.get(pid) || 0, setPriority: () => assert.fail("déjà baissé") }), { reniced: false, oom: false });
});

test("linux: URL opening through xdg-open, or through Windows under WSL2", () => {
  assert.deepEqual(linux.openUrlCommand("http://localhost:4242", { env: {} }), ["xdg-open", ["http://localhost:4242"]]);
  assert.deepEqual(linux.openUrlCommand("http://x/?a=1&b=2", { env: { WSL_DISTRO_NAME: "Ubuntu" } }), ["cmd.exe", ["/c", "start", "", "http://x/?a=1^&b=2"]]);
  assert.equal(linux.isWsl({}, "6.8.0-generic"), false);
  assert.equal(linux.isWsl({}, "5.15.153.1-microsoft-standard-WSL2"), true);
});

const PS_LIST = `    1     0  12000   1:02.50 /sbin/launchd
  501     1  80000   0:10.00 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome
  502   501 120000 1-01:00:00 /usr/local/bin/node
`;
const VM_STAT = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                               10000.
Pages active:                            200000.
Pages inactive:                           50000.
Pages speculative:                         2000.
Pages wired down:                         90000.
`;

// Recorded on a Mac (macOS 27): 19368 and 10700 are virtual machines whose RSS said 16.2 GB and 3.1 GB at that moment.
const TOP_MEMORY = `Processes: 965 total, 3 running, 962 sleeping, 5071 threads 
2026/12/31 15:01:23
Load Avg: 9.68, 8.58, 6.44 
CPU usage: 54.41% user, 6.92% sys, 38.66% idle 
SharedLibs: 926M resident, 104M data, 94M linkedit.
MemRegions: 191144 total, 3472M resident, 148M private, 14G shared.
PhysMem: 35G used (3758M wired, 6332M compressor), 515M unused.
VM: 445T vsize, 57G framework vsize, 0(0) swapins, 0(0) swapouts.
Networks: packets: 31731823/49G in, 41984384/64G out.
Disks: 13114077/406G read, 16433896/413G written.

PID    MEM  
98726  7312K
96672  14M  
95914  119M 
19368  10G  
10700  6163M
`;

function fakeRun(outputs) {
  const calls = [];
  const run = async (command, args) => {
    calls.push([command, ...args].join(" "));
    const key = Object.keys(outputs).find((prefix) => [command, ...args].join(" ").startsWith(prefix));
    if (!key || outputs[key] instanceof Error) throw outputs[key] || new Error(`inconnu : ${command}`);
    return { stdout: outputs[key] };
  };
  run.calls = calls;
  return run;
}

test("macOS: the physical footprint of every process comes from one top", async () => {
  const run = fakeRun({ "top -l 1": TOP_MEMORY });
  const footprints = await darwin.processFootprints({ run });
  assert.deepEqual([...footprints], [[98726, 7312], [96672, 14 * 1024], [95914, 119 * 1024], [19368, 10 * 1024 * 1024], [10700, 6163 * 1024]]);
  assert.equal(run.calls.length, 1);
  assert.deepEqual([...darwin.parseTopMemory("12*  0B  \n13   512M+\n14   3M-  \n")], [[12, 0], [13, 512 * 1024], [14, 3 * 1024]]);
  assert.equal((await darwin.processFootprints({ run: fakeRun({}) })).size, 0);
});

test("macOS: ps, vm_stat, sysctl and lsof outputs parsed", async () => {
  assert.equal(darwin.parsePsTime("1:02.50"), 6250);
  assert.equal(darwin.parsePsTime("1-01:00:00"), 90000 * 100);
  const list = darwin.parsePsList(PS_LIST);
  assert.deepEqual(list.get(501), { name: "Google Chrome", file: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ppid: 1, ticks: 1000, rssKb: 80000 });
  assert.equal(list.get(502).name, "node");
  assert.equal(darwin.parseVmStat(VM_STAT), Math.round((62000 * 16384) / 1024));
  assert.deepEqual(darwin.parseSwapUsage("total = 2048.00M  used = 1024.50M  free = 1023.50M  (encrypted)"), { swapTotalKb: 2097152, swapFreeKb: 1048064 });
  const run = fakeRun({
    "ps -axo": PS_LIST,
    "ps -axww": "  501 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome\n  610 /Applications/Google Chrome.app/Contents/Frameworks/Helper (Renderer).app/x --type=renderer\n",
    "ps -ww -o args= -p 502": "/usr/local/bin/node /opt/claude --chrome\n",
    "ps -E -axww": "  502 /usr/local/bin/node /opt/server.js HOME=/Users/x NOYAU_SESSION_ID=abc TERM=xterm\n  503 /bin/zsh HOME=/Users/x\n",
    "ps -E": "/usr/local/bin/node /opt/claude NOYAU_SESSION_ID=abc HOME=/Users/x\n",
    "ps -o lstart=": "Thu Nov 26 10:00:00 2026\n",
    "lsof -a": "p502\nfcwd\nn/Users/x/projet\n",
    "lsof -n": "p502\nf3\nn/tmp/rollout-y.jsonl\n",
    "pgrep -P 501": "502\n",
    "pgrep -P 502": new Error("aucun"),
    vm_stat: VM_STAT,
    "sysctl -n vm.swapusage": "total = 0.00M  used = 0.00M  free = 0.00M",
  });
  assert.equal((await darwin.listProcesses({ run })).size, 3);
  assert.equal((await darwin.listCommands({ run })).length, 2);
  assert.deepEqual(await darwin.processArgs(502, { run }), ["/usr/local/bin/node", "/opt/claude", "--chrome"]);
  assert.deepEqual(await darwin.processEnv(502, { run }), ["NOYAU_SESSION_ID=abc", "HOME=/Users/x"]);
  assert.deepEqual([...await darwin.processesWithEnv("NOYAU_SESSION_ID", { run })], [[502, "abc"]]);
  await assert.rejects(darwin.processesWithEnv("NOYAU_SESSION_ID", { run: fakeRun({}) }));
  assert.equal(await darwin.processCwd(502, { run }), "/Users/x/projet");
  assert.deepEqual(await darwin.openFiles(502, { run }), ["/tmp/rollout-y.jsonl"]);
  assert.deepEqual(await darwin.childPids(501, { run }), [502]);
  assert.deepEqual(await darwin.childPids(502, { run }), []);
  assert.equal(await darwin.processStartMs(502, { run }), new Date(2026, 10, 26, 10, 0, 0).getTime());
  const memory = await darwin.memoryInfo({ run });
  assert.equal(memory.swapTotalKb, 0);
  assert.ok(memory.availableKb > 0 && memory.availableKb <= memory.totalKb);
  assert.deepEqual(darwin.cpuTimes([{ times: { user: 10, nice: 0, sys: 5, idle: 85, irq: 0 } }]), { idle: 85, total: 100 });
  assert.deepEqual(darwin.openUrlCommand("http://localhost:4242"), ["open", ["http://localhost:4242"]]);
  assert.deepEqual(await darwin.lowerPriority(502, { getPriority: () => 0, setPriority: () => {} }), { reniced: true, oom: false });
});

test("native Windows: neutral functions, nothing crashes", async () => {
  assert.equal((await win32.listProcesses()).size, 0);
  assert.equal(await win32.processEnv(1), null);
  assert.deepEqual(await win32.lowerPriority(1), { reniced: false, oom: false });
  assert.ok((await win32.memoryInfo()).totalKb > 0);
  assert.equal(win32.diskScanCommand(), null);
  await assert.rejects(win32.service.install({}), /WSL2/);
  assert.equal((await win32.service.status()).active, false);
  assert.equal(await win32.isProcessRunning("cloudflared", { run: async () => ({ stdout: "cloudflared.exe  42 Console" }) }), true);
});

test("implementation choice and URL opening", async () => {
  assert.equal(platformFor("linux"), linux);
  assert.equal(platformFor("darwin"), darwin);
  assert.equal(platformFor("win32"), win32);
  assert.equal(platformFor("freebsd"), darwin);
  assert.equal(describe(win32).service, null);
  let spawned = null;
  const spawnImpl = (command, args) => { spawned = [command, args]; const child = new EventEmitter(); child.unref = () => {}; setImmediate(() => child.emit("spawn")); return child; };
  assert.equal(await openUrl("http://localhost:4242", { implementation: darwin, spawnImpl }), true);
  assert.deepEqual(spawned, ["open", ["http://localhost:4242"]]);
  assert.throws(() => openUrl("file:///etc/passwd", { implementation: darwin, spawnImpl }), /http/);
});

test("memory-guard outside Linux: same shape from the platform layer", async () => {
  const info = await readPlatformMemory({ memoryInfo: async () => ({ totalKb: 8 * 1024 * 1024, availableKb: 2 * 1024 * 1024, swapTotalKb: 1024, swapFreeKb: 256 }) });
  assert.deepEqual(info, { availableMb: 2048, totalMb: 8192, swapUsedRatio: 0.75 });
  await assert.rejects(readPlatformMemory({ memoryInfo: async () => null }));
});

test("priorities and sleep without /proc: tree through ps, disabled on Windows", async () => {
  const implementation = { ...darwin, listProcesses: async () => darwin.parsePsList(PS_LIST), processCommand: async (pid) => (pid === 502 ? "node build.js" : "") };
  const tree = await processTree(null, { implementation });
  assert.deepEqual(tree.get(501), [502]);
  assert.deepEqual(await backgroundCommands(501, { proc: null, implementation }), [{ pid: 502, args: "node build.js" }]);
  assert.deepEqual(await demoteAgents([501], { implementation: win32 }), { reniced: 0, oom: 0 });
  const seen = [];
  const lowering = { ...implementation, lowerPriority: async (pid) => { seen.push(pid); return { reniced: true, oom: false }; } };
  assert.deepEqual(await demoteAgents([501], { proc: null, implementation: lowering, protect: [] }), { reniced: 2, oom: 0 });
  assert.deepEqual(seen.sort(), [501, 502]);
});

test("systemd service: unit generated, installed, never overwriting a foreign unit", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-home-"));
  const run = fakeRun({ systemctl: "", loginctl: "" });
  const unit = systemd.render({ nodePath: "/opt/node/bin/node", appDir: "/srv/noyau app", port: 4300, dataDir: path.join(home, "data"), home });
  assert.match(unit, /^# Generated by/);
  assert.match(unit, /WorkingDirectory=\/srv\/noyau app/);
  assert.match(unit, /ExecStart=\/opt\/node\/bin\/node apps\/server\/index.js/);
  assert.match(unit, /Environment=PORT=4300/);
  assert.match(unit, /Environment=MALLOC_ARENA_MAX=2/);
  assert.match(unit, /KillMode=process/);
  const result = await systemd.install({ appDir: "/srv/noyau", nodePath: "/opt/node/bin/node", port: 4300 }, { run, home });
  assert.equal(result.file, path.join(home, ".config/systemd/user/noyau.service"));
  assert.ok(run.calls.includes("systemctl --user enable noyau.service"));
  // A reinstall over a running service must reload it.
  assert.ok(run.calls.indexOf("systemctl --user restart noyau.service") > run.calls.indexOf("systemctl --user daemon-reload"));
  await fs.writeFile(result.file, unit.replace(systemd.MARKER, "# Généré par « noyau service install »"));
  await systemd.install({ appDir: "/x" }, { run, home });
  assert.match(await fs.readFile(result.file, "utf8"), /^# Generated by/);
  await fs.writeFile(result.file, "[Unit]\nDescription=unité du propriétaire\n");
  await assert.rejects(systemd.install({ appDir: "/x" }, { run, home }), /--force/);
  await assert.rejects(systemd.uninstall({}, { run, home }), /--force/);
  assert.equal((await systemd.uninstall({ force: true }, { run, home })).removed, true);
  const status = await systemd.status({ home, run: async () => { throw Object.assign(new Error("inactive"), { stdout: "inactive\n" }); } });
  assert.deepEqual([status.installed, status.active, status.state], [false, false, "not installed"]);
  // A unit with the same name elsewhere (system unit, other installation) doesn't count as our service.
  const foreign = await systemd.status({ home, run: async () => ({ stdout: "active\n" }) });
  assert.deepEqual([foreign.installed, foreign.active], [false, false]);
});

test("macOS service: LaunchAgent generated and loaded by launchctl", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-home-"));
  const run = fakeRun({ "launchctl bootout": new Error("absent"), "launchctl bootstrap": "", "launchctl print": "state = running\n" });
  const plist = launchd.render({ nodePath: "/opt/homebrew/bin/node", appDir: "/Users/x/.noyau/app", port: 4242, home });
  assert.match(plist, /<key>Label<\/key><string>dev\.noyau\.server<\/string>/);
  assert.match(plist, /\/opt\/homebrew\/bin/);
  // SIGUSR1 must not open the debugger of the running service.
  if (process.allowedNodeEnvironmentFlags.has("--disable-sigusr1")) assert.match(plist, /<string>--disable-sigusr1<\/string><string>server\/index\.js<\/string>/);
  const result = await launchd.install({ appDir: "/Users/x/.noyau/app" }, { run, home });
  assert.equal(result.file, path.join(home, "Library/LaunchAgents/dev.noyau.server.plist"));
  assert.ok(run.calls.some((call) => call.startsWith("launchctl bootstrap gui/")));
  assert.equal((await launchd.status({ run, home })).active, true);
  await fs.rm(home, { recursive: true, force: true });
});

test("macOS service: bootstrap retried while the old job is still unloading, tools found on the install PATH", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-home-"));
  const tools = path.join(home, "deps");
  await fs.mkdir(tools);
  await fs.writeFile(path.join(tools, "tmux"), "#!/bin/sh\n", { mode: 0o755 });
  let bootstraps = 0;
  const run = async (command, args) => {
    if (args[0] === "bootstrap" && ++bootstraps === 1) throw new Error("Bootstrap failed: 5: Input/output error");
    return { stdout: "" };
  };
  await launchd.install({ appDir: "/Users/x/.noyau/app" }, { run, home });
  assert.equal(bootstraps, 2);
  const previous = process.env.PATH;
  process.env.PATH = `${tools}:${previous}`;
  try {
    assert.match(launchd.render({ nodePath: "/opt/homebrew/bin/node", appDir: "/a", home }), new RegExp(`${tools}:`));
  } finally {
    process.env.PATH = previous;
    await fs.rm(home, { recursive: true, force: true });
  }
});

test("commande noyau : options", () => {
  assert.deepEqual(parseArgs(["service", "install", "--port", "4300", "--force"]), { _: ["service", "install"], port: "4300", force: true });
  assert.deepEqual(parseArgs(["open", "--setup", "--port=5000"]), { _: ["open"], setup: true, port: "5000" });
});
