#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Merge queue (docs/merge-queue.md): reviewed branches go to main without a manual rebase, bump or suite run.
// The integrator adds a branch once reviewed; run lands everything that waits in one gate run on the CI machine, then what
// came meanwhile, until nothing waits. A red branch leaves and the others go on.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { tryLock } from "../apps/server/check-lock.js";
import { branchProofFile, CHEAP_STEPS, GATE_SCRIPTS, pinReleases, PROOF_STEPS, proofProblem, PROOFS_FOLDER, RELEASES_FILE, UNIT_STEPS } from "./branch-proof.mjs";
import { GateSession } from "./gate-session.mjs";
import { asProofRun } from "./machine-lock.mjs";
import { RED_PREFIX, SITE_SPEC, VERDICT_PREFIX } from "./merge-gate.mjs";
import { describeRed, describeSteps, failureKeys, failureReason, isConfirmedFailure, landBatch, QueueStop } from "./merge-queue-batch.mjs";
import { BranchError, commitVersion, git, openClone, replayBranch, resetToMain } from "./merge-queue-git.mjs";
import { readyProblem } from "./ready.mjs";
import { agentsForBranch, connectSeconds, parseLsRemote, parseWorktreeList, shortSha } from "./suites-queue.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const MAIN_REPO = path.dirname(execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: REPO_ROOT, encoding: "utf8" }).trim());
// Same file as the automatic suites: host, name, sshKey, integrator. catalogKey (optional): the key that signs the
// skills catalogue after a replay; without it, a branch that touches the catalogue is left to the integrator.
const CONFIG_FILE = process.env.NOYAU_SUITES_CONFIG || path.join(os.homedir(), ".config", "noyau", "suites.json");
const CONFIG = fs.existsSync(CONFIG_FILE) ? JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8")) : {};
const STATE_DIR = process.env.NOYAU_MERGE_QUEUE_STATE || path.join(os.homedir(), ".local", "state", "noyau-merge-queue");
const QUEUE_DIR = path.join(STATE_DIR, "queue");
const CLONE = path.join(STATE_DIR, "repo");
const EXPORT_DIR = path.join(STATE_DIR, "export");
const HISTORY_FILE = path.join(STATE_DIR, "history.jsonl");
const DATA_DIR = process.env.NOYAU_DATA_DIR || path.join(MAIN_REPO, ".data");
const REMOTE_ROOT = "noyau-merge-queue"; // relative to the remote home
const REMOTE_PATH = "$HOME/ci-node/bin:$HOME/bin:$PATH";
const SSH_OPTIONS = ["-i", CONFIG.sshKey || path.join(os.homedir(), ".ssh", "id_ed25519"), "-o", "BatchMode=yes", "-o", `ConnectTimeout=${connectSeconds(CONFIG)}`, "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=8"];
const GATE_LINE = "gate-line.mjs";
// One place in the line for the whole command, the search for a red branch included.
const SESSION = new GateSession(connectToGates);
const LISTED_HISTORY = 5;
const MS_PER_MINUTE = 60_000;

const USAGE = `Usage: node scripts/merge-queue.mjs <command>
  add <branch> [--agent <author agent id>]   Queue a reviewed branch at its current head on origin. A run under way takes it next.
  prove <branch>...                          Optional: gate these branches together without landing them. The next run reuses it
                                             when it lands the same tree.
  remove <branch>                            Take a branch out of the queue.
  status                                     Waiting branches and the last results.
  preview <branch>                           Replay it locally: version, changelog entry, public export check. No push, no gate.
  run [--dry-run] [--full-e2e]
                                             Land every waiting branch in one gate run, then those added meanwhile, until none waits.
                                             --dry-run: gate the batch, push nothing. --full-e2e: run the e2e and the site even when a proof covers them.`;

