#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Work that is ready and that nobody takes: a branch handed over while the CI machine does nothing, or a version on main
// that is not in service. The coordinator hears it after 10 minutes, the founder after 20, each once.
// `suites.mjs watch` looks every minute. By hand: node scripts/integrator-watch.mjs ready <branch> | hold | status
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dependencyHash } from "./dependency-hash.mjs";
import { isMainScript } from "./main-script.mjs";

const MINUTE_MS = 60_000;
export const COORDINATOR_AFTER_MS = 10 * MINUTE_MS;
export const FOUNDER_AFTER_MS = 20 * MINUTE_MS;
// One restart an hour at most: an installation held back by that rule is not late.
const BETWEEN_RESTARTS_MS = 60 * MINUTE_MS;
// An announced vault session holds an installation this long; announced again, it starts over.
const HOLD_MS = 15 * MINUTE_MS;
const BOARD = "integration";
const CHOICES = "Do it now|Wait";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const QUEUE_STATE = process.env.NOYAU_MERGE_QUEUE_STATE || path.join(os.homedir(), ".local", "state", "noyau-merge-queue");
const READY_DIR = path.join(QUEUE_STATE, "ready");
const TOLD_FILE = path.join(QUEUE_STATE, "integrator-watch.json");
const HOLD_FILE = path.join(QUEUE_STATE, "hold.json");
const LIVE_URL = process.env.NOYAU_API_URL || "https://127.0.0.1:4242";

const time = (value) => Date.parse(value || "") || 0;

const TEST_FILE = /\.test\.m?js$|^apps\/server\/test-support\/|^(?:e2e|test|evals)\//;
// Read when a page or an agent asks for them, or never by Noyau: no reason to hurry an installation.
const TEXT_FILE = /\.md$|^(?:docs|changelog\.d|apps\/site|\.claude|\.github|\.githooks)\/|\/locales\//;
/** Loaded once, when the process starts. */
const SERVER_FILE = /^(?:apps\/server|packages|server|bin|release-keys)\/|^scripts\/main-script\.mjs$|^package(?:-lock)?\.json$/;

/**
 * What is not in service yet. changedSinceFolder: files between the live folder's commit and main. changedSinceStart:
 * between the commit the process started on and main. An interface is in service as soon as the folder has it.
 * @param {{ changedSinceFolder: string[] | null, changedSinceStart: string[] | null }} files null: the reading failed
 * @returns {"restart" | "folder" | "nothing" | null} null: unknown
 */
export function missingInstall({ changedSinceFolder, changedSinceStart }) {
  if (!changedSinceFolder || !changedSinceStart) return null;
  const counts = (file) => !TEST_FILE.test(file) && !TEXT_FILE.test(file);
  if (changedSinceStart.some((file) => counts(file) && SERVER_FILE.test(file))) return "restart";
  return changedSinceFolder.some(counts) ? "folder" : "nothing";
}

/** A branch handed over stays ready until it lands, is ejected, or gets a newer commit. */
export const stillReady = (entries, history, heads) => entries.filter(({ branch, sha, at }) => (heads ? heads[branch] === sha : true)
  && !history.some((item) => item.branch === branch && ["merged", "ejected"].includes(item.status) && time(item.at) >= time(at)));

/**
 * What waits for the integrator, and since when. unknown: starts of the keys a failed reading says nothing about.
 * @param {{ ready: { branch: string, at: string }[], isMachineIdle: boolean | null, idleSinceMs: number, missing: "restart" | "folder" | "nothing" | null, mainVersion: string | null, mainAtMs: number, liveStartedAtMs: number | null, heldAtMs?: number, now: number }} facts
 */
export function lateWork({ ready, isMachineIdle, idleSinceMs, missing, mainVersion, mainAtMs, liveStartedAtMs, heldAtMs = 0, now }) {
  const late = [];
  const unknown = [];
  if (ready.length && isMachineIdle === null) unknown.push("ready:");
  if (ready.length && isMachineIdle) {
    const [oldest] = ready.toSorted((a, b) => time(a.at) - time(b.at));
    late.push({ key: `ready:${oldest.branch}`, sinceMs: Math.max(idleSinceMs, time(oldest.at)), text: `${ready.map(({ branch }) => branch).join(", ")}: ready, and the CI machine runs no proof and no gate` });
  }
  if (!missing || !mainVersion || !mainAtMs || (missing === "restart" && !liveStartedAtMs)) unknown.push("install:");
  else if (missing !== "nothing") {
    const allowedAtMs = missing === "restart" ? liveStartedAtMs + BETWEEN_RESTARTS_MS : 0;
    late.push({ key: `install:${mainVersion}`, sinceMs: Math.max(mainAtMs, allowedAtMs, heldAtMs && heldAtMs + HOLD_MS), text: `version ${mainVersion} is green on main and not in service (${missing === "restart" ? "the server must restart" : "no restart needed"})` });
  }
  return { late: late.map((item) => ({ ...item, minutes: Math.floor((now - item.sinceMs) / MINUTE_MS) })), unknown };
}

