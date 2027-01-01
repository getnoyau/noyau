#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Test machine on a Mac: a Linux virtual machine, started for a run and stopped after it (docs/test-vm.md).
import { execFile, execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { acquireLockAsync } from "../apps/server/check-lock.js";
import { lowerPriority, memoryInfo } from "../apps/server/platform/darwin.js";
import { pidAlive } from "../apps/server/process-reaper.js";
import { asBatchRun, asHeavyRun, asLightRun, isCopy } from "./machine-lock.mjs";
import { isMainScript } from "./main-script.mjs";
import { runTied } from "./tied-process.mjs";

const run = promisify(execFile);
const VM = "tests";
const SSH_PORT = 45022;
const HOME = process.env.NOYAU_TEST_VM_HOME || path.join(os.homedir(), ".lima-tests");
const CONFIG_FILE = process.env.NOYAU_TEST_VM_CONFIG || path.join(os.homedir(), ".config", "noyau", "test-vm.json");
const STATE_FILE = path.join(HOME, "run.json");
const CLIENTS = path.join(HOME, "clients");
const GUARD_LABEL = "dev.noyau.test-vm-guard";
const GUARD_PLIST = path.join(HOME, `${GUARD_LABEL}.plist`);
const FILES = path.join(import.meta.dirname, "test-vm");
const DOMAIN = `gui/${process.getuid?.()}`;
const ENV = { ...process.env, LIMA_HOME: HOME, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH}` };
const MB = 1024;
const TICK_MS = 2000;

// The live Noyau puts idle agents to sleep under 2500 MB: a run ends before that.
export const LIMITS = { stopFreeMb: 3500, startFreeMb: 14_000, swapGrowthMb: 16, slowFactor: 5, slowMs: 30_000, idleMs: 120_000, startWaitMs: 15 * 60_000 };

const USAGE = `Usage: node scripts/suites-vm.mjs <command>
  create            Make the machine (once). It never starts by itself.
  start | stop      Start it, with every check | stop it and start again what was paused.
  run [--light|--batch] -- <command>
                    Start it if needed and run a shell command there, under the machine's lock; --light, --batch: as in suites.mjs shell.
  connect           For ssh's ProxyCommand: starts the machine, then carries one connection.
  status            Its state, as JSON.`;

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } };
const writeState = (state) => { fs.writeFileSync(`${STATE_FILE}.tmp`, JSON.stringify(state)); fs.renameSync(`${STATE_FILE}.tmp`, STATE_FILE); };
const log = (text) => { const line = `${new Date().toISOString()} ${text}\n`; fs.appendFileSync(path.join(HOME, "test-vm.log"), line); process.stderr.write(line); };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const median = (values) => [...values].sort((left, right) => left - right)[Math.floor(values.length / 2)] ?? null;

/** pause: launchd labels stopped during a run. liveUrls: what must stay fast. */
function config() {
  const { pause = [], liveUrls = ["https://127.0.0.1:4242/"] } = readJson(CONFIG_FILE, {});
  return { pause, liveUrls };
}

/** Why the run must stop now, or null. samples: [{ at, freeMb, swapMb, ms: { url: milliseconds } }], oldest first. */
export function stopReason(samples, { swapMb, usualMs }, limits = LIMITS) {
  const last = samples.at(-1);
  if (!last) return null;
  if (last.freeMb < limits.stopFreeMb) return `only ${last.freeMb} MB of memory available`;
  if (last.swapMb - swapMb > limits.swapGrowthMb) return `the Mac started to swap (${last.swapMb - swapMb} MB)`;
  for (const [url, usual] of Object.entries(usualMs)) {
    const isSlow = (sample) => sample.ms[url] > usual * limits.slowFactor;
    let since = null;
    for (const sample of samples) since = isSlow(sample) ? since ?? sample.at : null;
    if (since !== null && last.at - since >= limits.slowMs) return `${url} has taken over ${limits.slowFactor} times its usual ${Math.round(usual)} ms for ${Math.round((last.at - since) / 1000)} s`;
  }
  return null;
}

async function memory() {
  const info = await memoryInfo();
  return { freeMb: Math.round(info.availableKb / MB), swapMb: Math.round((info.swapTotalKb - info.swapFreeKb) / MB) };
}

/** Time of one request in ms, any answer counts. No answer in 10 s counts as 10 s. */
export function responseTime(url, timeoutMs = 10_000) {
  return new Promise((resolve) => {
    const started = performance.now();
    const done = () => resolve(performance.now() - started);
    const request = (url.startsWith("https:") ? https : http).get(url, { rejectUnauthorized: false, agent: false, timeout: timeoutMs }, (response) => { response.resume(); response.on("end", done); response.on("error", () => resolve(timeoutMs)); });
    request.on("timeout", () => request.destroy(new Error("timeout")));
    request.on("error", () => resolve(timeoutMs));
  });
}

async function usualTimes(urls) {
  const entries = await Promise.all(urls.map(async (url) => {
    const times = [];
    for (let i = 0; i < 20; i += 1) { times.push(await responseTime(url)); await sleep(100); }
    return [url, median(times)];
  }));
  return Object.fromEntries(entries);
}

const isCreated = () => fs.existsSync(path.join(HOME, VM, "lima.yaml"));
export function isRunning() {
  const pid = Number(readJson(path.join(HOME, VM, "vz.pid"), 0));
  return pid > 0 && pidAlive(pid);
}

// --- The Mac's side of the isolation ---------------------------------------

/** Both directions, at each start: macOS drops a sandbox rule it does not like without a word. */
async function checkSandbox() {
  const server = net.createServer((socket) => socket.destroy()).listen(0, "0.0.0.0");
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  const reaches = (host, target, isSandboxed) => run(...(isSandboxed ? ["sandbox-exec", ["-f", path.join(FILES, "host.sb"), "nc", "-z", "-G", "5", host, String(target)]] : ["nc", ["-z", "-G", "5", host, String(target)]])).then(() => true, () => false);
  try {
    const own = Object.values(os.networkInterfaces()).flat().filter((entry) => entry.family === "IPv4").map((entry) => entry.address);
    await Promise.all(own.map(async (address) => {
      if (await reaches(address, port, false) && await reaches(address, port, true)) throw new Error(`the sandbox lets the test machine reach this Mac on ${address}`);
    }));
    if (!(await reaches("127.0.0.1", port, false))) throw new Error("the sandbox could not be checked: this Mac does not reach itself");
    if (!(await reaches("registry.npmjs.org", 443, true))) throw new Error("the sandbox blocks the web, or this Mac is offline");
  } finally { server.close(); }
}

// --- Pauses ------------------------------------------------------------------

function pause(labels) {
  const paused = [];
  for (const label of labels) {
    const plist = spawnSync("launchctl", ["print", `${DOMAIN}/${label}`], { encoding: "utf8" }).stdout?.match(/^\s*path = (.+)$/m)?.[1];
    if (plist) paused.push({ label, plist });
  }
  // Written before the first stop: whoever cleans up knows what to start again.
  writeState({ ...readJson(STATE_FILE, {}), paused });
  for (const { label } of paused) { log(`paused ${label}`); spawnSync("launchctl", ["bootout", `${DOMAIN}/${label}`]); }
}

/** Starts again what was paused. Returns the labels that would not start. */
async function resume(paused = []) {
  const failed = [];
  for (const { label, plist } of paused) {
    const isLoaded = () => spawnSync("launchctl", ["print", `${DOMAIN}/${label}`]).status === 0;
    for (let attempt = 0; attempt < 10 && !isLoaded(); attempt += 1) { spawnSync("launchctl", ["bootstrap", DOMAIN, plist]); if (!isLoaded()) await sleep(1000); }
    if (isLoaded()) log(`started again ${label}`); else failed.push(label);
  }
  return failed;
}

// --- The watcher -------------------------------------------------------------

// launchd keeps it alive until it ends well: killed, it comes back, reads the state and finishes the job.
function startGuard() {
  const xml = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const args = [process.execPath, path.resolve(import.meta.filename), "guard"].map((arg) => `<string>${xml(arg)}</string>`).join("");
  fs.writeFileSync(GUARD_PLIST, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${GUARD_LABEL}</string>
<key>ProgramArguments</key><array>${args}</array>
<key>EnvironmentVariables</key><dict><key>NOYAU_TEST_VM_HOME</key><string>${xml(HOME)}</string><key>PATH</key><string>${xml(ENV.PATH)}</string></dict>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
<key>ThrottleInterval</key><integer>2</integer>
<key>StandardErrorPath</key><string>/dev/null</string>
</dict></plist>
`);
  removeGuard();
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (spawnSync("launchctl", ["bootstrap", DOMAIN, GUARD_PLIST]).status === 0) return;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
  }
  throw new Error("the watcher did not start: nothing runs without it");
}