const commands = { prove, add, remove, status, preview, run };
// Branches each command reads; prove alone takes a whole batch.
const MOST_ARGUMENTS = { prove: Infinity, add: 1, remove: 1, status: 0, preview: 1, run: 0 };
const { values: options, positionals } = parseArgs({ allowPositionals: true, options: { agent: { type: "string" }, "dry-run": { type: "boolean" }, "full-e2e": { type: "boolean" } } });
const [command, ...args] = positionals;
if (!commands[command]) {
  console.error(USAGE);
  process.exit(command ? 2 : 0);
}
// Refused rather than ignored: "preview a b" would otherwise report "public export: OK" without having looked at b.
const extra = args.slice(MOST_ARGUMENTS[command]);
if (extra.length) {
  console.error(`${command} takes ${MOST_ARGUMENTS[command] ? "one branch" : "no branch"}, not also: ${extra.join(" ")}\n\n${USAGE}`);
  process.exit(2);
}
try {
  await commands[command](...args);
} catch (error) {
  console.error(error instanceof BranchError || error instanceof QueueStop ? error.message : error.stack);
  process.exitCode = 1;
} finally {
  SESSION.end();
}

// --- Commands -------------------------------------------------------------

// The same replay as run, version commit included: the gate then finds the very tree that was tested.
async function prove(...branches) {
  if (!branches.length) throw new BranchError("prove needs at least one branch");
  const entries = [...new Set(branches)].map((branch) => ({ branch, sha: readyHeadOf(branch, "prove") }));
  const release = lockQueue();
  let verdict;
  try {
    const prepared = await prepare(entries);
    if (prepared.refused.length) throw new BranchError(prepared.refused.map(({ entry, reason }) => `${entry.branch}: ${reason}`).join("\n"));
    const exportProblem = exportTree();
    if (exportProblem) throw new BranchError(`not proven, no spec was run: ${exportProblem}`);
    // The clone and the export are free again once sent: the machine may be busy for long.
    verdict = await gateOn(prepared.tip, { base: prepared.main, only: [...CHEAP_STEPS, ...UNIT_STEPS, ...PROOF_STEPS], proofBranches: entries }, { onSent: release, onRed: (red) => tellRed(red, entries) });
  } finally {
    release();
  }
  const names = entries.map((entry) => `${entry.branch}@${shortSha(entry.sha)}`).join(", ");
  if (!verdict.ok) throw new BranchError(`not proven: ${names}\n${verdict.reason}`);
  for (const { branch, sha } of entries) {
    const problem = proofProblem(readProof(branch), { branch, sha });
    if (problem) throw new BranchError(problem);
  }
  console.log(`proven ${names}: ${describeSteps(verdict.steps)}${overTime(verdict)}`);
}

function add(branch) {
  // Only reads origin and writes the queue file: a run may be using the clone.
  const sha = readyHeadOf(branch, "add");
  const agent = options.agent || authorOf(branch);
  const entry = { branch, sha, agent, addedAt: readQueue().find((other) => other.branch === branch)?.addedAt || new Date().toISOString() };
  writeJson(queueFile(branch), entry);
  console.log(`queued ${branch}@${shortSha(sha)}${agent ? `, author ${agent}` : ", author unknown: messages go to the integrator (--agent <id>)"}`);
}

function headOf(branch, commandName) {
  if (!branch || branch === "main") throw new BranchError(`${commandName} needs a branch`);
  const sha = parseLsRemote(git(MAIN_REPO, ["ls-remote", "origin", `refs/heads/${branch}`]))[branch];
  if (!sha) throw new BranchError(`${branch}: no such branch on origin`);
  return sha;
}

// Checked before the test machine is asked for anything: a lint error found there costs every branch of the run.
function readyHeadOf(branch, commandName) {
  const sha = headOf(branch, commandName);
  const problem = readyProblem(branch, sha);
  if (problem) throw new BranchError(problem);
  return sha;
}

// The CI machine holds the proof, written by the run itself. Null when there is none.
function readProof(branch) {
  let text;
  try {
    const file = shellQuote(branchProofFile(branch));
    text = ssh(`cd ~/${REMOTE_ROOT}/${PROOFS_FOLDER} 2>/dev/null && test -f ${file} && cat ${file} || true`);
  } catch (error) {
    throw new QueueStop(`the proof of ${branch} cannot be read on ${CONFIG.name || "the CI machine"}: ${String(error.stderr || error.message).trim().split("\n").at(-1)}`);
  }
  try { return text.trim() ? JSON.parse(text) : null; } catch { return null; }
}

function remove(branch) {
  if (!readQueue().some((entry) => entry.branch === branch)) throw new BranchError(`${branch} is not queued`);
  fs.rmSync(queueFile(branch), { force: true });
  console.log(`removed ${branch}`);
}

