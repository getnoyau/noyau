#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Automatic full suites on the CI machine (docs/auto-suites.md): watch the private repo's branches, send each new head
// to the queue there, and report finished runs to the agent of the branch and to the integrator.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { agentsForBranch, changedRefs, failureKeys, formatStatusLine, formatSummary, findStackingBranch, INTEGRATE_PREFIX, isStackedBySubjects, MAIN_BRANCH, parseLsRemote, parseWorktreeList, skipReason } from "./suites-queue.mjs";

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
  enqueue <branch> [sha] Queue a branch now (sha defaults to its head on origin), integrate/* included.
  cancel <branch|all>    Drop a branch's queued job and stop it if it runs; all: every job.
  results [count]        Recent results as JSON.
  install [--local]      Install or update the runner on ${HOST_NAME}; --local also installs the poll unit here.`;

const commands = { status, poll, watch, enqueue, cancel, results, install };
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
  const state = readState();
  syncLiveRefs(state, parseLsRemote(git(["ls-remote", "origin", "refs/heads/*"])));
  console.log(`queued ${sendToQueue(branch, head, { isManual: true })}`);
}

function cancel(target) {
  if (!target) throw new Error("cancel needs a branch or all");
  console.log(runner(["cancel", target]).trim());
}

function poll(...pollArgs) {
  const only = optionValue(pollArgs, "--only");
  const state = readState();
  const allRefs = parseLsRemote(git(["ls-remote", "origin", "refs/heads/*"]));
  const refs = Object.fromEntries(Object.entries(allRefs).filter(([branch]) => !only || new RegExp(only).test(branch)));
  const isFirstPoll = !state.refs;
  if (isFirstPoll) reportResults(state);
  // The first poll only records the heads; main is not queued on push (it runs in full each night on the CI machine).
  const changes = isFirstPoll ? [] : changedRefs(state.refs, refs);
  // Before queuing: the runner must know a new branch exists, or it would drop its job as deleted.
  syncLiveRefs(state, allRefs);
  for (const { branch, sha } of changes) {
    try {
      const reason = skipReason(branch, { isMergedIntoMain: isMergedIntoMain(branch, sha, allRefs[MAIN_BRANCH]), stackedIn: stackingBranch(branch, sha, allRefs) });
      if (reason) log(`skipped ${branch}@${sha.slice(0, 8)}: ${reason}`);
      else log(`queued ${sendToQueue(branch, sha)}`);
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
function sendToQueue(branch, sha, { isManual = false } = {}) {
  const mainSha = parseLsRemote(git(["ls-remote", "origin", `refs/heads/${MAIN_BRANCH}`]))[MAIN_BRANCH];
  const heads = [[branch, sha], ...(branch !== MAIN_BRANCH && mainSha ? [[MAIN_BRANCH, mainSha]] : [])];
  pushToRunner(heads);
  return runner(["enqueue", branch, sha, new Date().toISOString(), ...(isManual ? ["manual"] : [])]).trim();
}

function pushToRunner(heads) {
  for (const [name, head] of heads) fetchIntoMirror(name, head);
  const remoteUrl = `ssh://${HOST}/~/${REMOTE_ROOT}/repo.git`;
  git(["-C", MIRROR, "push", "--quiet", "--force", remoteUrl, ...heads.map(([name, head]) => `${head}:refs/heads/${name}`)], { GIT_SSH_COMMAND: `ssh ${SSH_OPTIONS.join(" ")}` });
}

function fetchIntoMirror(branch, sha) {
  ensureMirror();
  if (spawnSync("git", ["-C", MIRROR, "cat-file", "-e", `${sha}^{commit}`]).status === 0) return;
  git(["-C", MIRROR, "fetch", "--quiet", "origin", `+refs/heads/${branch}:refs/heads/${branch}`]);
}

function isMergedIntoMain(branch, sha, mainSha) {
  if (branch === MAIN_BRANCH || !mainSha) return false;
  fetchIntoMirror(MAIN_BRANCH, mainSha);
  fetchIntoMirror(branch, sha);
  return spawnSync("git", ["-C", MIRROR, "merge-base", "--is-ancestor", sha, mainSha]).status === 0;
}

// The integrate/* branch that already holds this head: the integrator tests that stack together.
function stackingBranch(branch, sha, allRefs) {
  return findStackingBranch(branch, sha, allRefs, (head, commit) => {
    const name = Object.keys(allRefs).find((other) => allRefs[other] === head);
    fetchIntoMirror(name, head);
    fetchIntoMirror(branch, commit);
    if (spawnSync("git", ["-C", MIRROR, "merge-base", "--is-ancestor", commit, head]).status === 0) return true;
    const mainSha = allRefs[MAIN_BRANCH];
    if (!mainSha) return false;
    fetchIntoMirror(MAIN_BRANCH, mainSha);
    const subjects = (tip) => spawnSync("git", ["-C", MIRROR, "log", "--no-merges", "--format=%s", `${mainSha}..${tip}`], { encoding: "utf8" }).stdout?.split("\n").filter(Boolean) || [];
    return isStackedBySubjects(subjects(commit), subjects(head));
  });
}

// Tells the runner which branches still exist and where main is, so it drops deleted, merged or stacked jobs.
// integrate/* heads go along, so the runner can tell which queued commits they already contain.
function syncLiveRefs(state, allRefs) {
  const mainSha = allRefs[MAIN_BRANCH];
  if (!mainSha) return;
  const integrateHeads = Object.entries(allRefs).filter(([branch]) => branch.startsWith(INTEGRATE_PREFIX));
  const pushedIntegrate = JSON.stringify(integrateHeads);
  if (integrateHeads.length && state.syncedIntegrate !== pushedIntegrate) pushToRunner(integrateHeads);
  state.syncedIntegrate = pushedIntegrate;
  if (state.syncedMainSha !== mainSha) pushToRunner([[MAIN_BRANCH, mainSha]]);
  runner(["sync-refs"], JSON.stringify({ main: mainSha, heads: allRefs, syncedAt: new Date().toISOString() }));
  state.syncedMainSha = mainSha;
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
    return { refs: state.refs || null, notified: state.notified || [], mainFailureKeys: state.mainFailureKeys || null, mainSha: state.mainSha || null, syncedMainSha: state.syncedMainSha || null };
  } catch {
    return { refs: null, notified: null, mainFailureKeys: null, mainSha: null, syncedMainSha: null };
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

function runner(runnerArgs, input) {
  return ssh([REMOTE_NODE, `${REMOTE_ROOT}/bin/suites-runner.mjs`, ...runnerArgs].map(shellQuote).join(" "), input);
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