/** Who is told now, each once per item. told: { [key]: { coordinator?, founder? } }, what is over leaves it. */
export function nextAlerts({ late, unknown }, told) {
  const alerts = [];
  const isUnknown = (key) => unknown.some((start) => key.startsWith(start));
  const next = Object.fromEntries(Object.entries(told).filter(([key]) => isUnknown(key)));
  for (const item of late) {
    const known = { ...told[item.key] };
    for (const [who, afterMs] of [["coordinator", COORDINATOR_AFTER_MS], ["founder", FOUNDER_AFTER_MS]]) {
      if (known[who] || item.minutes * MINUTE_MS < afterMs) continue;
      known[who] = true;
      alerts.push({ who, ...item });
    }
    if (Object.keys(known).length) next[item.key] = known;
  }
  const over = Object.keys(told).filter((key) => told[key].founder && !next[key]);
  return { alerts, told: next, over };
}

// --- Readings -------------------------------------------------------------

const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } };
const readFolder = (folder) => (fs.existsSync(folder) ? fs.readdirSync(folder).filter((name) => name.endsWith(".json")).map((name) => readJson(path.join(folder, name), null)).filter(Boolean) : []);
const readHistory = () => { try { return fs.readFileSync(path.join(QUEUE_STATE, "history.jsonl"), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)); } catch { return []; } };
const run = (file, args, env = {}) => execFileSync(file, args, { cwd: REPO_ROOT, encoding: "utf8", env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 });
const tryRun = (...args) => { try { return run(...args); } catch { return null; } };
const script = (name, args, env) => run(process.execPath, [path.join(REPO_ROOT, "scripts", name), ...args], env);

function originHeads() {
  const output = tryRun("git", ["ls-remote", "origin", "refs/heads/*"]);
  return output === null ? null : Object.fromEntries(output.trim().split("\n").map((line) => line.split("\t")).map(([sha, ref]) => [ref.replace("refs/heads/", ""), sha]));
}

// The folder in service: the main checkout, whatever worktree this file runs from.
const liveFolder = () => path.dirname(run("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"]).trim());

/** Files that differ between two commits. A package file whose version alone moved does not count. @returns {string[] | null} */
function changedFiles(from, to) {
  const names = from && to ? tryRun("git", ["-c", "core.quotepath=off", "diff", "--name-only", from, to]) : null;
  const isSamePackage = (file) => {
    const [before, after] = [from, to].map((commit) => tryRun("git", ["show", `${commit}:${file}`]));
    return Boolean(before && after) && dependencyHash(before) === dependencyHash(after);
  };
  return names === null ? null : names.split("\n").filter(Boolean).filter((file) => !/^package(?:-lock)?\.json$/.test(file) || !isSamePackage(file));
}

/** What the live folder and the running process lack of main. */
function readMissing(startedAtMs) {
  const commit = (...args) => tryRun("git", ["-C", liveFolder(), "rev-parse", "--verify", "--quiet", ...args])?.trim() || null;
  const main = commit("origin/main");
  // Git keeps when the folder moved: the commit it was on when the process started.
  const atStart = startedAtMs ? commit(`HEAD@{${new Date(startedAtMs).toISOString()}}`) : null;
  return missingInstall({ changedSinceFolder: changedFiles(commit("HEAD"), main), changedSinceStart: changedFiles(atStart, main) });
}

function liveStartedAt() {
  const pid = tryRun("lsof", ["-nP", "-t", `-iTCP:${new URL(LIVE_URL).port}`, "-sTCP:LISTEN"])?.trim().split("\n")[0];
  return (pid && time(tryRun("ps", ["-o", "lstart=", "-p", pid], { LC_ALL: "C" })?.trim())) || null;
}

/** No proof or gate runs or waits there. null: the machine did not say. */
function isMachineIdle() {
  const line = tryRun(process.execPath, [path.join(REPO_ROOT, "scripts", "suites.mjs"), "line"]);
  return line === null ? null : !/^(?:runs|waits)\s+proof\b/m.test(line);
}

function readFacts(saved, now) {
  const history = readHistory();
  const entries = [...readFolder(READY_DIR), ...readFolder(path.join(QUEUE_STATE, "queue")).map((entry) => ({ ...entry, at: entry.addedAt }))];
  const ready = entries.length ? stillReady(entries, history, originHeads()) : [];
  for (const entry of readFolder(READY_DIR)) if (!ready.some((other) => other.branch === entry.branch)) fs.rmSync(readyFile(entry.branch), { force: true });
  const isIdle = ready.length ? isMachineIdle() : null;
  const idleSinceMs = isIdle ? saved.idleSinceMs || now : 0;
  const isFetched = tryRun("git", ["fetch", "--quiet", "origin", "main"]) !== null;
  const manifest = tryRun("git", ["show", "origin/main:package.json"]);
  const mainVersion = manifest && JSON.parse(manifest).version;
  // The version commit is older than its gate: the queue's history knows when it turned green.
  const landedAt = history.findLast((item) => item.status === "merged" && item.version === mainVersion)?.at || tryRun("git", ["log", "-1", "--format=%cI", "origin/main"])?.trim();
  const liveStartedAtMs = liveStartedAt();
  return {
    ready, isMachineIdle: isIdle, idleSinceMs, now, mainVersion, mainAtMs: isFetched ? time(landedAt) : 0,
    missing: readMissing(liveStartedAtMs), liveStartedAtMs, heldAtMs: time(readJson(HOLD_FILE, {}).at),
  };
}