const removeGuard = () => spawnSync("launchctl", ["bootout", `${DOMAIN}/${GUARD_LABEL}`]);

function liveClients() {
  const pids = fs.existsSync(CLIENTS) ? fs.readdirSync(CLIENTS).map(Number) : [];
  return pids.filter((pid) => { if (pidAlive(pid)) return true; fs.rmSync(path.join(CLIENTS, String(pid)), { force: true }); return false; });
}

async function guard() {
  const samples = [];
  let idleSince = Date.now();
  for (;;) {
    const state = readJson(STATE_FILE, null);
    if (!state) return;
    if (state.isStarting ? !pidAlive(state.starter) : !isRunning()) return shutDown(state.isStarting ? "its start was interrupted" : "the machine is off", state.startedAt);
    const [now, times] = await Promise.all([memory(), Promise.all(Object.keys(state.usualMs || {}).map(async (url) => [url, await responseTime(url)]))]);
    samples.push({ at: Date.now(), ...now, ms: Object.fromEntries(times) });
    while (samples[0].at < Date.now() - 5 * 60_000) samples.shift();
    fs.appendFileSync(path.join(HOME, "samples.jsonl"), `${JSON.stringify(samples.at(-1))}\n`);
    const reason = stopReason(samples, { swapMb: state.swapMb ?? 0, usualMs: state.usualMs || {} });
    if (reason) return shutDown(reason, state.startedAt);
    if (state.isStarting || liveClients().length) idleSince = Date.now();
    if (Date.now() - idleSince > LIMITS.idleMs) return shutDown("no connection left", state.startedAt);
    await sleep(TICK_MS);
  }
}

