// SPDX-License-Identifier: AGPL-3.0-only
// `noyau update` and `noyau uninstall`. Commands go through `run` (injectable): nothing runs in tests.
import { remove as removeScreenHelper } from "./screen-control/drivers/macos/app.js";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { applyRelease, capture, installKind, spawnRun } from "./release-update.js";
import { disable, systemFor } from "./easy-address/index.js";
import { compareSemver, fetchLatestRelease, updateRepo } from "./update-check.js";

export const defaultPrefix = (home = os.homedir(), env = process.env) => env.NOYAU_HOME || path.join(home, ".noyau");

export { spawnRun };

const disableEasyAddress = (dataDir) => disable({ dataDir, system: systemFor() });

const isInside = (child, parent) => { const relative = path.relative(parent, child); return relative && !relative.startsWith("..") && !path.isAbsolute(relative); };

/**
 * `noyau update` and the Administration button: same safe path (release-update.js).
 * Moves to the latest release tag (signature or commit verified); never to the branch,
 * except `main: true` (`noyau update --main`), the old branch tracking reserved for installs without a release.
 */
export async function update({
  appDir, dataDir = null, implementation, run = spawnRun, read = capture, log = console.log, restart = true,
  env = process.env, fetchImpl = fetch, release = null, channel = "stable", health = null, progress, main = false,
  healthTimeoutMs, healthIntervalMs,
}) {
  if (main) return followBranch({ appDir, implementation, run, log, restart });
  const repo = updateRepo(env);
  const kind = await installKind({ appDir, dataDir, env, repo, read });
  if (!kind.inPlace) throw Object.assign(new Error(`${kind.reason}${kind.command && kind.command !== "noyau update" ? ` Command: ${kind.command}` : ""}`), { code: "refused", kind });
  const before = await readVersion(appDir);
  const target = release || await fetchLatestRelease({ repo, channel, fetchImpl });
  if (!target) throw Object.assign(new Error(`No releases have been published on ${repo}. To track the main branch, run: noyau update --main.`), { code: "refused" });
  if (compareSemver(target.version, before) <= 0) return { before, after: before, restarted: false, upToDate: true };
  // Without a service (started by "noyau start"): update without restart, the user restarts it.
  const service = restart ? await implementation.service.status().catch(() => null) : null;
  const result = await applyRelease({
    appDir, dataDir, tag: target.tag, expectedCommit: target.commit || null, currentVersion: before, implementation,
    restart: Boolean(restart && service?.installed && implementation.service.restartCommand?.()),
    health, run, read, log, progress, healthTimeoutMs, healthIntervalMs,
  });
  return { before, after: result.to, restarted: result.restarted, backup: result.backup?.dir || null, verified: result.verified };
}

/** Branch tracking (git pull): development installs or repos without a release. */
async function followBranch({ appDir, implementation, run, log, restart }) {
  if (!(await fs.access(path.join(appDir, ".git")).then(() => true, () => false))) throw new Error(`${appDir} is not a git repository: reinstall with the installer.`);
  const before = await readVersion(appDir);
  await run("git", ["-C", appDir, "pull", "--ff-only"], { log });
  await run("env", ["NOYAU_SKIP_PREPARE=1", "npm", "--prefix", appDir, "ci", "--include=dev", "--no-audit", "--no-fund"], { log });
  await run("npm", ["--prefix", appDir, "run", "build"], { log });
  const after = await readVersion(appDir);
  let restarted = false;
  const state = await implementation.service.status().catch(() => null);
  const command = implementation.service.restartCommand?.();
  if (restart && state?.installed && command) { await run(command[0], command[1], { log }); restarted = true; }
  return { before, after, restarted };
}

async function readVersion(appDir) {
  return JSON.parse(await fs.readFile(path.join(appDir, "package.json"), "utf8").catch(() => "{}")).version || null;
}

/** Running processes (pid, command line): /proc on Linux (ps is missing on minimal systems), ps on macOS. */
async function listProcesses() {
  if (process.platform === "win32") return [];
  if (process.platform === "linux") {
    const pids = (await fs.readdir("/proc").catch(() => [])).filter((name) => /^\d+$/.test(name));
    const rows = await Promise.all(pids.map(async (pid) => ({ pid: Number(pid), command: (await fs.readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => "")).split("\0").join(" ").trim() })));
    return rows.filter((row) => row.command);
  }
  return new Promise((resolve) => execFile("ps", ["-ax", "-o", "pid=,command="], { maxBuffer: 1 << 24 }, (error, stdout) => {
    if (error) return resolve([]);
    resolve(stdout.split("\n").map((line) => line.trim().match(/^(\d+)\s+(.*)$/)).filter(Boolean).map(([, pid, command]) => ({ pid: Number(pid), command })));
  }));
}

