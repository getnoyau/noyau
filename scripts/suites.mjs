#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Automatic full suites on the CI machine (docs/auto-suites.md): watch the private repo's branches, send each new head
// to the queue there, and report finished runs to the agent of the branch and to the integrator.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { agentsForBranch, changedRefs, failureKeys, formatStatusLine, formatSummary, MAIN_BRANCH, parseLsRemote, parseWorktreeList } from "./suites-queue.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
// Machine address, name, key and integrator stay out of the repo (it is exported publicly).
const CONFIG_FILE = process.env.NOYAU_SUITES_CONFIG || path.join(os.homedir(), ".config", "noyau", "suites.json");
const CONFIG = readConfig();
const HOST = CONFIG.host;
const HOST_NAME = CONFIG.name || "ci-machine";
const SSH_KEY = CONFIG.sshKey || path.join(os.homedir(), ".ssh", "id_ed25519");
const REMOTE_ROOT = "noyau-suites"; // relative to the remote home
const REMOTE_NODE = "ci-node/bin/node";
const STATE_DIR = process.env.NOYAU_SUITES_STATE || path.join(os.homedir(), ".local", "state", "noyau-suites");
const STATE_FILE = path.join(STATE_DIR, "state.json");
const MIRROR = path.join(STATE_DIR, "mirror.git");
const INTEGRATOR = CONFIG.integrator;
const DEFAULT_INTERVAL_SECONDS = 60;
const KEPT_NOTIFIED_IDS = 500;
const SSH_OPTIONS = ["-i", SSH_KEY, "-o", "BatchMode=yes", "-o", "ConnectTimeout=10"];
const UNIT_NAME = "noyau-suites.service";
const POLL_UNIT_NAME = "noyau-suites-poll.service";

const USAGE = `Usage: node scripts/suites.mjs <command>
  status [--json]        Queue and last result on ${HOST_NAME}, one line.
  poll [--only regex]    One pass: queue new branch heads, report finished runs.
  watch [--interval s] [--only regex]
                         Poll forever (the ${POLL_UNIT_NAME} user unit runs this).
  enqueue <branch> [sha] Queue a branch now (sha defaults to its head on origin).
  results [count]        Recent results as JSON.
  install [--local]      Install or update the runner on ${HOST_NAME}; --local also installs the poll unit here.`;

const commands = { status, poll, watch, enqueue, results, install };
const [command, ...args] = process.argv.slice(2);
if (!commands[command]) {
  console.error(USAGE);
  process.exit(command ? 2 : 0);
}
if (!HOST || !INTEGRATOR) {
  console.error(`Configure the CI machine in ${CONFIG_FILE}: { "host": "user@address", "name": "...", "sshKey": "...", "integrator": "<agent id>" }`);
  process.exit(2);
}
await commands[command](...args);

// --- Commands -------------------------------------------------------------

function status(flag) {
  const remote = JSON.parse(runner(["status"]));
  console.log(flag === "--json" ? JSON.stringify(remote, null, 2) : formatStatusLine(remote, { host: HOST_NAME }));
}

function results(count = "10") {
  console.log(JSON.stringify(JSON.parse(runner(["results", String(count)])), null, 2));
}

function enqueue(branch, sha) {
  if (!branch) throw new Error("enqueue needs a branch");
  const head = sha || parseLsRemote(git(["ls-remote", "origin", `refs/heads/${branch}`]))[branch];
  if (!head) throw new Error(`${branch}: no such branch on origin`);
  console.log(`queued ${sendToQueue(branch, head)}`);
}

function poll(...pollArgs) {
  const only = optionValue(pollArgs, "--only");
  const state = readState();
  const refs = Object.fromEntries(Object.entries(parseLsRemote(git(["ls-remote", "origin", "refs/heads/*"]))).filter(([branch]) => !only || new RegExp(only).test(branch)));
  const isFirstPoll = !state.refs;
  if (isFirstPoll) reportResults(state);
  // The first poll queues main only (unless its head already ran), so branches have a main run to be compared with.
  const needsMainRun = refs[MAIN_BRANCH] && refs[MAIN_BRANCH] !== state.mainSha;
  const changes = isFirstPoll ? (needsMainRun ? [{ branch: MAIN_BRANCH, sha: refs[MAIN_BRANCH] }] : []) : changedRefs(state.refs, refs);
  for (const { branch, sha } of changes) {
    try {
      log(`queued ${sendToQueue(branch, sha)}`);
    } catch (error) {
      log(`${branch}@${sha.slice(0, 8)} not queued: ${error.message}`);
      delete refs[branch]; // retried on the next poll
    }
  }
  state.refs = refs;
  if (!isFirstPoll) reportResults(state);
  writeState(state);
}