function status() {
  const queue = readQueue();
  console.log(queue.length ? `waiting (${queue.length}):` : "queue empty");
  for (const entry of queue) console.log(`- ${entry.branch}@${shortSha(entry.sha)}, ${minutesSince(entry.addedAt)} min`);
  for (const item of readHistory().slice(-LISTED_HISTORY)) console.log(`${item.at.slice(0, 16)}Z ${item.status} ${item.branch}@${shortSha(item.sha)}${item.version ? ` in ${item.version} (${shortSha(item.mainSha)})` : ""}, ${item.status === "unproven" ? `queued without proof by ${item.by}: ${item.reason}` : `${item.minutes} min after it was queued`}`);
}

async function preview(branch) {
  const release = lockQueue();
  try {
    const entry = { branch, sha: parseLsRemote(git(MAIN_REPO, ["ls-remote", "origin", `refs/heads/${branch}`]))[branch] };
    if (!entry.sha) throw new BranchError(`${branch}: no such branch on origin`);
    const prepared = await prepare([entry]);
    if (prepared.refused.length) throw new BranchError(prepared.refused[0].reason);
    const { version, entry: changelog } = prepared.release;
    console.log(`${branch}@${shortSha(entry.sha)} on main@${shortSha(prepared.main)}: ${version}`);
    console.log(git(CLONE, ["log", "--oneline", "--stat", `${prepared.main}..${prepared.tip}`]));
    console.log(JSON.stringify(changelog, null, 2));
    const exportProblem = exportTree();
    console.log(exportProblem || "public export: OK");
  } finally {
    release();
  }
}

async function run() {
  await landWaiting();
  // Added between the last look at the queue and the end of the run: nobody else would take it.
  while (!options["dry-run"] && readQueue().length) await landWaiting();
}

async function landWaiting() {
  const release = lockQueue();
  try {
    const seen = new Set();
    for (;;) {
      const batch = readQueue();
      if (!batch.length) break;
      if (options["dry-run"]) return await dryRun(batch);
      log(`batch: ${batch.map((entry) => `${entry.branch}@${shortSha(entry.sha)}`).join(", ")}`);
      const outcome = await landBatch(batch, { prepare, gate, confirm, merge, failuresOf, eject });
      const key = batch.map((entry) => entry.sha).join();
      // Nothing left the queue twice in a row for the same batch: do not spin.
      if (!outcome.merged.length && !outcome.ejected.length && seen.has(key)) throw new QueueStop("no progress on this batch");
      seen.add(key);
    }
  } catch (error) {
    const text = error instanceof QueueStop || error instanceof BranchError ? error.message : `${error.message}`.split("\n").slice(0, 4).join("\n");
    notify(CONFIG.integrator, `Merge queue stopped: ${text}\nWaiting: ${readQueue().map((entry) => entry.branch).join(", ") || "none"}.`);
    throw error;
  } finally {
    release();
  }
}

async function dryRun(batch) {
  const prepared = await prepare(batch);
  for (const { entry, reason } of prepared.refused) console.log(`refused ${entry.branch}: ${reason}`);
  if (!prepared.kept.length) return;
  const verdict = await gate(prepared);
  console.log(`dry run ${prepared.release.version}: ${verdict.ok ? "would merge" : `red\n${verdict.reason}`}\n${describeSteps(verdict.steps)}`);
}

// --- Steps of a batch -----------------------------------------------------

async function prepare(entries) {
  openQueueClone();
  const main = resetToMain(CLONE);
  const merged = readHistory().filter((item) => item.status === "merged").map((item) => item.sha);
  const [kept, refused, legacyNotes] = [[], [], []];
  pruneQueueRefs();
  for (const entry of entries) {
    try {
      fetchReviewed(entry);
      const replayed = await replayBranch(CLONE, { sha: entry.sha, mergedShas: [...merged, ...kept.map((other) => other.sha)] });
      if (replayed.legacyNotes) legacyNotes.push(replayed.legacyNotes);
      kept.push(entry);
    } catch (error) {
      if (!(error instanceof BranchError)) throw error;
      refused.push({ entry, reason: error.message });
    }
  }
  if (!kept.length) return { main, kept, refused };
  const isCatalogTouched = git(CLONE, ["diff", "--name-only", main, "HEAD", "--", "catalog/skills"]) !== "";
  if (isCatalogTouched && !CONFIG.catalogKey) {
    const isMine = (entry) => git(CLONE, ["diff", "--name-only", `${git(CLONE, ["merge-base", main, entry.sha])}..${entry.sha}`, "--", "catalog/skills"]) !== "";
    const others = kept.filter((entry) => !isMine(entry));
    const reason = "changes the certified skills catalogue, which must be signed again after the replay: integrate it by hand, or set catalogKey in the queue's config";
    const catalogRefused = [...refused, ...kept.filter(isMine).map((entry) => ({ entry, reason }))];
    if (!others.length) return { main, kept: [], refused: catalogRefused };
    const rest = await prepare(others);
    return { ...rest, refused: [...catalogRefused, ...rest.refused] };
  }
  const release = await commitVersion(CLONE, legacyNotes, { date: new Date().toLocaleDateString("sv-SE"), extraFiles: async () => { if (isCatalogTouched) signCatalog(); } });
  return { main, kept, refused, tip: release.sha, release };
}