// --- Commands ----------------------------------------------------------------

async function create() {
  if (isCreated()) throw new Error("the machine exists already");
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  const { sshKey } = readJson(process.env.NOYAU_SUITES_CONFIG || path.join(os.homedir(), ".config", "noyau", "suites.json"), {});
  if (!sshKey) throw new Error("no sshKey in suites.json (docs/auto-suites.md)");
  const key = execFileSync("ssh-keygen", ["-y", "-f", sshKey], { encoding: "utf8" }).trim();
  // A new machine has a new host key: the old one would make ssh refuse it.
  fs.rmSync(path.join(HOME, "known_hosts"), { force: true });
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  execFileSync("limactl", ["create", "--tty=false", `--name=${VM}`, "--set", `.param.Key = ${JSON.stringify(key)} | .param.Timezone = ${JSON.stringify(timezone)}`, path.join(FILES, "lima.yaml")], { env: ENV, stdio: "inherit" });
  console.log(`To reach it with ssh, git and rsync, add to ~/.ssh/config:\n${sshAlias()}`);
}

async function start() {
  if (!isCreated()) throw new Error("no machine yet: node scripts/suites-vm.mjs create");
  const release = await acquireLockAsync(path.join(HOME, "start.lock"), { waitMs: LIMITS.startWaitMs });
  if (!release) throw new Error("another start has held the lock for too long");
  try {
    const before = readJson(STATE_FILE, null);
    if (isRunning() && before && !before.isStarting) return;
    if (before || isRunning()) await shutDown("left by an earlier run");
    const deadline = Date.now() + LIMITS.startWaitMs;
    for (let isTold = false; ; await sleep(10_000)) {
      const { freeMb } = await memory();
      if (freeMb >= LIMITS.startFreeMb) break;
      if (Date.now() > deadline) throw new Error(`not started: ${freeMb} MB of memory available, ${LIMITS.startFreeMb} needed`);
      if (!isTold) log(`waiting for memory: ${freeMb} MB available, ${LIMITS.startFreeMb} needed`);
      isTold = true;
    }
    const { pause: labels, liveUrls } = config();
    const [, usualMs, { swapMb }] = await Promise.all([checkSandbox(), usualTimes(liveUrls), memory()]);
    fs.rmSync(path.join(HOME, "samples.jsonl"), { force: true });
    writeState({ starter: process.pid, isStarting: true, startedAt: new Date().toISOString(), swapMb, usualMs, paused: [] });
    try {
      startGuard();
      pause(labels);
      const { status } = spawnSync("sandbox-exec", ["-f", path.join(FILES, "host.sb"), "limactl", "start", "--tty=false", "--timeout", "15m", VM], { env: ENV, stdio: ["ignore", "ignore", fs.openSync(path.join(HOME, "start.log"), "w")] });
      if (status !== 0) throw new Error(`the machine did not start: see ${path.join(HOME, "start.log")}`);
      // The process that holds the machine's disk open is the machine itself.
      for (const pid of spawnSync("lsof", ["-t", path.join(HOME, VM, "disk")], { encoding: "utf8" }).stdout.split("\n").map(Number).filter(Boolean)) await lowerPriority(pid, { nice: 10 });
      writeState({ ...readJson(STATE_FILE, {}), isStarting: false });
      log("started");
    } catch (error) {
      await shutDown(error.message);
      throw error;
    }
  } finally { release(); }
}

