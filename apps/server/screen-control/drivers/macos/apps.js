// SPDX-License-Identifier: AGPL-3.0-only
// Finding and opening an application by name. The core judges the application found (its bundle id and names), never the
// words typed, and it is opened by the path that was judged. Opened by LaunchServices, so it is its own program for macOS.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const ROOTS = ["/Applications", "/System/Applications", path.join(os.homedir(), "Applications")];
const SCRIPT_EXECUTABLES = new Set(["applet", "droplet"]);

const plain = (text) => String(text || "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

// One level of folders inside each root: Utilities, and the folders some publishers make.
async function bundles(roots) {
  const found = [];
  for (const root of roots) {
    for (const entry of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
      const file = path.join(root, entry.name);
      if (entry.name.endsWith(".app")) found.push(file);
      else if (entry.isDirectory()) for (const name of await fs.readdir(file).catch(() => [])) if (name.endsWith(".app")) found.push(path.join(file, name));
    }
  }
  return found;
}

const plistValue = (file, key) => run("/usr/bin/plutil", ["-extract", key, "raw", "-o", "-", file]).then(({ stdout }) => stdout.trim(), () => "");
// The name macOS shows in the person's language ("Calculette"), which no key of the bundle may hold.
// System apps keep their translations in a table of their own, which mdls does not read: the names in the person's languages.
async function translatedNames(file, languages) {
  const resources = path.join(file, "Contents", "Resources");
  const json = (target) => run("/usr/bin/plutil", ["-convert", "json", "-o", "-", target]).then(({ stdout }) => JSON.parse(stdout), () => null);
  const table = await json(path.join(resources, "InfoPlist.loctable"));
  const entries = await Promise.all(languages.map(async (language) => table?.[language] || json(path.join(resources, `${language}.lproj`, "InfoPlist.strings"))));
  return entries.flatMap((entry) => [entry?.CFBundleDisplayName, entry?.CFBundleName]).filter(Boolean);
}
// "fr-FR" is also read as "fr_FR" and "fr", the way bundles name their folders.
const personLanguages = () => run("/usr/bin/defaults", ["read", "-g", "AppleLanguages"]).then(
  ({ stdout }) => [...new Set((stdout.match(/[A-Za-z]{2,3}(-[A-Za-z0-9]+)*/g) || []).flatMap((tag) => [tag.replaceAll("-", "_"), tag.split("-")[0]]))],
  () => [],
);
const shownName = (file) => run("/usr/bin/mdls", ["-raw", "-name", "kMDItemDisplayName", file]).then(({ stdout }) => (stdout.trim() === "(null)" ? "" : stdout.trim().replace(/\.app$/i, "")), () => "");

// An AppleScript applet, or a shell script wearing an icon: opening it runs commands.
async function isScript(file, executable) {
  if (SCRIPT_EXECUTABLES.has(executable)) return true;
  const handle = await fs.open(path.join(file, "Contents", "MacOS", executable), "r").catch(() => null);
  if (!handle) return false;
  try { const { buffer, bytesRead } = await handle.read(Buffer.alloc(2), 0, 2, 0); return bytesRead === 2 && buffer.toString("latin1") === "#!"; } finally { await handle.close(); }
}

// -> every application that goes by this name (file name, bundle names, shown name or bundle id).
export async function findApps(name, { roots = ROOTS, value = plistValue, shown = shownName, translated = translatedNames, languages = personLanguages } = {}) {
  const wanted = plain(name).replace(/\.app$/, "");
  if (!wanted) return [];
  const files = await bundles(roots);
  const describe = async (file) => {
    const info = path.join(file, "Contents", "Info.plist");
    const [bundleId, displayName, bundleName, executable] = await Promise.all(["CFBundleIdentifier", "CFBundleDisplayName", "CFBundleName", "CFBundleExecutable"].map((key) => value(info, key)));
    const fileName = path.basename(file, ".app");
    return { path: file, bundleId, name: displayName || bundleName || fileName, names: [fileName, displayName, bundleName, bundleId], executable };
  };
  let matches = [];
  let spoken = null;
  for (const matching of [
    async (file) => (plain(path.basename(file, ".app")) === wanted ? describe(file) : null),
    async (file) => { const app = await describe(file); return app.names.some((other) => plain(other) === wanted) ? app : null; },
    async (file) => (plain(await shown(file)) === wanted ? describe(file) : null),
    async (file) => ((await translated(file, (spoken ||= await languages()))).some((other) => plain(other) === wanted) ? describe(file) : null),
  ]) {
    for (const file of files) {
      const app = await matching(file);
      if (app) matches.push(app);
    }
    if (matches.length) break;
  }
  // The same application installed twice is one application: the first root wins.
  matches = matches.filter((app, at) => !app.bundleId || matches.findIndex((other) => other.bundleId === app.bundleId) === at);
  return Promise.all(matches.map(async ({ names, executable, ...app }) => ({ ...app, aliases: names.filter(Boolean), isScript: await isScript(app.path, executable) })));
}

// The bundle id of the browser that opens the person's links.
export async function defaultBrowser({ home = os.homedir(), read = run } = {}) {
  const file = path.join(home, "Library/Preferences/com.apple.LaunchServices/com.apple.launchservices.secure.plist");
  const handlers = await read("/usr/bin/plutil", ["-convert", "json", "-o", "-", file]).then(({ stdout }) => JSON.parse(stdout).LSHandlers, () => null);
  if (!Array.isArray(handlers)) return null;
  return handlers.find((one) => one.LSHandlerURLScheme === "https")?.LSHandlerRoleAll || "com.apple.Safari";
}

// undefined is never returned: a lookup that fails throws, and the caller then quits nothing.
export async function isAppRunning(app) {
  const { stdout } = await run("/usr/bin/lsappinfo", ["info", "-only", "pid", "-app", app.bundleId]);
  return stdout.includes("pid");
}

export async function openApp(app, url = null) {
  const target = app.path ? ["-a", app.path] : ["-b", app.bundleId];
  await run("/usr/bin/open", url ? [...target, url] : app.path ? [app.path] : target);
}