// Each local skill is pinned to the last commit touching it, which the replay just changed.
function signCatalog() {
  const token = execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
  const catalog = (...catalogArgs) => execFileSync(process.execPath, ["scripts/skills-catalog.mjs", ...catalogArgs], { cwd: CLONE, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GITHUB_TOKEN: token } });
  catalog("build");
  catalog("sign", "--key", CONFIG.catalogKey);
  catalog("check");
}

// The public export of the clone's HEAD, refused on private names, emails or secrets. Null when clean.
function exportTree() {
  fs.rmSync(EXPORT_DIR, { recursive: true, force: true });
  const result = spawnSync(process.execPath, ["scripts/publish-public.mjs", "--out", EXPORT_DIR, "--data-dir", DATA_DIR], { cwd: CLONE, encoding: "utf8", maxBuffer: 1 << 28 });
  if (result.status === 0) return null;
  return `public export refused:\n${result.stderr.trim().split("\n").slice(0, 12).join("\n")}`;
}

async function gate(prepared) {
  const exportProblem = exportTree();
  if (exportProblem) return { ok: false, reason: exportProblem, steps: [], isExportProblem: true };
  return gateOn(prepared.tip, { base: prepared.main, isFailFast: false, ...(options["full-e2e"] ? { fullReason: "asked by the integrator" } : { canReuse: true }) }, { onRed: (red) => tellRed(red, prepared.kept) });
}

// A failure is told when it is sure, not when the run ends: its author can fix it meanwhile. The integrator who runs this command reads it here.
function tellRed(red, entries) {
  const { text, agents } = describeRed(red, { entries: entries.map((entry) => ({ ...entry, agent: entry.agent || authorOf(entry.branch) })) });
  log(text);
  for (const agent of new Set([CONFIG.integrator, ...agents])) if (agent !== process.env.NOYAU_SESSION_ID) notify(agent, text);
}

// The time a version may take is a rule (branch-proof.mjs, BUDGET_S): a run past it says so everywhere its steps are shown.
function overTime({ durationMs, overBudget = [] }) {
  return ` · ${Math.round(durationMs / 1000)} s in all${overBudget.length ? ` · OVER THE TIME LIMIT: ${overBudget.join("; ")}` : ""}`;
}

async function gateOn(sha, request, { onSent = () => {}, onRed = () => {} } = {}) {
  const name = CONFIG.name || "the CI machine";
  log(`gate ${shortSha(sha)} on ${name}`);
  let verdict;
  try {
    const incoming = `incoming-${process.pid}-${Date.now()}`;
    // Directories of gates that died before the swap go after a day.
    ssh(`mkdir -p ${REMOTE_ROOT}/${incoming}/export ${REMOTE_ROOT}/${incoming}/bin && find ${REMOTE_ROOT} -maxdepth 1 -name 'incoming-*' -mtime +0 -exec rm -rf {} + && (test -d ${REMOTE_ROOT}/repo.git || git init -q --bare ${REMOTE_ROOT}/repo.git)`);
    git(CLONE, ["push", "--quiet", `ssh://${CONFIG.host}/~/${REMOTE_ROOT}/repo.git`, `${sha}:refs/heads/gate-${sha}`], { env: { GIT_SSH_COMMAND: ["ssh", ...SSH_OPTIONS].join(" ") } });
    verdict = await remoteGate(sha, request, incoming, { onSent, onRed });
  } catch (error) {
    throw new QueueStop(`the gate did not run on ${name}: ${String(error.stderr || error.message).trim().split("\n").slice(-3).join(" ")}`);
  }
  log(`gate ${shortSha(sha)}: ${verdict.status}, ${describeSteps(verdict.steps)}${overTime(verdict)}${verdict.notReused ? ` · e2e not reused: ${verdict.notReused}` : ""}${verdict.siteNotReused ? ` · site not reused: ${verdict.siteNotReused}` : ""}${verdict.memory ? ` · lowest available memory ${verdict.memory.lowestAvailableMb} MB, swap ${verdict.memory.highestSwapMb} MB` : ""}${verdict.otherRuns?.length ? ` · other runs on the machine: ${verdict.otherRuns.map(({ folder, peakMb }) => `${folder} (${peakMb} MB)`).join(", ")}` : ""}`);
  return { ...verdict, ok: verdict.status === "pass", reason: failureReason(verdict) };
}

