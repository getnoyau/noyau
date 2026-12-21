// SPDX-License-Identifier: AGPL-3.0-only
// Safe update to a release: exact tag verified, data backup, build in a folder
// alongside, switch by rename, restart, health check and rollback to the previous version if anything fails.
// Shared by "noyau update" and by Administration (then launched in a detached process, see update-runner.mjs).
import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { compareSemver, parseSemver } from "./update-check.js";
import { swallow } from "./observability.js";

const execFileAsync = promisify(execFile);
const MIN_FREE_BYTES = 1.5 * 1024 ** 3;
const BACKUP_FILE_MAX = 5 * 1024 ** 2;
const BACKUP_TOTAL_MAX = 1024 ** 3;
const BACKUPS_KEPT = 3;
const BACKUP_NAMED_FILES = 10;
// Uploads, downloaded models, sandboxed homes and regenerable content: left out of the update backup (an update never touches them).
const BACKUP_SKIP = new Set(["backups", "update", "project-files", "project-files-trash", "file-deliveries", "captures", "mobile-builds", "noyau-ios-workdir", "e2e-artifacts", "e2e-results", "logo-thumbs", "tmp", "cache", "llm", "voice", "uploads", "sandbox-homes", "vite", "thumb-cache"]);
const RELEASE_KEYS_DIR = "release-keys";

export const UPDATE_STEPS = [
  ["checks", "Checks"],
  ["fetch", "Fetching tag"],
  ["verify", "Verifying signature"],
  ["backup", "Backing up data"],
  ["prepare", "Copying the version"],
  ["deps", "Dependencies (npm ci)"],
  ["build", "Building the interface"],
  ["switch", "Switch-over"],
  ["restart", "Restart"],
  ["health", "Health check"],
];

const fail = (message, code = "refused") => Object.assign(new Error(message), { code });
const exists = (file) => fs.access(file).then(() => true, () => false);
const isInside = (child, parent) => { const relative = path.relative(parent, child); return !relative || (!relative.startsWith("..") && !path.isAbsolute(relative)); };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// npm next to the running node: under nvm, a non-interactive shell (or the noyau launcher) has no npm in its PATH.
export function childEnv(extra = {}, base = process.env, execPath = process.execPath) {
  const parts = String(base.PATH || "").split(path.delimiter).filter(Boolean);
  const nodeDir = path.dirname(execPath);
  return { ...base, ...extra, PATH: [nodeDir, ...parts.filter((part) => part !== nodeDir)].join(path.delimiter) };
}

export function spawnRun(command, args, { cwd, env, log = console.log } = {}) {
  log(`+ ${[command, ...args].join(" ")}`);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: childEnv(env), stdio: ["ignore", "inherit", "inherit"] });
    child.once("error", reject);
    child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${command} failed (exit code ${code})`))));
  });
}

export async function capture(command, args, { cwd, env } = {}) {
  const { stdout } = await execFileAsync(command, args, { cwd, env: childEnv(env), maxBuffer: 8 * 1024 * 1024 });
  return stdout.trim();
}

const normalizeRemote = (url) => String(url || "").trim().replace(/^git@github\.com:/, "https://github.com/").replace(/^ssh:\/\/git@github\.com\//, "https://github.com/").replace(/\.git$/, "").replace(/\/$/, "").toLowerCase();

/**
 * How this installation updates itself. inPlace: from the interface or "noyau update";
 * otherwise command says what to run (Docker, npx, package without git, clone of another repository).
 */
const installerCommand = (repo, platform) => (platform === "win32"
  ? `irm https://raw.githubusercontent.com/${repo}/main/scripts/install.ps1 | iex`
  : `curl -fsSL https://raw.githubusercontent.com/${repo}/main/scripts/install.sh | sh`);

export async function installKind({ appDir, dataDir = null, env = process.env, repo, read = capture, platform = process.platform }) {
  if (env.NOYAU_CONTAINER) return { kind: "docker", inPlace: false, command: "docker compose pull && docker compose up -d", reason: "Noyau is running in a container: pull the new image from the folder holding compose.yml (a locally built clone: git pull --ff-only && docker compose up -d --build)." };
  if (/[\\/]_npx[\\/]/.test(appDir)) return { kind: "npx", inPlace: false, command: `npx github:${repo} start`, reason: "Noyau was launched via npx: stop it and rerun the same command, npx will fetch the latest version." };
  if (!(await exists(path.join(appDir, ".git")))) return { kind: "package", inPlace: false, command: installerCommand(repo, platform), reason: "This folder is not a git repository: reinstall with the installer for one-click updates." };
  const origin = await read("git", ["-C", appDir, "remote", "get-url", "origin"]).catch(() => "");
  if (normalizeRemote(origin) !== normalizeRemote(`https://github.com/${repo}`)) {
    return { kind: "git-other", inPlace: false, command: null, origin: origin || null, reason: `This folder tracks ${origin || "no remote repository"}, not ${repo}: in-place update unavailable (development clone?).` };
  }
  if (dataDir && isInside(path.resolve(dataDir), path.resolve(appDir))) return { kind: "git", inPlace: false, command: null, reason: "Data is inside the application folder: switching versions would overwrite it. Move it (NOYAU_DATA_DIR) before updating." };
  return { kind: "git", inPlace: true, command: "noyau update", origin };
}