/**
 * One look. coordinator: the agent that is told first, and that receives the founder's answer.
 * @param {{ coordinator?: string, log: (text: string) => void, now?: number }} options
 */
export async function watchIntegrator({ coordinator, log, now = Date.now() }) {
  const saved = readJson(TOLD_FILE, {});
  const facts = readFacts(saved, now);
  const { alerts, told, over } = nextAlerts(lateWork(facts), saved.told || {});
  // Written first: an alert that fails is in the log, one that repeats every minute would be worse.
  fs.mkdirSync(QUEUE_STATE, { recursive: true });
  fs.writeFileSync(TOLD_FILE, JSON.stringify({ idleSinceMs: facts.idleSinceMs, told }));
  for (const alert of alerts) {
    log(`late, ${alert.who} told: ${alert.text} (${alert.minutes} min)`);
    if (!coordinator) log("no \"coordinator\" in suites.json: nobody hears it");
    else tell(alert, coordinator, log);
  }
  for (const key of over) if (coordinator) closeQuestion(key, coordinator, log);
}

function tell({ who, key, text, minutes }, coordinator, log) {
  try {
    if (who === "coordinator") script("noyau-agent.mjs", ["send", coordinator, `Waiting for the integrator for ${minutes} min: ${text}. If the integrator does not answer, do it yourself (docs/merge-queue.md). The founder is asked at 20 min.`]);
    // A question of the Missions view: it rings on the founder's devices without the agents' messages.
    else script("noyau-board.mjs", ["progress", BOARD, "set", key, "--status", "blocked", "--question", `Waiting for ${minutes} min: ${text}. The integrator and the coordinator did not act. Do it now?`, "--choices", CHOICES], { NOYAU_SESSION_ID: sessionOf(coordinator) });
  } catch (error) { log(`${who} not told: ${String(error.stderr || error.message).trim().split("\n").at(-1)}`); }
}

function closeQuestion(key, coordinator, log) {
  try { script("noyau-board.mjs", ["progress", BOARD, "rm", key], { NOYAU_SESSION_ID: sessionOf(coordinator) }); }
  catch (error) { log(`question not closed: ${error.message.split("\n")[0]}`); }
}

const sessionOf = (agent) => JSON.parse(script("noyau-agent.mjs", ["list", "--json"])).find((item) => item.id === agent || item.aliases?.includes(agent))?.sessionId || agent;
const readyFile = (branch) => path.join(READY_DIR, `${encodeURIComponent(branch)}.json`);

function markReady(branch) {
  const sha = branch && originHeads()?.[branch];
  if (!sha) { console.error(branch ? `${branch}: no such branch on origin` : "Usage: node scripts/integrator-watch.mjs ready <branch> | hold | status"); process.exit(2); }
  fs.mkdirSync(READY_DIR, { recursive: true });
  fs.writeFileSync(readyFile(branch), JSON.stringify({ branch, sha, at: new Date().toISOString() }));
  console.log(`${branch}@${sha.slice(0, 8)} is ready: if nobody takes it in 10 min while the CI machine is free, the coordinator is told.`);
}

function status() {
  const facts = readFacts(readJson(TOLD_FILE, {}), Date.now());
  const service = { restart: "not in service, the server must restart", folder: "not in service, no restart needed", nothing: "in service" };
  console.log(`main ${facts.mainVersion || "unknown"}: ${facts.missing ? service[facts.missing] : "unknown, a reading failed"}`);
  console.log(`ready: ${facts.ready.map(({ branch }) => branch).join(", ") || "none"}${facts.ready.length ? `, CI machine ${facts.isMachineIdle === null ? "unknown" : facts.isMachineIdle ? "free" : "busy with a proof or a gate"}` : ""}`);
}

function hold() {
  fs.mkdirSync(QUEUE_STATE, { recursive: true });
  fs.writeFileSync(HOLD_FILE, JSON.stringify({ at: new Date().toISOString() }));
  console.log("Vault session announced: an installation is not late for the next 15 minutes. Run it again to go on.");
}

if (isMainScript(import.meta.url)) {
  const [command, branch] = process.argv.slice(2);
  if (command === "hold") hold();
  else if (command === "status") status();
  else markReady(command === "ready" ? branch : undefined);
}
