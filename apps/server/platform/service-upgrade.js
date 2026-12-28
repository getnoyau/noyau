// SPDX-License-Identifier: AGPL-3.0-only
// macOS services created before --disable-sigusr1 do not have it, and nothing rewrites a LaunchAgent on update. The screen
// helper only serves a server started with it (helper.swift, startedWithoutDebugSignal): say which of its conditions this
// server misses, and add the option to the person's own file, leaving every other byte as it is.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { LABEL, MARKER, unitPath } from "./service-launchd.js";

const execFileAsync = promisify(execFile);
export const FLAG = "--disable-sigusr1";
export const STATUS_FILE = "update/service-upgrade.json";
const LEGACY_MARKER = "<!-- Généré par « noyau service install » -->";
const BACKUPS_KEPT = 5;
// Longer than this without a result, the runner is gone.
const RUNNING_FOR_MS = 5 * 60_000;

const unxml = (value) => value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const domain = () => `gui/${os.userInfo().uid}`;
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// -> { node, hasFlag, next } of a LaunchAgent that starts Node directly, or null for anything else.
export function readProgram(plist) {
  const array = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(plist);
  if (!array) return null;
  const items = [...array[1].matchAll(/(\s*)<string>([^<]*)<\/string>/g)];
  if (!items.length) return null;
  const node = unxml(items[0][2]);
  if (!/^node[\d.]*$/.test(path.basename(node))) return null;
  // Node's own options come before the script.
  const options = [];
  for (const item of items.slice(1)) {
    const value = unxml(item[2]);
    if (!value.startsWith("-")) break;
    options.push(value);
  }
  if (options.includes(FLAG)) return { node, hasFlag: true, next: plist };
  const at = array.index + array[0].indexOf(array[1]) + items[0].index + items[0][0].length;
  // Laid out like the line before it.
  const space = items[0][1];
  return { node, hasFlag: false, next: `${plist.slice(0, at)}${space}<string>${FLAG}</string>${plist.slice(at)}` };
}

export async function jobPid({ label = LABEL, run = execFileAsync } = {}) {
  const output = await run("/bin/launchctl", ["print", `${domain()}/${label}`], { timeout: 5000 }).then(({ stdout }) => String(stdout), () => "");
  return Number(/^\tpid = (\d+)/m.exec(output)?.[1]) || null;
}

/**
 * Why the screen helper would refuse this server, and whether Noyau can put it right.
 * reason: "" | "not-service" | "node-old" | "option-missing". why (cannot repair): "" | "no-file" | "unreadable".
 * isOwn: the file was written by Noyau, so it may be repaired without asking.
 */
export async function serviceState({ run = execFileAsync, pid = process.pid, execArgv = process.execArgv, flags = process.allowedNodeEnvironmentFlags, home = os.homedir(), label = LABEL, file = unitPath({ home }) } = {}) {
  const state = (reason, more = {}) => ({ reason, why: "", canRepair: false, isOwn: false, ...more });
  if (await jobPid({ label, run }) !== pid) return state("not-service");
  if (execArgv.includes(FLAG)) return state("");
  if (!flags.has(FLAG)) return state("node-old");
  const plist = await fs.readFile(file, "utf8").catch(() => null);
  if (plist === null) return state("option-missing", { why: "no-file" });
  if (!readProgram(plist)) return state("option-missing", { why: "unreadable" });
  return state("option-missing", { canRepair: true, isOwn: plist.includes(MARKER) || plist.includes(LEGACY_MARKER) });
}

const statusPath = (dataDir) => path.join(dataDir, STATUS_FILE);

export async function writeStatus(dataDir, status) {
  const file = statusPath(dataDir);
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await fs.writeFile(`${file}.tmp`, JSON.stringify(status), { mode: 0o600 });
  await fs.rename(`${file}.tmp`, file);
}

// -> null | { state: "running"|"done"|"restored"|"failed", error, version, at }
export async function upgradeStatus(dataDir, { now = Date.now() } = {}) {
  try {
    const status = JSON.parse(await fs.readFile(statusPath(dataDir), "utf8"));
    return status.state === "running" && now - status.at > RUNNING_FOR_MS ? { ...status, state: "failed", error: "interrupted" } : status;
  } catch { return null; }
}