/** Trust keys shipped in the installed repository (never those of the downloaded version). */
async function trustedKeys(appDir) {
  const dir = path.join(appDir, RELEASE_KEYS_DIR);
  const names = await fs.readdir(dir).catch(() => []);
  const allowedSigners = names.includes("allowed_signers") && (await fs.readFile(path.join(dir, "allowed_signers"), "utf8")).split("\n").some((line) => line.trim() && !line.trim().startsWith("#")) ? path.join(dir, "allowed_signers") : null;
  const gpg = names.filter((name) => /\.(asc|gpg)$/.test(name)).map((name) => path.join(dir, name));
  return { allowedSigners, gpg, any: Boolean(allowedSigners || gpg.length) };
}

/**
 * Refuses unless the tag is signed by a trusted key shipped with the installed version. The GitHub API commit is only
 * an extra check: it comes from the same place as the update, so it never replaces the signature.
 */
export async function verifyTag({ appDir, tag, commit, expectedCommit, run, read, tmp = os.tmpdir() }) {
  const keys = await trustedKeys(appDir);
  if (!keys.any) throw fail(`Cannot verify ${tag}: no trusted key in ${RELEASE_KEYS_DIR}/, update refused. Reinstall Noyau with the installer.`);
  let home = null;
  try {
    const config = keys.allowedSigners ? ["-c", "gpg.format=ssh", "-c", `gpg.ssh.allowedSignersFile=${keys.allowedSigners}`] : [];
    let env;
    if (keys.gpg.length) {
      home = await fs.mkdtemp(path.join(tmp, "noyau-gpg-"));
      for (const file of keys.gpg) await read("gpg", ["--homedir", home, "--batch", "--quiet", "--import", file]);
      env = { GNUPGHOME: home };
    }
    await read("git", [...config, "-C", appDir, "tag", "-v", tag], { env });
  } catch {
    throw fail(`Tag ${tag} is not signed by Noyau's release key (${RELEASE_KEYS_DIR}/) or its signature is invalid: update refused.`);
  } finally {
    if (home) await fs.rm(home, { recursive: true, force: true });
  }
  if (expectedCommit && expectedCommit !== commit) throw fail(`Tag ${tag} points to ${commit.slice(0, 12)}, GitHub reports ${expectedCommit.slice(0, 12)}: update refused.`);
  return { method: "signature" };
}

/** Copy of the data before an update, without the large files (named in `large`); keeps the last 3. */
export async function backupData({ dataDir, version, now = Date.now() }) {
  const root = path.join(dataDir, "backups");
  const target = path.join(root, `update-${version}-${new Date(now).toISOString().replace(/[:.]/g, "-")}`);
  let total = 0;
  let skipped = 0;
  const large = [];
  // Noyau keeps running meanwhile: a file replaced or removed since it was listed is simply not there any more.
  const ifPresent = (work) => work.catch((error) => { if (error.code === "ENOENT") return null; throw error; });
  const copy = async (from, to, depth) => {
    await fs.mkdir(to, { recursive: true, mode: 0o700 });
    for (const entry of await ifPresent(fs.readdir(from, { withFileTypes: true })) || []) {
      if (depth === 0 && BACKUP_SKIP.has(entry.name)) { skipped += 1; continue; }
      const source = path.join(from, entry.name);
      const dest = path.join(to, entry.name);
      if (entry.isDirectory()) await copy(source, dest, depth + 1);
      else if (entry.isFile()) {
        const stats = await ifPresent(fs.stat(source));
        if (!stats) continue;
        if (stats.size > BACKUP_FILE_MAX) { skipped += 1; large.push(path.relative(dataDir, source)); continue; }
        total += stats.size;
        if (total > BACKUP_TOTAL_MAX) throw fail(`Data backup exceeds 1 GB (stopped in "${path.relative(dataDir, from) || "."}"): update aborted, nothing was changed.`, "failed");
        await ifPresent(fs.copyFile(source, dest));
      }
    }
  };
  try { await copy(dataDir, target, 0); } catch (error) { await fs.rm(target, { recursive: true, force: true }); throw error; }
  // The name ends with its fixed-width ISO timestamp: sort on it, not on mtime (ties within one millisecond).
  const stamp = (name) => name.slice(-"2026-01-01T00-00-00-000Z".length);
  const kept = (await fs.readdir(root)).filter((name) => name.startsWith("update-")).sort((a, b) => stamp(b).localeCompare(stamp(a)));
  for (const name of kept.slice(BACKUPS_KEPT)) await fs.rm(path.join(root, name), { recursive: true, force: true });
  return { dir: target, bytes: total, skipped, large };
}

