#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Suites on the CI machine (docs/auto-suites.md): the nightly run of main and the runs queued by hand; finished runs are
// reported to the agent of the branch and to the integrator.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { asBatchRun, asLightRun, withMachineLock } from "./machine-lock.mjs";
import { isRunning } from "./suites-vm.mjs";
import { runTied } from "./tied-process.mjs";
import { watchIntegrator } from "./integrator-watch.mjs";
import { agentsForBranch, connectSeconds, failureKeys, formatStatusLine, formatSummary, INTEGRATE_PREFIX, MAIN_BRANCH, parseLsRemote, parseWorktreeList } from "./suites-queue.mjs";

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
const SSH_OPTIONS = ["-i", SSH_KEY, "-o", "BatchMode=yes", "-o", `ConnectTimeout=${connectSeconds(CONFIG)}`];
const UNIT_NAME = "noyau-suites.service";
const POLL_UNIT_NAME = "noyau-suites-poll.service";

const USAGE = `Usage: node scripts/suites.mjs <command>
  status [--json]        Queue and last result on ${HOST_NAME}, one line.
  poll                   One pass: send main's head for the nightly run, report finished runs.
  watch [--interval s]   Poll forever (the ${POLL_UNIT_NAME} user unit runs this).
  enqueue <branch> [sha] Queue a branch now (sha defaults to its head on origin), integrate/* included.
  shell [--light|--batch] '<command>'
                         Run a command on ${HOST_NAME}, whatever its address; stdin and stdout go through.
                         A heavy one (npm test, build, install, Playwright) waits for the machine's lock.
                         --light: one or two Playwright workers, smoke.mjs or unit test files named one by one, 10 minutes at most, beside a heavy run.
                         --batch: a heavy run that the batch being landed waits for. It goes before the other heavy ones.
  line                   What runs and what waits on ${HOST_NAME}, and since when. Answers at once.
  cancel <branch|all>    Drop a branch's queued job and stop it if it runs; all: every job.
  results [count]        Recent results as JSON.
  install [--local]      Install or update the runner on ${HOST_NAME}; --local also installs the poll unit here.`;

// A machine started for each run (docs/test-vm.md) has no service that waits for jobs, so nothing would ever run them.
const QUEUE_COMMANDS = ["status", "enqueue", "cancel", "results", "install"];
const NO_QUEUE = `${HOST_NAME} starts for each run and has no job queue. State: node scripts/suites-vm.mjs status. Run something: node scripts/suites.mjs shell '<command>'. Test branches: node scripts/merge-queue.mjs prove <branch>.`;

const commands = { status, shell, line, poll, watch, enqueue, cancel, results, install };
const [command, ...args] = process.argv.slice(2);
if (!commands[command]) {
  console.error(USAGE);
  process.exit(command ? 2 : 0);
}
if (!HOST || !INTEGRATOR) {
  console.error(`Configure the CI machine in ${CONFIG_FILE}: { "host": "user@address", "name": "...", "sshKey": "...", "integrator": "<agent id>" }`);
  process.exit(2);
}
if (CONFIG.onDemand && QUEUE_COMMANDS.includes(command)) {
  // Asking for the state is not an error; a request that cannot be carried out is.
  if (command === "status") console.log(args.includes("--json") ? JSON.stringify({ isOnDemand: true, message: NO_QUEUE }) : NO_QUEUE);
  else console.error(NO_QUEUE);
  process.exit(command === "status" ? 0 : 2);
}
await commands[command](...args);

// --- Commands -------------------------------------------------------------

function status(flag) {
  const remote = JSON.parse(runner(["status"]));
  console.log(flag === "--json" ? JSON.stringify(remote, null, 2) : formatStatusLine(remote, { host: HOST_NAME }));
}

async function shell(...words) {
  const wrap = { "--light": asLightRun, "--batch": asBatchRun }[words[0]];
  const script = (wrap ? words.slice(1) : words).join(" ");
  if (!script) throw new Error("shell needs a command");
  process.exitCode = await runTied("ssh", [...SSH_OPTIONS, HOST, (wrap || withMachineLock)(script)]);
}

// Never starts a machine that is stopped, never waits for the lock.
function line() {
  if (CONFIG.onDemand && !isRunning()) return console.log(`${HOST_NAME} is stopped: nothing runs, nothing waits.`);
  const source = fs.readFileSync(path.join(import.meta.dirname, "machine-line.mjs"), "utf8");
  process.exitCode = spawnSync("ssh", ["-o", "ConnectTimeout=5", ...SSH_OPTIONS, HOST, `${REMOTE_NODE} --input-type=module -`], { input: `${source}\nawait printLine();\n`, stdio: ["pipe", "inherit", "inherit"], timeout: 15_000 }).status ?? 1;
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

// Pushed branches are not queued: the merge gate tests them all in one run (docs/merge-queue.md).
function poll() {
  // A machine started for each run (docs/test-vm.md) must not be started every minute to be told that nothing changed.
  if (CONFIG.onDemand) return;
  const state = readState();
  syncLiveRefs(state, parseLsRemote(git(["ls-remote", "origin", "refs/heads/*"])));
  reportResults(state);
  writeState(state);
}

async function watch(...watchArgs) {
  const intervalMs = (Number(optionValue(watchArgs, "--interval")) || DEFAULT_INTERVAL_SECONDS) * 1000;
  log(`watching origin every ${intervalMs / 1000} s`);
  for (;;) {
    try {
      poll();
    } catch (error) {
      log(`poll failed: ${error.message.split("\n")[0]}`);
    }
    await watchIntegrator({ coordinator: CONFIG.coordinator, log }).catch((error) => log(`integrator watch failed: ${error.message.split("\n")[0]}`));
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

function install(flag) {
  const files = ["suites-runner.mjs", "suites-queue.mjs", "suites-tmp.mjs", "suites-reporter.mjs"];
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
    return { notified: state.notified || [], mainFailureKeys: state.mainFailureKeys || null, mainSha: state.mainSha || null, syncedMainSha: state.syncedMainSha || null };
  } catch {
    return { notified: null, mainFailureKeys: null, mainSha: null, syncedMainSha: null };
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
Description=Noyau automatic suites: send main's head and report results (docs/auto-suites.md)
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