// Without the list the gate still runs, and builds and tests the site itself.
function sendReleases(target, rsyncSsh) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "noyau-gate-releases-"));
  try {
    const answer = execFileSync("gh", ["api", "repos/getnoyau/noyau/releases?per_page=30"], { encoding: "utf8", maxBuffer: 1 << 26, timeout: 30_000, stdio: ["ignore", "pipe", "pipe"] });
    const file = path.join(dir, RELEASES_FILE);
    fs.writeFileSync(file, pinReleases(JSON.parse(answer)));
    execFileSync("rsync", ["-a", "-e", rsyncSsh, file, target], { stdio: ["ignore", "ignore", "pipe"] });
  } catch (error) {
    log(`release list not sent, the site will be built and tested again: ${String(error.stderr || error.message).trim().split("\n")[0]}`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// The export and the scripts are copied aside, then swapped in under the lock (gate-line.mjs): another gate may still use the previous ones.
async function remoteGate(sha, request, incoming, { onSent, onRed }) {
  const rsyncSsh = ["ssh", ...SSH_OPTIONS].join(" ");
  execFileSync("rsync", ["-a", "--delete", "-e", rsyncSsh, `${EXPORT_DIR}/`, `${CONFIG.host}:${REMOTE_ROOT}/${incoming}/export/`], { stdio: ["ignore", "ignore", "pipe"] });
  onSent();
  execFileSync("rsync", ["-a", "-e", rsyncSsh, ...GATE_SCRIPTS.map((file) => path.join(import.meta.dirname, file)), `${CONFIG.host}:${REMOTE_ROOT}/${incoming}/bin/`], { stdio: ["ignore", "ignore", "pipe"] });
  execFileSync("rsync", ["-a", "-e", rsyncSsh, path.join(import.meta.dirname, GATE_LINE), `${CONFIG.host}:${REMOTE_ROOT}/`], { stdio: ["ignore", "ignore", "pipe"] });
  sendReleases(`${CONFIG.host}:${REMOTE_ROOT}/${incoming}/bin/${RELEASES_FILE}`, rsyncSsh);
  let verdict = null;
  const ended = await SESSION.run({ incoming, request: { sha, ...request } }, {
    onLine: (line) => {
      if (line.startsWith(VERDICT_PREFIX)) verdict = JSON.parse(line.slice(VERDICT_PREFIX.length));
      if (!line.startsWith(RED_PREFIX)) return;
      // Telling is a service: it never changes the run.
      try { onRed(JSON.parse(line.slice(RED_PREFIX.length))); } catch (error) { log(`a confirmed failure could not be told: ${error.message}`); }
    },
    onError: (chunk) => process.stderr.write(chunk),
  });
  if (!verdict) throw new Error(`exit ${ended.code}: ${ended.errors || "no verdict"}`);
  return verdict;
}

// stdin stays open for the whole run: the remote side ends, and gives its place back, when it closes.
function connectToGates({ sha }) {
  const script = `cd ~/${REMOTE_ROOT} && PATH="${REMOTE_PATH}" exec node ${GATE_LINE} serve`;
  return spawn("ssh", [...SSH_OPTIONS, CONFIG.host, asProofRun(script, JSON.stringify({ sha }))], { stdio: ["pipe", "pipe", "pipe"] });
}

// A build, a crash or a timeout may come from the machine: the whole gate runs once more before anything is blamed.
// Named tests were already run twice inside the gate.
async function confirm(prepared, verdict) {
  if (isConfirmedFailure(verdict)) return verdict;
  log("red without a test failing twice: gating once more");
  return gateOn(prepared.tip, { base: prepared.main, isFailFast: true });
}

// Repeats only what failed, on main alone ([]) or with some of the branches, so that the branch that broke it can leave.
async function failuresOf(entries, verdict) {
  const wanted = failureKeys(verdict);
  const { tip, main } = entries.length ? await prepare(entries) : { tip: resetToMain(CLONE) };
  // None of them applies without the branches that left: the next round refuses them with the reason.
  if (!tip) return new Set();
  if (verdict.isExportProblem) return new Set(exportTree() ? wanted : []);
  const failed = verdict.steps.filter((step) => !step.ok);
  // A tree that the export refuses is not the failure looked for here.
  if (failed.some((step) => step.name.startsWith("export")) && exportTree()) return new Set();
  const named = failed.flatMap((step) => step.failures).map((failure) => failure.id.replace(/:\d+$/, "")).filter((id) => id.startsWith("e2e/"));
  const isSiteRed = failed.some((step) => step.name.startsWith("site"));
  log(`looking for the cause on ${entries.map((entry) => entry.branch).join(", ") || "main alone"}`);
  const found = failureKeys(await gateOn(tip, {
    base: main || tip,
    only: failed.flatMap((step) => (step.name === "site" ? ["site-build", "site"] : [step.name])),
    onlySpecs: [...new Set([...named, ...(isSiteRed ? [SITE_SPEC] : [])])],
    onlyUnits: Object.fromEntries(failed.filter((step) => step.files?.length).map((step) => [step.name, step.files])),
  }));
  return new Set([...wanted].filter((key) => found.has(key)));
}

async function merge(prepared, verdict) {
  const { tip, main, kept, release } = prepared;
  const push = spawnSync("git", ["push", "--quiet", "origin", `${tip}:refs/heads/main`], { cwd: CLONE, encoding: "utf8" });
  if (push.status !== 0) {
    if (parseLsRemote(git(CLONE, ["ls-remote", "origin", "refs/heads/main"])).main !== main) { log("main moved during the gate: replaying"); return false; }
    throw new QueueStop(`push to main refused: ${push.stderr.trim()}`);
  }
  for (const entry of kept) {
    record(entry, "merged", { version: release.version, mainSha: tip });
    dequeue(entry);
    deleteMergedBranch(entry);
  }
  log(`main is ${shortSha(tip)}, ${release.version}`);
  const list = kept.map((entry) => `${entry.branch}@${shortSha(entry.sha)} (${minutesSince(entry.addedAt)} min after it was queued)`).join(", ");
  for (const agent of new Set(kept.map((entry) => entry.agent).filter((id) => id && id !== CONFIG.integrator))) {
    notify(agent, `Merged into main as ${release.version} (${shortSha(tip)}): ${kept.filter((entry) => entry.agent === agent).map((entry) => entry.branch).join(", ")}. Commits were replayed, so start new work from origin/main; the remote branch is deleted.`);
  }
  notify(CONFIG.integrator, `Merge queue: main is ${tip}, version ${release.version}. Merged: ${list}.\nGate: ${describeSteps(verdict.steps)}${overTime(verdict)}; ${verdict.specs} spec file(s). Public export check: clean. Public push is yours.`);
  return true;
}

async function eject(entry, reason) {
  record(entry, "ejected", { reason });
  dequeue(entry);
  log(`ejected ${entry.branch}: ${reason}`);
  const text = `Merge queue: ${entry.branch}@${shortSha(entry.sha)} was not merged.\n${reason}`;
  if (entry.agent && entry.agent !== CONFIG.integrator) notify(entry.agent, `${text}\nFix it on the branch, push, and tell the integrator (${CONFIG.integrator}) to queue it again. Do not bump the version.`);
  notify(CONFIG.integrator, `${text}\n${entry.agent ? `Sent to ${entry.agent}.` : "Author unknown: forward it."}`);
}

// The branch goes only if nobody pushed to it since it was queued.
function deleteMergedBranch({ branch, sha }) {
  const result = spawnSync("git", ["push", "--quiet", `--force-with-lease=refs/heads/${branch}:${sha}`, "origin", `:refs/heads/${branch}`], { cwd: CLONE, encoding: "utf8" });
  if (result.status !== 0) log(`kept origin/${branch}: it moved since it was queued, or is already gone`);
}

// --- State, agents, ssh ---------------------------------------------------

function openQueueClone() {
  const config = (key) => execFileSync("git", ["config", key], { cwd: MAIN_REPO, encoding: "utf8" }).trim();
  openClone(CLONE, { origin: git(MAIN_REPO, ["remote", "get-url", "origin"]), reference: MAIN_REPO, user: { name: config("user.name"), email: config("user.email") } });
  return CLONE;
}

// The reviewed commit, not the branch's head: it may have moved since.
function fetchReviewed({ branch, sha }) {
  if (spawnSync("git", ["cat-file", "-e", `${sha}^{commit}`], { cwd: CLONE }).status === 0) return;
  const result = spawnSync("git", ["fetch", "--quiet", "origin", `+${sha}:refs/queue/${branch}`], { cwd: CLONE, encoding: "utf8" });
  if (result.status === 0) return;
  if (parseLsRemote(git(CLONE, ["ls-remote", "origin", `refs/heads/${branch}`]))[branch] === sha) throw new QueueStop(`origin did not send ${branch}: ${result.stderr.trim()}`);
  throw new BranchError(`the reviewed commit ${shortSha(sha)} is no longer on origin: review and add the branch again`);
}

function pruneQueueRefs() {
  const waiting = new Set(readQueue().map((entry) => `refs/queue/${entry.branch}`));
  for (const ref of git(CLONE, ["for-each-ref", "--format=%(refname)", "refs/queue/"]).split("\n")) if (ref && !waiting.has(ref)) git(CLONE, ["update-ref", "-d", ref]);
}

function authorOf(branch) {
  try {
    const agents = JSON.parse(agentTool(["list", "--json"]));
    const worktrees = parseWorktreeList(git(MAIN_REPO, ["worktree", "list", "--porcelain"]));
    return agentsForBranch(branch, { agents, worktrees }).find((id) => id !== CONFIG.integrator) || null;
  } catch {
    return null;
  }
}

function agentTool(toolArgs) {
  return execFileSync(process.execPath, [path.join(REPO_ROOT, "scripts", "noyau-agent.mjs"), ...toolArgs], { cwd: MAIN_REPO, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function notify(agent, message) {
  if (!agent || options["dry-run"]) return;
  // Noyau refuses a message to the agent that runs the queue: it reads this output instead.
  if (agent === process.env.NOYAU_SESSION_ID) return log(message);
  try { agentTool(["send", agent, message]); } catch (error) { log(`message to ${agent} failed: ${error.message.split("\n")[0]}`); }
}

function queueFile(branch) {
  return path.join(QUEUE_DIR, `${encodeURIComponent(branch)}.json`);
}

function readQueue() {
  if (!fs.existsSync(QUEUE_DIR)) return [];
  return fs.readdirSync(QUEUE_DIR).filter((name) => name.endsWith(".json")).map((name) => JSON.parse(fs.readFileSync(path.join(QUEUE_DIR, name), "utf8"))).sort((a, b) => a.addedAt.localeCompare(b.addedAt));
}

// A branch queued again at a newer head while its old one was gated stays in the queue.
function dequeue({ branch, sha }) {
  if (readQueue().find((entry) => entry.branch === branch)?.sha === sha) fs.rmSync(queueFile(branch), { force: true });
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2));
  fs.renameSync(`${file}.tmp`, file);
}

function readHistory() {
  if (!fs.existsSync(HISTORY_FILE)) return [];
  return fs.readFileSync(HISTORY_FILE, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

function record(entry, outcome, details) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.appendFileSync(HISTORY_FILE, `${JSON.stringify({ at: new Date().toISOString(), status: outcome, branch: entry.branch, sha: entry.sha, minutes: minutesSince(entry.addedAt), ...details })}\n`);
}

function lockQueue() {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  const release = tryLock(path.join(STATE_DIR, "run.lock"));
  if (!release) throw new QueueStop("the queue is busy. A run under way takes every branch added meanwhile; a proof or a preview does not: run again once it ends");
  return release;
}

function ssh(remoteCommand) {
  return execFileSync("ssh", [...SSH_OPTIONS, CONFIG.host, remoteCommand], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

function minutesSince(date) {
  return Math.round((Date.now() - Date.parse(date)) / MS_PER_MINUTE);
}

function log(message) {
  console.log(`${new Date().toISOString()} ${message}`);
}