async function readVersion(dir) {
  return JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8").catch(() => "{}")).version || null;
}

/** Reads the local server's /version.json; follows the redirect to HTTPS (local certificate, not verified here). */
export function versionProbe({ port, host = "127.0.0.1" }) {
  const target = !host || host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host;
  const get = (client, extra = {}) => new Promise((resolve, reject) => {
    const request = client.get({ host: target, port, path: "/version.json", timeout: 5000, headers: { host: `${target.includes(":") ? `[${target}]` : target}:${port}` }, ...extra }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { body += chunk; });
      response.on("end", () => resolve({ status: response.statusCode, body }));
    });
    request.once("timeout", () => request.destroy(new Error("timed out")));
    request.once("error", reject);
  });
  return async () => {
    let answer = await get(http);
    if (answer.status >= 300 && answer.status < 400) answer = await get(https, { rejectUnauthorized: false });
    if (answer.status !== 200) throw new Error(`HTTP ${answer.status}`);
    return JSON.parse(answer.body);
  };
}

/** Polls the server until the expected version shows up. */
async function waitHealthy({ probe, version, timeoutMs = 120_000, intervalMs = 1500 }) {
  const until = Date.now() + timeoutMs;
  let last = "no response";
  while (Date.now() < until) {
    try {
      const body = await probe();
      if (body?.version === version) return body;
      last = `version ${body?.version}`;
    } catch (error) { last = error.message; }
    await sleep(intervalMs);
  }
  throw fail(`Noyau ${version} is not responding (${last}).`, "unhealthy");
}

/**
 * Updates appDir to tag. progress(step, state, detail) follows each step.
 * Failure before the switch: nothing changed. Failure after: the old version is restored and restarted.
 */
