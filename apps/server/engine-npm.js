// SPDX-License-Identifier: AGPL-3.0-only
// Safe npm installs of engine CLIs: the new package is installed and run in a staging folder, and only then swapped in.
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { firstErrorLine } from "./engine-health.js";

const VERSION_TIMEOUT_MS = 20_000;
const STAGING_PREFIX = ".noyau-engine-";
const STALE_STAGING_MS = 60 * 60_000;
const RENAME_RETRY_MS = 5000;
const RENAME_POLL_MS = 100;
const BUSY_CODES = new Set(["EBUSY", "EPERM", "EACCES", "ENOTEMPTY"]);
// In a staging folder: the replaced package, and which engine it belongs to (engines share one npm prefix).
const PREVIOUS = "previous";
const PREVIOUS_OWNER = "previous.json";

// npm reports success even when the package holding the platform's binary was not installed.
const MISSING_PLATFORM_PACKAGE = /missing optional dependency|native binary not (?:found|installed)|cannot find (?:module|package) ['"]?@?[\w./-]*(?:linux|darwin|win32)/i;
export const isMissingPlatformPackage = (error) => MISSING_PLATFORM_PACKAGE.test([error?.stderr, error?.cause?.stderr, error?.message || error].filter(Boolean).join("\n"));

export const parseVersion = (text) => String(text || "").match(/\d+\.\d+\.\d+/)?.[0] || null;
const exists = (file) => fs.lstat(file).then(() => true, () => false);

// The version a CLI prints, or an error holding the line that says why it does not start.
export async function readCliVersion(run, binary, options = {}) {
  let output;
  try {
    output = await run(binary, ["--version"], { timeout: VERSION_TIMEOUT_MS, ...options });
  } catch (error) {
    throw new Error(firstErrorLine(`${error.stderr || ""}\n${error.stdout || ""}\n${error.message || ""}`) || `${path.basename(binary)} does not start`, { cause: error });
  }
  const version = parseVersion(output.stdout) || parseVersion(output.stderr);
  if (!version) throw new Error(`${path.basename(binary)} --version printed no version`);
  return version;
}

const layout = (prefix, packageName, windows) => {
  const modules = windows ? path.join(prefix, "node_modules") : path.join(prefix, "lib", "node_modules");
  return { prefix, packageName, windows, bin: windows ? prefix : path.join(prefix, "bin"), packageDir: path.join(modules, ...packageName.split("/")) };
};

// Where npm installed this binary globally, or null when another tool (Homebrew, pnpm, bun, vendor script) owns it.
export async function npmLocation(binary, packageName, { windows = process.platform === "win32" } = {}) {
  if (!binary || !packageName) return null;
  let prefix = path.dirname(binary);
  if (!windows) {
    // A half-removed package leaves a dangling link: follow it by hand.
    const real = await fs.realpath(binary).catch(async () => {
      const link = await fs.readlink(binary).catch(() => null);
      return link && path.resolve(await fs.realpath(path.dirname(binary)), link);
    });
    const at = real ? real.indexOf(path.join(path.sep, "lib", "node_modules", ...packageName.split("/"), path.sep)) : -1;
    if (at <= 0 || real.includes(`${path.sep}Cellar${path.sep}`)) return null;
    prefix = real.slice(0, at);
  }
  const location = layout(prefix, packageName, windows);
  if (await exists(path.join(path.dirname(location.packageDir), ".modules.yaml"))) return null;
  const stat = await fs.lstat(location.packageDir).catch(() => null);
  // A symbolic link is a development checkout (npm link).
  if (stat ? !stat.isDirectory() : windows) return null;
  return location;
}

export const packageVersion = (location) => fs.readFile(path.join(location.packageDir, "package.json"), "utf8").then((text) => JSON.parse(text).version || null, () => null);

// A command file: a link on Linux and macOS, a small script on Windows.
async function readCommand(file) {
  const stat = await fs.lstat(file).catch(() => null);
  if (!stat) return null;
  return stat.isSymbolicLink() ? { link: await fs.readlink(file) } : { content: await fs.readFile(file, "utf8"), mode: stat.mode };
}

async function writeCommand(file, command) {
  if (!command) return fs.rm(file, { force: true });
  const next = `${file}.noyau-${process.pid}`;
  await fs.rm(next, { force: true });
  if (command.link) await fs.symlink(command.link, next);
  else await fs.writeFile(next, command.content, { mode: command.mode });
  return fs.rename(next, file);
}

const sameCommand = (left, right) => left?.link === right?.link && left?.content === right?.content;

// On Windows a program that just ran can hold its folder for a moment.
async function moveFolder(from, to, retryMs) {
  const deadline = Date.now() + retryMs;
  for (;;) {
    try { return await fs.rename(from, to); }
    catch (error) {
      if (!BUSY_CODES.has(error.code) || Date.now() >= deadline) throw error;
      await wait(RENAME_POLL_MS);
    }
  }
}

// Swap the staged package in, run it from its final place, and put everything back if it does not start.
async function swapIn({ staged, location, staging, binary, renameRetryMs, verify }) {
  const previousDir = path.join(staging, PREVIOUS);
  await fs.writeFile(path.join(staging, PREVIOUS_OWNER), JSON.stringify({ binary, packageDir: location.packageDir }));
  const changed = [];
  const hadPrevious = await exists(location.packageDir);
  let moved = false;
  let placed = false;
  try {
    await fs.mkdir(path.dirname(location.packageDir), { recursive: true });
    await fs.mkdir(location.bin, { recursive: true });
    if (hadPrevious) { await moveFolder(location.packageDir, previousDir, renameRetryMs); moved = true; }
    await moveFolder(staged.packageDir, location.packageDir, renameRetryMs);
    placed = true;
    const names = location.windows ? (await fs.readdir(staged.bin, { withFileTypes: true })).filter((item) => item.isFile()).map((item) => item.name) : await fs.readdir(staged.bin);
    for (const name of names) {
      const file = path.join(location.bin, name);
      const [before, after] = [await readCommand(file), await readCommand(path.join(staged.bin, name))];
      if (sameCommand(before, after)) continue;
      changed.push([file, before]);
      await writeCommand(file, after);
    }
    return await verify();
  } catch (error) {
    try {
      if (placed) await moveFolder(location.packageDir, path.join(staging, "rejected"), renameRetryMs);
      if (moved) await moveFolder(previousDir, location.packageDir, renameRetryMs);
    } catch (rollback) {
      const reason = rollback.message.split(", rename")[0];
      throw new Error(`${error.message}. The previous version could not be put back (${reason})${moved ? `; it is kept in ${previousDir}` : ""}`, { cause: error });
    }
    for (const [file, before] of changed) await writeCommand(file, before);
    throw error;
  }
}

// Whether a staging folder holds the only working version of an engine: its live package is missing or does not start.
async function holdsOnlyVersion(folder, { run, env }) {
  if (!await exists(path.join(folder, PREVIOUS))) return false;
  try {
    const { binary, packageDir } = JSON.parse(await fs.readFile(path.join(folder, PREVIOUS_OWNER), "utf8"));
    if (!await exists(packageDir)) return true;
    await readCliVersion(run, binary, { env });
    return false;
  } catch { return true; }
}

async function removeStaleStaging(prefix, { run, env }) {
  for (const name of await fs.readdir(prefix).catch(() => [])) {
    if (!name.startsWith(STAGING_PREFIX)) continue;
    const folder = path.join(prefix, name);
    const stat = await fs.stat(folder).catch(() => null);
    if (!stat || Date.now() - stat.mtimeMs <= STALE_STAGING_MS || await holdsOnlyVersion(folder, { run, env })) continue;
    await fs.rm(folder, { recursive: true, force: true }).catch(() => {});
  }
}

// Replace a global npm package without ever leaving a broken CLI. `npm` is [command, spawn options].
export async function replaceNpmPackage({ location, binary, version = "latest", npm: [npm, npmOptions = {}], npmArgs = [], attempts = 2, renameRetryMs = RENAME_RETRY_MS, run, env, timeout }) {
  await removeStaleStaging(location.prefix, { run, env });
  // Same file system as the live package, so the swap is a rename.
  const staging = await fs.mkdtemp(path.join(location.prefix, STAGING_PREFIX));
  let swapped = false;
  try {
    let wanted = version;
    let staged;
    for (let attempt = 1; ; attempt += 1) {
      staged = layout(path.join(staging, `install-${attempt}`), location.packageName, location.windows);
      await fs.mkdir(staged.prefix);
      // --prefix also moves npm's global configuration: keep reading the real one.
      const npmEnv = { npm_config_globalconfig: path.join(location.prefix, "etc", "npmrc"), ...env };
      const args = ["install", "-g", "--prefix", staged.prefix, "--include=optional", ...npmArgs, `${location.packageName}@${wanted}`];
      // Through a shell (npm.cmd), a folder such as "C:\Users\Jane Doe" needs quotes.
      await run(npm, npmOptions.shell ? args.map((arg) => (/\s/.test(arg) ? `"${arg}"` : arg)) : args, { ...npmOptions, timeout, env: npmEnv, cwd: staging, maxBuffer: 8 * 1024 * 1024 });
      try {
        await readCliVersion(run, path.join(staged.bin, path.basename(binary)), { env });
        break;
      } catch (error) {
        if (attempt >= attempts || !isMissingPlatformPackage(error)) throw error;
        // Second try from an empty folder, on the very version that came incomplete.
        wanted = await packageVersion(staged) || version;
        await fs.rm(staged.prefix, { recursive: true, force: true });
      }
    }
    const installed = await swapIn({ staged, location, staging, binary, renameRetryMs, verify: () => readCliVersion(run, binary, { env }) });
    swapped = true;
    // Files were written before the swap: agents started in between run the old version and must count as outdated.
    const now = new Date();
    await fs.utimes(await fs.realpath(binary), now, now).catch(() => {});
    return installed;
  } finally {
    // After a failed rollback the previous version exists nowhere else.
    if (swapped || !await exists(path.join(staging, PREVIOUS))) await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
  }
}

// For CLIs that update themselves: remember the command file, to put it back if the new version does not start.
export async function keepCommand(binary) {
  const stat = await fs.lstat(binary).catch(() => null);
  if (!stat) return { restore: async () => false, discard: async () => {} };
  if (stat.isSymbolicLink()) {
    const link = await fs.readlink(binary);
    return {
      restore: async () => {
        if (!await exists(path.resolve(path.dirname(binary), link))) return false;
        await writeCommand(binary, { link });
        return true;
      },
      discard: async () => {},
    };
  }
  const copy = `${binary}.noyau-previous`;
  const kept = await fs.copyFile(binary, copy).then(() => true, () => false);
  return {
    restore: async () => kept && fs.rename(copy, binary).then(() => true, () => false),
    discard: () => fs.rm(copy, { force: true }).catch(() => {}),
  };
}

// Run a CLI's own update command, then its version; a version that does not start is undone.
export async function updateInPlace({ binary, update, run, env }) {
  const kept = await keepCommand(binary);
  try {
    await update();
    return await readCliVersion(run, binary, { env });
  } catch (error) {
    const works = await readCliVersion(run, binary, { env }).then(() => true, () => false);
    if (!works) await kept.restore();
    throw error;
  } finally {
    await kept.discard();
  }
}