async function watch(...watchArgs) {
  const intervalMs = (Number(optionValue(watchArgs, "--interval")) || DEFAULT_INTERVAL_SECONDS) * 1000;
  const only = optionValue(watchArgs, "--only");
  log(`watching origin every ${intervalMs / 1000} s`);
  for (;;) {
    try {
      poll(...(only ? ["--only", only] : []));
    } catch (error) {
      log(`poll failed: ${error.message.split("\n")[0]}`);
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

function install(flag) {
  const files = ["suites-runner.mjs", "suites-queue.mjs"];
  ssh(`mkdir -p ${REMOTE_ROOT}/bin ${REMOTE_ROOT}/inbox ${REMOTE_ROOT}/runs ${REMOTE_ROOT}/work .config/systemd/user && (test -d ${REMOTE_ROOT}/repo.git || git init -q --bare ${REMOTE_ROOT}/repo.git)`);
  for (const file of files) ssh(`cat > ${REMOTE_ROOT}/bin/${file}`, fs.readFileSync(path.join(import.meta.dirname, file)));
  ssh(`cat > .config/systemd/user/${UNIT_NAME}`, runnerUnit());
  ssh(`systemctl --user daemon-reload && systemctl --user enable ${UNIT_NAME} >/dev/null 2>&1; systemctl --user restart ${UNIT_NAME} && systemctl --user is-active ${UNIT_NAME}`);
  console.log(`${HOST_NAME}: ${UNIT_NAME} installed and running`);
  if (flag !== "--local") return;
  const unitDir = path.join(os.homedir(), ".config", "systemd", "user");
  fs.mkdirSync(unitDir, { recursive: true });
  fs.writeFileSync(path.join(unitDir, POLL_UNIT_NAME), pollUnit());
  execFileSync("systemctl", ["--user", "daemon-reload"]);
  execFileSync("systemctl", ["--user", "enable", "--now", POLL_UNIT_NAME]);
  console.log(`this server: ${POLL_UNIT_NAME} installed and running from ${REPO_ROOT}`);
}

// --- Queue and reports ----------------------------------------------------

// Pushes the commit into the bare repo on the CI machine (refs/heads/<branch>), then queues it.
// main goes along, since the runner tests each branch merged with it.
function sendToQueue(branch, sha) {
  ensureMirror();
  const mainSha = parseLsRemote(git(["ls-remote", "origin", `refs/heads/${MAIN_BRANCH}`]))[MAIN_BRANCH];
  const heads = [[branch, sha], ...(branch !== MAIN_BRANCH && mainSha ? [[MAIN_BRANCH, mainSha]] : [])];
  for (const [name, head] of heads) {
    if (spawnSync("git", ["-C", MIRROR, "cat-file", "-e", `${head}^{commit}`]).status === 0) continue;
    git(["-C", MIRROR, "fetch", "--quiet", "origin", `+refs/heads/${name}:refs/heads/${name}`]);
  }
  const remoteUrl = `ssh://${HOST}/~/${REMOTE_ROOT}/repo.git`;
  git(["-C", MIRROR, "push", "--quiet", "--force", remoteUrl, ...heads.map(([name, head]) => `${head}:refs/heads/${name}`)], { GIT_SSH_COMMAND: `ssh ${SSH_OPTIONS.join(" ")}` });
  return runner(["enqueue", branch, sha, new Date().toISOString()]).trim();
}

function reportResults(state) {
  const finished = JSON.parse(runner(["results", "30"])).reverse();
  if (!state.notified) {
    // First pass: the runs already on the CI machine are only marked as seen; the latest main run becomes the baseline.
    state.notified = finished.map((result) => result.id);
    const main = finished.findLast((result) => result.branch === MAIN_BRANCH && result.status !== "cancelled");
    if (main) Object.assign(state, { mainFailureKeys: failureKeys(main), mainSha: main.sha });
    return;
  }
  const notified = new Set(state.notified);
  const fresh = finished.filter((result) => !notified.has(result.id));
  if (!fresh.length) return;
  const agents = listAgents();
  const worktrees = parseWorktreeList(git(["worktree", "list", "--porcelain"]));
  for (const result of fresh) {
    state.notified.push(result.id);
    if (result.status === "cancelled") continue;
    if (result.branch === MAIN_BRANCH) Object.assign(state, { mainFailureKeys: failureKeys(result), mainSha: result.sha });
    const summary = formatSummary(result, { baselineKeys: state.mainFailureKeys, host: HOST_NAME });
    const owners = agentsForBranch(result.branch, { agents, worktrees }).filter((id) => id !== INTEGRATOR);
    for (const agent of owners) sendMessage(agent, summary);
    const ownerNote = owners.length ? `Sent to ${owners.join(", ")}.` : "No agent found for this branch.";
    sendMessage(INTEGRATOR, `${summary}\n${ownerNote}`);
    log(`reported ${result.id} (${result.status}) to ${[...owners, INTEGRATOR].join(", ")}`);
  }
  state.notified = state.notified.slice(-KEPT_NOTIFIED_IDS);
}

function listAgents() {
  const output = execFileSync(process.execPath, [path.join(REPO_ROOT, "scripts", "noyau-agent.mjs"), "list", "--json"], { cwd: REPO_ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  return JSON.parse(output);
}

function sendMessage(agent, message) {
  const result = spawnSync(process.execPath, [path.join(REPO_ROOT, "scripts", "noyau-agent.mjs"), "send", agent, message], { cwd: REPO_ROOT, encoding: "utf8" });
  if (result.status !== 0) log(`message to ${agent} failed: ${(result.stderr || result.stdout).trim().split("\n").pop()}`);
}

// --- State, git and ssh ---------------------------------------------------

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
  } catch {
    return {};
  }
}

function readState() {
  try {
    const state = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    return { refs: state.refs || null, notified: state.notified || [], mainFailureKeys: state.mainFailureKeys || null, mainSha: state.mainSha || null };
  } catch {
    return { refs: null, notified: null, mainFailureKeys: null, mainSha: null };
  }
}

function writeState(state) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  const tmpPath = `${STATE_FILE}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2));
  fs.renameSync(tmpPath, STATE_FILE);
}

function ensureMirror() {
  if (fs.existsSync(path.join(MIRROR, "HEAD"))) return;
  fs.mkdirSync(STATE_DIR, { recursive: true });
  git(["init", "--quiet", "--bare", MIRROR]);
  git(["-C", MIRROR, "remote", "add", "origin", git(["remote", "get-url", "origin"]).trim()]);
}

function git(gitArgs, env = {}) {
  return execFileSync("git", gitArgs, { cwd: REPO_ROOT, encoding: "utf8", env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
}

function runner(runnerArgs) {
  return ssh([REMOTE_NODE, `${REMOTE_ROOT}/bin/suites-runner.mjs`, ...runnerArgs].map(shellQuote).join(" "));
}

function ssh(remoteCommand, input) {
  return execFileSync("ssh", [...SSH_OPTIONS, HOST, remoteCommand], { encoding: "utf8", input, stdio: [input ? "pipe" : "ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
}

function optionValue(list, name) {
  const index = list.indexOf(name);
  return index >= 0 ? list[index + 1] : undefined;
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

function log(message) {
  console.log(`${new Date().toISOString()} ${message}`);
}

function runnerUnit() {
  return `[Unit]
Description=Noyau automatic suites, one job at a time (docs/auto-suites.md)

[Service]
ExecStart=%h/${REMOTE_NODE} %h/${REMOTE_ROOT}/bin/suites-runner.mjs serve
WorkingDirectory=%h/${REMOTE_ROOT}
Environment=PATH=%h/ci-node/bin:/usr/local/bin:/usr/bin:/bin
# Keep the machine usable: half the cores, a memory ceiling, lowest CPU and disk priority.
Nice=15
IOSchedulingClass=idle
CPUQuota=1600%
MemoryHigh=20G
MemoryMax=24G
KillMode=control-group
Restart=on-failure
RestartSec=30

[Install]
WantedBy=default.target
`;
}

function pollUnit() {
  return `[Unit]
Description=Noyau automatic suites: watch branches and report results (docs/auto-suites.md)
After=network-online.target

[Service]
ExecStart=${process.execPath} ${path.join(REPO_ROOT, "scripts", "suites.mjs")} watch
WorkingDirectory=${REPO_ROOT}
Restart=always
RestartSec=60

[Install]
WantedBy=default.target
`;
}