export async function applyRelease({
  appDir, dataDir, tag, expectedCommit = null, currentVersion = null, implementation, restart = true,
  health = null, run = spawnRun, read = capture, healthTimeoutMs = 120_000, healthIntervalMs = 1500,
  log = console.log, progress = () => {}, freeBytes = null, now = Date.now, npmRetryDelayMs = 5000,
}) {
  let step = "checks";
  const enter = (id, detail = "") => { step = id; progress(id, "running", detail); };
  const done = (detail = "") => progress(step, "done", detail);
  const next = `${appDir}.next`;
  const previous = `${appDir}.previous`;
  let switched = false;
  let from = currentVersion;
  try {
    enter("checks");
    const target = parseSemver(tag);
    if (!target) throw fail(`${tag} is not a version tag.`);
    from ||= await readVersion(appDir);
    if (compareSemver(target, from) <= 0) throw fail(`${tag} is not newer than the installed version (${from}): downgrade not allowed.`);
    if (!(await exists(path.join(appDir, ".git")))) throw fail(`${appDir} is not a git repository.`);
    if (await read("git", ["-C", appDir, "status", "--porcelain", "--untracked-files=no"])) throw fail(`Files in ${appDir} were modified manually: update refused (run git status to inspect).`);
    if (dataDir && isInside(path.resolve(dataDir), path.resolve(appDir))) throw fail("Data is inside the application folder: move it before updating.");
    const service = restart ? await implementation?.service?.status().catch(() => null) : null;
    const restartCommand = implementation?.service?.restartCommand?.();
    if (restart && !(service?.installed && restartCommand)) throw fail('Noyau is not running as a service: stop it, run "noyau update", then restart it.');
    const free = freeBytes ?? await fs.statfs(path.dirname(appDir)).then((stats) => stats.bavail * stats.bsize, () => Infinity);
    if (free < MIN_FREE_BYTES) throw fail(`Not enough free space next to ${appDir} (${Math.round(free / 1024 ** 2)} MB free, 1.5 GB required).`);
    await fs.rm(next, { recursive: true, force: true });
    done(`${from} → ${target.major}.${target.minor}.${target.patch}${target.pre.length ? `-${target.pre.join(".")}` : ""}`);

    enter("fetch");
    // Without --force: a local tag moved on the server side makes the fetch fail instead of being rewritten.
    await run("git", ["-C", appDir, "fetch", "--quiet", "--tags", "origin"], { log });
    const commit = await read("git", ["-C", appDir, "rev-parse", "--verify", "--quiet", `refs/tags/${tag}^{commit}`]).catch(() => "");
    if (!/^[0-9a-f]{40}$/.test(commit)) throw fail(`Tag ${tag} not found in the repository.`);
    const tagged = JSON.parse(await read("git", ["-C", appDir, "show", `${commit}:package.json`]).catch(() => "{}")).version;
    if (tagged !== tag.replace(/^v/, "")) throw fail(`Tag ${tag} declares version ${tagged || "unknown"} in package.json: update refused.`);
    done(commit.slice(0, 12));

    enter("verify");
    const verified = await verifyTag({ appDir, tag, commit, expectedCommit, run, read });
    done("signature valide");

    enter("backup");
    const backup = dataDir ? await backupData({ dataDir, version: from, now: now() }) : null;
    if (backup?.large.length) log(`Left out of the backup (over 5 MB, not changed by the update): ${backup.large.slice(0, BACKUP_NAMED_FILES).join(", ")}${backup.large.length > BACKUP_NAMED_FILES ? ` and ${backup.large.length - BACKUP_NAMED_FILES} more` : ""}`);
    done(backup ? backup.dir : "no data");

    enter("prepare");
    await run("git", ["clone", "--quiet", "--no-checkout", appDir, next], { log });
    await run("git", ["-C", next, "checkout", "--quiet", "--detach", commit], { log });
    const origin = await read("git", ["-C", appDir, "remote", "get-url", "origin"]).catch(() => "");
    if (origin) await run("git", ["-C", next, "remote", "set-url", "origin", origin], { log });
    done();

    enter("deps");
    // Up to three tries: npm gives up on a reset connection, a retry restarts from its cache.
    for (let attempt = 1; ; attempt++) {
      try { await run("npm", ["--prefix", next, "ci", "--include=dev", "--no-audit", "--no-fund", "--fetch-retries=5"], { log, env: { NOYAU_SKIP_PREPARE: "1" } }); break; }
      catch (error) { if (attempt >= 3) throw error; log(`npm ci failed (${attempt}/3), retrying`); await new Promise((resolve) => setTimeout(resolve, npmRetryDelayMs * attempt)); }
    }
    done();
    enter("build");
    await run("npm", ["--prefix", next, "run", "build"], { log });
    done();

    enter("switch");
    await fs.rm(previous, { recursive: true, force: true });
    await fs.rename(appDir, previous);
    try { await fs.rename(next, appDir); } catch (error) { await fs.rename(previous, appDir); throw error; }
    switched = true;
    done();

    if (!restart) return { from, to: tagged, restarted: false, backup, verified: verified.method };
    enter("restart");
    await run(restartCommand[0], restartCommand[1], { log });
    done();
    enter("health");
    if (health) await waitHealthy({ probe: health, version: tagged, timeoutMs: healthTimeoutMs, intervalMs: healthIntervalMs });
    done();
    return { from, to: tagged, restarted: true, backup, verified: verified.method };
  } catch (error) {
    progress(step, "failed", error.message);
    if (!switched) {
      await fs.rm(next, { recursive: true, force: true }).catch(() => {});
      throw Object.assign(error, { step, rolledBack: false, unchanged: true });
    }
    // After the switch: old version put back in place, then restarted.
    progress("rollback", "running", "");
    try {
      await fs.rm(`${appDir}.failed`, { recursive: true, force: true });
      await fs.rename(appDir, `${appDir}.failed`);
      await fs.rename(previous, appDir);
      const restartCommand = implementation?.service?.restartCommand?.();
      if (restart && restartCommand) await run(restartCommand[0], restartCommand[1], { log });
      if (restart && health) await waitHealthy({ probe: health, version: from, timeoutMs: healthTimeoutMs, intervalMs: healthIntervalMs }).catch(swallow("release.rollback.health"));
      progress("rollback", "done", "");
    } catch (rollbackError) {
      progress("rollback", "failed", rollbackError.message);
      throw Object.assign(error, { step, rolledBack: false, rollbackError: rollbackError.message });
    }
    throw Object.assign(error, { step, rolledBack: true });
  }
}