/** Stops the machine, by force if needed, then starts again what was paused. The state goes last: until then, any watcher can finish. */
async function shutDown(reason, run = readJson(STATE_FILE, null)?.startedAt) {
  // One at a time, and only for the run it was called for: a slow clean-up must not touch the next run.
  const release = await acquireLockAsync(path.join(HOME, "stop.lock"), { waitMs: 60_000 });
  if (!release) throw new Error("another stop has held the lock for too long");
  try {
    const state = readJson(STATE_FILE, null);
    if (state?.startedAt !== run || (!state && !isRunning())) return;
    log(`stopping: ${reason}`);
    if (isRunning()) spawnSync("limactl", ["stop", VM], { env: ENV, stdio: "ignore", timeout: 20_000 });
    if (isRunning()) spawnSync("limactl", ["stop", "--force", VM], { env: ENV, stdio: "ignore", timeout: 20_000 });
    const failed = await resume(state?.paused);
    if (isRunning() || failed.length) throw new Error(`not finished: ${isRunning() ? "the machine still runs; " : ""}${failed.length ? `not started again: ${failed.join(", ")}` : ""}`);
    fs.rmSync(STATE_FILE, { force: true });
    log("stopped");
  } finally { release(); }
}

async function connect() {
  await start();
  fs.mkdirSync(CLIENTS, { recursive: true });
  const mark = path.join(CLIENTS, String(process.pid));
  fs.writeFileSync(mark, "");
  const leave = (code) => { fs.rmSync(mark, { force: true }); process.exit(code); };
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => leave(1));
  const socket = net.connect(SSH_PORT, "127.0.0.1");
  socket.on("error", (error) => { console.error(error.message); leave(1); });
  socket.on("close", () => leave(0));
  process.stdin.pipe(socket).pipe(process.stdout);
}

/** The ssh alias that makes this machine look like any other: the first connection starts it. */
export function sshAlias() {
  return ["Host noyau-tests", "  User noyau", `  ProxyCommand "${path.join(import.meta.dirname, "test-vm", "connect.sh")}"`, `  UserKnownHostsFile "${path.join(HOME, "known_hosts")}"`, "  StrictHostKeyChecking accept-new", "  ConnectTimeout 1200"].join("\n");
}

function sshArgs() {
  const { sshKey } = readJson(process.env.NOYAU_SUITES_CONFIG || path.join(os.homedir(), ".config", "noyau", "suites.json"), {});
  const quoted = (text) => `"${text}"`;
  return ["-i", sshKey, "-o", "BatchMode=yes", "-o", `UserKnownHostsFile=${path.join(HOME, "known_hosts")}`, "-o", "StrictHostKeyChecking=accept-new", "-o", "ServerAliveInterval=15",
    "-o", `ProxyCommand=${quoted(process.execPath)} ${quoted(import.meta.filename)} connect`, "noyau@noyau-tests"];
}

// Runs COMMAND and says on stderr what memory it left. The sampler ends with its parent: it must not keep the lock.
const WITH_MARGIN = `samples=$(mktemp)
(while kill -0 $$ 2>/dev/null; do awk '/^MemAvailable/{a=$2} /^SwapTotal/{t=$2} /^SwapFree/{f=$2} END{print int(a/1024), int((t-f)/1024)}' /proc/meminfo; sleep 2; done) >> "$samples" 2>/dev/null </dev/null &
bash -c COMMAND
code=$?
awk 'NR==1||$1<low{low=$1} $2>swap{swap=$2} END{print "test machine: lowest available memory " low " MB, swap " swap+0 " MB"}' "$samples" >&2
rm -f "$samples"
exit $code`;

async function runCommand(...words) {
  const wrap = { "--light": asLightRun, "--batch": asBatchRun }[words[0]];
  const rest = wrap ? words.slice(1) : words;
  const command = (rest[0] === "--" ? rest.slice(1) : rest).join(" ");
  if (!command) throw new Error("run needs a command");
  if (isCopy(command)) {
    process.exitCode = await runTied("ssh", [...sshArgs(), command]);
    return;
  }
  const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`;
  const measured = WITH_MARGIN.replace("COMMAND", () => quote(command));
  process.exitCode = await runTied("ssh", [...sshArgs(), `export PATH="$HOME/ci-node/bin:$PATH"; ${wrap ? wrap(measured) : asHeavyRun(measured, command)}`]);
}

async function status() {
  const state = readJson(STATE_FILE, null);
  console.log(JSON.stringify({ isCreated: isCreated(), isRunning: isRunning(), clients: liveClients().length, state, ...(await memory()) }, null, 2));
}

const COMMANDS = { create, start, stop: () => shutDown("asked"), run: runCommand, connect, status, guard: () => guard().then(removeGuard) };

if (isMainScript(import.meta.url)) {
  const [name, ...args] = process.argv.slice(2);
  if (!COMMANDS[name] || process.platform !== "darwin") {
    console.error(process.platform === "darwin" ? USAGE : "This machine is not a Mac: use docs/auto-suites.md instead.");
    process.exit(2);
  }
  COMMANDS[name](...args).catch((error) => { console.error(error.message); process.exit(1); });
}