/** Hands the change to a process of its own, which survives the restart of the server. */
export async function startUpgrade({ dataDir, port, host, version, home = os.homedir(), label = LABEL, file = unitPath({ home }), run = execFileAsync, launch = launchRunner, now = Date.now() }) {
  if ((await upgradeStatus(dataDir, { now }))?.state === "running") return false;
  const program = readProgram(await fs.readFile(file, "utf8"));
  if (!program) throw new Error("This service file does not start Node directly.");
  // The Node of the file may not be the one running now: one that does not know the option would not start at all.
  await run(program.node, [FLAG, "-e", "0"], { timeout: 20_000 });
  await writeStatus(dataDir, { state: "running", error: "", version, at: now });
  await launch({ dataDir, port, host, version, label, file });
  return true;
}

async function launchRunner(job) {
  const runner = fileURLToPath(new URL("../service-upgrade-runner.mjs", import.meta.url));
  const child = spawn(process.execPath, [runner, JSON.stringify(job)], { detached: true, stdio: "ignore" });
  await new Promise((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
  child.unref();
}

async function reload({ label, file, run, wait }) {
  await run("/bin/launchctl", ["bootout", `${domain()}/${label}`]).catch(() => {});
  // bootout returns before the old job is gone: bootstrap then fails for a moment.
  for (let attempt = 1; ; attempt += 1) {
    try { await run("/bin/launchctl", ["bootstrap", domain(), file]); return; } catch (error) {
      if (attempt >= 30) throw error;
      await wait(500);
    }
  }
}

// A new process of the job that answers, and is still the same one a moment later.
async function answers({ label, oldPid, probe, run, wait, tries }) {
  let seen = null;
  for (let attempt = 0; attempt < tries; attempt += 1) {
    await wait(1500);
    const pid = await jobPid({ label, run });
    const isUp = Boolean(pid) && pid !== oldPid && await probe().then(() => true, () => false);
    if (isUp && seen === pid) return true;
    seen = isUp ? pid : null;
  }
  return false;
}

// The copy stays out of ~/Library/LaunchAgents: launchd loads every file it finds there.
async function keepCopy(dataDir, file, stamp) {
  const folder = path.join(dataDir, "backups", "service");
  await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  const copy = path.join(folder, `${path.basename(file, ".plist")}-${new Date(stamp).toISOString().replace(/[:.]/g, "-")}.plist`);
  await fs.copyFile(file, copy);
  for (const old of (await fs.readdir(folder)).sort().slice(0, -BACKUPS_KEPT)) await fs.rm(path.join(folder, old), { force: true });
  return copy;
}

// Replaced in one step, with the rights it had. The temporary name is not one launchd loads.
async function replace(file, content) {
  const { mode } = await fs.stat(file);
  await fs.writeFile(`${file}.noyau-new`, content, { mode });
  await fs.rename(`${file}.noyau-new`, file);
}

/** Adds the option, restarts the service, and puts the old file back when the server does not answer. */
export async function upgradeService({ dataDir, label = LABEL, file, version, probe, run = execFileAsync, wait = sleep, tries = 60, now = Date.now }) {
  const finish = async (state, error = "") => { await writeStatus(dataDir, { state, error: String(error).slice(0, 300), version, at: now() }); return state; };
  let original = null;
  try {
    original = await fs.readFile(file, "utf8");
    const program = readProgram(original);
    if (!program) return await finish("failed", "This service file does not start Node directly.");
    // Nothing is touched when health cannot be told: it would read as a failure afterwards.
    if (!await probe().then(() => true, () => false)) return await finish("failed", "The server did not answer before the change.");
    const oldPid = await jobPid({ label, run });
    await keepCopy(dataDir, file, now());
    await replace(file, program.next);
    let failure = "The server did not answer after the change.";
    try {
      await reload({ label, file, run, wait });
      if (await answers({ label, oldPid, probe, run, wait, tries })) return await finish("done");
    } catch (error) { failure = error.message; }
    const failedPid = await jobPid({ label, run });
    await replace(file, original);
    await reload({ label, file, run, wait });
    return await finish(await answers({ label, oldPid: failedPid, probe, run, wait, tries }) ? "restored" : "failed", failure);
  } catch (error) {
    return finish("failed", error.message);
  }
}

/** After an update: a file Noyau wrote gets the option by itself, once per version. */
export async function upgradeOwnService({ dataDir, port, host, version, isBusy = async () => false, state = serviceState, start = startUpgrade }) {
  const current = await state();
  if (current.reason !== "option-missing" || !current.canRepair || !current.isOwn) return false;
  const last = await upgradeStatus(dataDir);
  if ((last && last.version === version) || await isBusy()) return false;
  return start({ dataDir, port, host, version });
}