// bin/noyau.mjs is where installers before the apps/ layout pointed their launcher.
const cliEntries = (appDir) => [path.join(path.resolve(appDir), "apps", "server", "bin", "noyau.mjs"), path.join(path.resolve(appDir), "bin", "noyau.mjs")];

/** Servers started outside the service (installer nohup without systemd) from this application, except this process. */
async function strayServers(appDir, processes = listProcesses) {
  const entries = cliEntries(appDir);
  return (await processes()).filter(({ pid, command }) => pid !== process.pid && entries.some((entry) => command.includes(entry)) && /\sstart(\s|$)/.test(command));
}

/** The `noyau` command placed by the installer for this application: link (old versions) or sh launcher. */
async function installerLink(link, appDir) {
  const inside = (target) => path.resolve(path.dirname(link), target).startsWith(path.resolve(appDir) + path.sep);
  const target = await fs.readlink(link).catch(() => null);
  if (target) return inside(target);
  const text = await fs.readFile(link, "utf8").catch(() => "");
  // French marker: launchers written by installers before 0.305.
  if (!text.includes("# noyau: installer launcher") && !text.includes("# noyau: lanceur de l'installeur")) return false;
  return cliEntries(appDir).some((entry) => text.includes(`"${entry}"`));
}

/**
 * Uninstalls: service, `noyau` command, application. Data stays unless purged.
 * A folder outside the installer prefix (development repo) is never deleted.
 */
export async function uninstall({ appDir, implementation, home = os.homedir(), env = process.env, purge = false, force = false, log = console.log, processes = listProcesses, kill = process.kill, dataDir = path.join(defaultPrefix(home, env), "data"), switchOff = disableEasyAddress }) {
  const prefix = defaultPrefix(home, env);
  const done = [];
  const easy = await switchOff(dataDir).catch((error) => ({ error }));
  if (easy?.error) log(`Easy address left in place: ${easy.error.message} Run “noyau easy-address disable” before uninstalling to remove it.`);
  else if (easy) done.push(`easy address ${easy.name}`);
  if (implementation.service.kind) {
    const result = await implementation.service.uninstall({ force }).catch((error) => ({ error }));
    if (result.error) log(`Service left in place: ${result.error.message}`);
    else if (result.removed) done.push(`service ${result.file}`);
  }
  if (isInside(path.resolve(appDir), prefix)) {
    for (const { pid } of await strayServers(appDir, processes)) {
      try { kill(pid, "SIGTERM"); done.push(`server (process ${pid})`); } catch { /* already stopped */ }
    }
  }
  // macOS: the screen helper application goes with Noyau, with its permissions. Nothing to do when it was never installed.
  if (implementation.service.kind === "launchd") {
    const result = await removeScreenHelper({ home }).catch((error) => ({ error }));
    if (result.error) log(`Screen helper left in place: ${result.error.message}`);
    else if (result.removed) done.push("screen helper application");
  }
  const link = path.join(home, ".local", "bin", "noyau");
  if (await installerLink(link, appDir)) {
    await fs.rm(link, { force: true }); done.push(link);
    // PATH line added by the installer (marked "# noyau: PATH"), only if the command was ours.
    for (const rc of [".bashrc", ".zshrc"].map((name) => path.join(home, name))) {
      const text = await fs.readFile(rc, "utf8").catch(() => null);
      if (!text?.includes("# noyau: PATH")) continue;
      await fs.writeFile(rc, text.replace(/\n?[^\n]*# noyau: PATH[^\n]*/g, ""));
      done.push(`PATH in ${rc}`);
    }
  }
  const resolvedApp = path.resolve(appDir);
  if (isInside(resolvedApp, prefix)) { await fs.rm(resolvedApp, { recursive: true, force: true }); done.push(resolvedApp); }
  else log(`Application left in place: ${resolvedApp} was not installed by the installer (${prefix}).`);
  const data = path.join(prefix, "data");
  if (purge) {
    if (await fs.access(data).then(() => true, () => false)) { await fs.rm(data, { recursive: true, force: true }); done.push(data); }
    await fs.rmdir(prefix).catch(() => {});
  } else if (await fs.access(data).then(() => true, () => false)) log(`Data kept: ${data} (remove it with “noyau uninstall --purge”).`);
  return { removed: done };
}
