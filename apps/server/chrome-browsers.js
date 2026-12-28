// SPDX-License-Identifier: AGPL-3.0-only
// Noyau for Chrome in one click, on the computer running Noyau: find the Chromium browsers and their profiles,
// copy the extension next to Noyau, pair it ahead (no code to type), make the browser always load it, restart it.
import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { zipSync } from "fflate";
import { HEAVY_SLICE, hasScopes, heavyProperties } from "./heavy-process.js";
import { COPIES_ROOT, EXTENSION_SOURCE, syncExtensionCopy } from "./chrome-extension-copies.js";

export const PRESET_FILE = "noyau-preset.json";
export const DISABLE_FEATURE = "DisableLoadExtensionCommandLineSwitch";
const INSTALLS_FILE = "installs.json";
const DESKTOP_MARK = "X-Noyau-Extension";
const EXIT_WAIT_MS = 15_000;
const PROBE_TIMEOUT_MS = 5000;

// Never the synchronous calls: a browser slow to quit would freeze the server for as long.
const execFileAsync = promisify(execFile);
const succeeds = (file, args, timeout) => execFileAsync(file, args, { timeout, killSignal: "SIGKILL" }).then(() => true, () => false);

// Per platform: where the browser lives, where its profiles are, and (Linux) the menu entries that start it.
export const BROWSERS = [
  {
    // Official Google Chrome ignores --load-extension since version 137: only the person can load the folder.
    id: "chrome", name: "Google Chrome", manual: true,
    linux: { exes: ["/opt/google/chrome/chrome"], data: ".config/google-chrome", desktop: ["google-chrome.desktop", "com.google.Chrome.desktop"] },
    darwin: { app: "Google Chrome", data: "Library/Application Support/Google/Chrome" },
    win32: { exe: ["ProgramFiles", "Google\\Chrome\\Application\\chrome.exe"], data: ["LOCALAPPDATA", "Google\\Chrome\\User Data"] },
  },
  {
    id: "brave", name: "Brave",
    linux: { exes: ["/opt/brave.com/brave/brave"], data: ".config/BraveSoftware/Brave-Browser", desktop: ["brave-browser.desktop", "com.brave.Browser.desktop"] },
    darwin: { app: "Brave Browser", data: "Library/Application Support/BraveSoftware/Brave-Browser" },
    win32: { exe: ["ProgramFiles", "BraveSoftware\\Brave-Browser\\Application\\brave.exe"], data: ["LOCALAPPDATA", "BraveSoftware\\Brave-Browser\\User Data"] },
  },
  {
    id: "edge", name: "Microsoft Edge",
    linux: { exes: ["/opt/microsoft/msedge/msedge"], data: ".config/microsoft-edge", desktop: ["microsoft-edge.desktop", "com.microsoft.Edge.desktop"] },
    darwin: { app: "Microsoft Edge", data: "Library/Application Support/Microsoft Edge" },
    win32: { exe: ["ProgramFiles(x86)", "Microsoft\\Edge\\Application\\msedge.exe"], data: ["LOCALAPPDATA", "Microsoft\\Edge\\User Data"] },
  },
  {
    id: "chromium", name: "Chromium",
    linux: { exes: ["/usr/lib/chromium/chromium", "/usr/lib/chromium-browser/chromium-browser", "/usr/bin/chromium"], data: ".config/chromium", desktop: ["chromium.desktop", "chromium-browser.desktop"] },
    darwin: { app: "Chromium", data: "Library/Application Support/Chromium" },
    win32: { exe: ["LOCALAPPDATA", "Chromium\\Application\\chrome.exe"], data: ["LOCALAPPDATA", "Chromium\\User Data"] },
  },
  {
    id: "vivaldi", name: "Vivaldi",
    linux: { exes: ["/opt/vivaldi/vivaldi-bin"], data: ".config/vivaldi", desktop: ["vivaldi-stable.desktop"] },
    darwin: { app: "Vivaldi", data: "Library/Application Support/Vivaldi" },
    win32: { exe: ["LOCALAPPDATA", "Vivaldi\\Application\\vivaldi.exe"], data: ["LOCALAPPDATA", "Vivaldi\\User Data"] },
  },
  {
    id: "opera", name: "Opera",
    linux: { exes: ["/usr/lib/x86_64-linux-gnu/opera/opera", "/usr/lib/opera/opera"], data: ".config/opera", desktop: ["opera.desktop"] },
    darwin: { app: "Opera", data: "Library/Application Support/com.operasoftware.Opera" },
    win32: { exe: ["LOCALAPPDATA", "Programs\\Opera\\opera.exe"], data: ["APPDATA", "Opera Software\\Opera Stable"] },
  },
];

const exists = (file) => fs.access(file).then(() => true, () => false);
const readJson = (file) => fs.readFile(file, "utf8").then(JSON.parse, () => null);

// The browser's executable and profile folder on this computer, or null when it is not installed.
export async function locate(browser, { platform = process.platform, home = os.homedir(), env = process.env, has = exists } = {}) {
  const spec = browser[platform];
  if (!spec) return null;
  if (platform === "linux") {
    for (const exe of spec.exes) if (await has(exe)) return { exe, dataDir: path.join(home, spec.data) };
    return null;
  }
  if (platform === "darwin") {
    for (const base of ["/Applications", path.join(home, "Applications")]) {
      const app = path.join(base, `${spec.app}.app`);
      const exe = path.join(app, "Contents", "MacOS", spec.app);
      if (await has(exe)) return { exe, app, dataDir: path.join(home, spec.data) };
    }
    return null;
  }
  const [exeBase, exeRest] = spec.exe;
  const bases = exeBase === "LOCALAPPDATA" ? [env.LOCALAPPDATA] : [env[exeBase], env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA];
  for (const base of bases.filter(Boolean)) {
    const exe = path.win32.join(base, exeRest);
    if (await has(exe)) return { exe, dataDir: path.win32.join(env[spec.data[0]] || "", spec.data[1]) };
  }
  return null;
}

// Profiles from the browser's Local State: folder and the name people see, the last used first.
export async function profilesOf(dataDir, { read = readJson } = {}) {
  const state = await read(path.join(dataDir, "Local State"));
  const cache = state?.profile?.info_cache || {};
  const profiles = Object.entries(cache).map(([dir, info]) => ({ dir, name: String(info?.name || dir) }));
  if (!profiles.length) return [{ dir: "Default", name: "Default" }];
  const last = state.profile.last_used;
  return profiles.sort((a, b) => (b.dir === last) - (a.dir === last) || a.dir.localeCompare(b.dir));
}

// Flags that make the browser load the copy; an existing --disable-features list keeps its other entries.
export function withExtensionFlags(args, extensionDir) {
  const out = [];
  let disabled = false;
  for (const arg of args) {
    if (arg.startsWith("--load-extension=")) continue;
    if (arg.startsWith("--disable-features=")) {
      const features = arg.slice("--disable-features=".length).split(",").filter(Boolean);
      out.push(`--disable-features=${[...new Set([...features, DISABLE_FEATURE])].join(",")}`);
      disabled = true;
      continue;
    }
    out.push(arg);
  }
  out.push(`--load-extension=${extensionDir}`);
  if (!disabled) out.push(`--disable-features=${DISABLE_FEATURE}`);
  return out;
}

export function withoutExtensionFlags(args) {
  return args.filter((arg) => !arg.startsWith("--load-extension=")).map((arg) => {
    if (!arg.startsWith("--disable-features=")) return arg;
    const rest = arg.slice("--disable-features=".length).split(",").filter((feature) => feature && feature !== DISABLE_FEATURE);
    return rest.length ? `--disable-features=${rest.join(",")}` : null;
  }).filter(Boolean);
}

// ---------- Linux: a menu entry of the user's own that starts the browser with the extension ----------

const quoteExec = (arg) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `"${arg.replace(/(["`$\\])/g, "\\$1")}"`);

// Each Exec= line gets the flags right after the program, before %U and the rest.
export function desktopWithExtension(text, extensionDir) {
  const lines = text.split("\n").filter((line) => !line.startsWith(`${DESKTOP_MARK}=`));
  const out = lines.map((line) => {
    if (!line.startsWith("Exec=")) return line;
    const [program, ...rest] = line.slice(5).trim().split(/\s+/);
    const flags = withExtensionFlags(rest.filter((arg) => !arg.startsWith("%")), extensionDir);
    const fields = rest.filter((arg) => arg.startsWith("%"));
    return `Exec=${[program, ...flags.map(quoteExec), ...fields].join(" ")}`;
  });
  const entry = out.indexOf("[Desktop Entry]");
  if (entry >= 0) out.splice(entry + 1, 0, `${DESKTOP_MARK}=${extensionDir}`);
  return out.join("\n");
}

const userApplications = (home) => path.join(home, ".local", "share", "applications");
const systemApplications = ["/usr/share/applications", "/usr/local/share/applications", "/var/lib/snapd/desktop/applications", "/var/lib/flatpak/exports/share/applications"];

async function linuxPersist(spec, extensionDir, { home }) {
  const done = [];
  await fs.mkdir(userApplications(home), { recursive: true });
  for (const name of spec.desktop) {
    const mine = path.join(userApplications(home), name);
    let text = await fs.readFile(mine, "utf8").catch(() => null);
    if (text && !text.includes(`${DESKTOP_MARK}=`)) await fs.writeFile(`${mine}.noyau-backup`, text);
    if (!text) for (const dir of systemApplications) { text = await fs.readFile(path.join(dir, name), "utf8").catch(() => null); if (text) break; }
    if (!text) continue;
    await fs.writeFile(mine, desktopWithExtension(text, extensionDir));
    done.push(mine);
  }
  return done;
}

async function linuxUnpersist(spec, { home }) {
  for (const name of spec.desktop) {
    const mine = path.join(userApplications(home), name);
    const text = await fs.readFile(mine, "utf8").catch(() => null);
    if (!text?.includes(`${DESKTOP_MARK}=`)) continue;
    const backup = await fs.readFile(`${mine}.noyau-backup`, "utf8").catch(() => null);
    if (backup) { await fs.writeFile(mine, backup); await fs.rm(`${mine}.noyau-backup`, { force: true }); } else await fs.rm(mine, { force: true });
  }
}

const NOYAU_ICON = fileURLToPath(new URL("./screen-control/drivers/macos/Noyau.icns", import.meta.url));

// ---------- macOS: an app next to the browser's that opens it with the extension (Dock, Spotlight) ----------

export function macLauncherScript(exe, extensionDir) {
  const args = withExtensionFlags([], extensionDir).map((arg) => `'${arg.replace(/'/g, "'\\''")}'`).join(" ");
  return `#!/bin/sh\nexec '${exe.replace(/'/g, "'\\''")}' ${args} "$@"\n`;
}

async function macPersist(browser, found, extensionDir, { home }) {
  const app = path.join(home, "Applications", `${browser.name} with Noyau.app`);
  const name = "launcher";
  await fs.mkdir(path.join(app, "Contents", "MacOS"), { recursive: true });
  await fs.writeFile(path.join(app, "Contents", "MacOS", name), macLauncherScript(found.exe, extensionDir), { mode: 0o755 });
  await fs.writeFile(path.join(app, "Contents", "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleExecutable</key><string>${name}</string><key>CFBundleName</key><string>${browser.name} with Noyau</string><key>CFBundleIdentifier</key><string>com.getnoyau.launcher.${browser.id}</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleIconFile</key><string>Noyau.icns</string></dict></plist>\n`);
  await fs.mkdir(path.join(app, "Contents", "Resources"), { recursive: true });
  await fs.copyFile(NOYAU_ICON, path.join(app, "Contents", "Resources", "Noyau.icns"));
  return [app];
}

// ---------- Windows: the browser's shortcuts (desktop, Start menu, taskbar) carry the flags ----------

export function windowsShortcutScript(exe, extensionDir, { remove = false } = {}) {
  const flags = withExtensionFlags([], extensionDir).join(" ").replace(/'/g, "''");
  const target = exe.replace(/'/g, "''");
  return [
    "$shell = New-Object -ComObject WScript.Shell",
    "$roots = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('CommonDesktopDirectory'), [Environment]::GetFolderPath('StartMenu'), [Environment]::GetFolderPath('CommonStartMenu'), \"$env:APPDATA\\Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar\")",
    `foreach ($lnk in Get-ChildItem -Path $roots -Filter *.lnk -Recurse -ErrorAction SilentlyContinue) { $s = $shell.CreateShortcut($lnk.FullName); if ($s.TargetPath -ne '${target}') { continue }; $a = ($s.Arguments -replace '--load-extension=("[^"]*"|\\S+)', '' -replace '--disable-features=${DISABLE_FEATURE}', '').Trim(); ${remove ? "$s.Arguments = $a" : `$s.Arguments = ("$a ${flags}").Trim()`}; $s.Save() }`,
  ].join("\n");
}

// ---------- restarting the browser, its tabs restored ----------

// Linux: the browser's main process (not its helpers), and the session it runs in (display, bus).
export async function linuxMainProcess(exe) {
  const real = await fs.realpath(exe).catch(() => exe);
  for (const pid of await fs.readdir("/proc").catch(() => [])) {
    if (!/^\d+$/.test(pid)) continue;
    const running = await fs.readlink(`/proc/${pid}/exe`).catch(() => "");
    if (running !== real) continue;
    // Helpers (renderers, zygotes) are children of the browser itself; some rewrite their command line.
    const parent = (await fs.readFile(`/proc/${pid}/stat`, "utf8").catch(() => "")).replace(/^.*\)\s+\S+\s+/, "").split(" ")[0];
    if (parent && (await fs.readlink(`/proc/${parent}/exe`).catch(() => "")) === real) continue;
    const args = (await fs.readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => "")).split("\0").filter(Boolean);
    if (args.some((arg) => arg.startsWith("--type="))) continue;
    const env = Object.fromEntries((await fs.readFile(`/proc/${pid}/environ`, "utf8").catch(() => "")).split("\0").filter(Boolean).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
    return { pid: Number(pid), args: args.slice(1), env };
  }
  return null;
}

const SESSION_ENV = ["DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR", "XDG_SESSION_TYPE", "XDG_CURRENT_DESKTOP", "HOME", "PATH", "LANG", "LANGUAGE", "LC_ALL"];

async function waitExit(pid, timeoutMs = EXIT_WAIT_MS) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try { process.kill(pid, 0); } catch { return true; }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

// Started outside Noyau's own service, with a memory cap: neither can take the other down.
async function startDetached(exe, args, env) {
  const unit = ["--user", "--collect", "--quiet", `--slice=${HEAVY_SLICE}`, ...heavyProperties("user-browser").flatMap((property) => ["-p", property])];
  const hasSystemd = hasScopes() && await succeeds("systemd-run", [...unit, "--wait", "true"], PROBE_TIMEOUT_MS);
  const [command, commandArgs] = hasSystemd
    ? ["systemd-run", [...unit, "-p", "OOMPolicy=continue", ...Object.entries(env).map(([key, value]) => `--setenv=${key}=${value}`), exe, ...args]]
    : [exe, args];
  const child = spawn(command, commandArgs, { detached: true, stdio: "ignore", env: { ...process.env, ...env } });
  child.on("error", () => {});
  child.unref();
}

export async function relaunch(browser, found, { profile, extensionDir, platform = process.platform } = {}) {
  if (platform === "linux") {
    const running = await linuxMainProcess(found.exe);
    const keep = running ? running.args.filter((arg) => !arg.startsWith("--profile-directory=") && !arg.startsWith("--restore-last-session") && !arg.startsWith("http")) : [];
    const sessionEnv = Object.fromEntries(SESSION_ENV.map((key) => [key, running?.env[key] ?? process.env[key]]).filter(([, value]) => value));
    if (!sessionEnv.DISPLAY && !sessionEnv.WAYLAND_DISPLAY) throw Object.assign(new Error(`${browser.name} could not be restarted: no desktop session was found. Open ${browser.name} from its menu entry.`), { statusCode: 409 });
    if (running) {
      process.kill(running.pid, "SIGTERM");
      if (!(await waitExit(running.pid))) throw Object.assign(new Error(`${browser.name} did not close. Close it and open it again from its menu entry.`), { statusCode: 409 });
    }
    const args = extensionDir ? withExtensionFlags(keep, extensionDir) : withoutExtensionFlags(keep);
    await startDetached(found.exe, [...args, ...(profile ? [`--profile-directory=${profile}`] : []), "--restore-last-session"], sessionEnv);
    return { restarted: true };
  }
  if (platform === "darwin") {
    await succeeds("osascript", ["-e", `quit app "${browser.darwin.app}"`], EXIT_WAIT_MS);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const args = extensionDir ? withExtensionFlags([], extensionDir) : [];
    await startDetached("open", ["-na", found.app, "--args", ...args, ...(profile ? [`--profile-directory=${profile}`] : []), "--restore-last-session"], {});
    return { restarted: true };
  }
  await succeeds("taskkill", ["/IM", path.win32.basename(found.exe)], EXIT_WAIT_MS);
  await new Promise((resolve) => setTimeout(resolve, 3000));
  await startDetached(found.exe, [...(extensionDir ? withExtensionFlags([], extensionDir) : []), ...(profile ? [`--profile-directory=${profile}`] : []), "--restore-last-session"], {});
  return { restarted: true };
}

// ---------- the installer ----------

export class BrowserInstaller {
  constructor({ pairing, lentTabs, apiTokens, serverOrigin, root = COPIES_ROOT, source = EXTENSION_SOURCE, platform = process.platform, home = os.homedir(), env = process.env, restart = relaunch, persist = null, audit = () => {} }) {
    Object.assign(this, { pairing, lentTabs, apiTokens, serverOrigin, root, source, platform, home, env, restart, audit });
    this.persist = persist || {
      add: (browser, found, dir) => (platform === "linux" ? linuxPersist(browser.linux, dir, { home })
        : platform === "darwin" ? macPersist(browser, found, dir, { home })
          : this.powershell(windowsShortcutScript(found.exe, dir))),
      remove: (browser, found) => (platform === "linux" ? linuxUnpersist(browser.linux, { home })
        : platform === "darwin" ? fs.rm(path.join(home, "Applications", `${browser.name} with Noyau.app`), { recursive: true, force: true })
          : this.powershell(windowsShortcutScript(found.exe, this.dirOf(browser.id), { remove: true }))),
    };
  }

  async powershell(script) {
    if (!await succeeds("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], 30_000)) throw new Error("The browser's shortcuts could not be updated.");
    return [];
  }

  dirOf(id) { return path.join(this.root, id); }
  installsFile() { return path.join(this.root, INSTALLS_FILE); }
  async installs() { return (await readJson(this.installsFile())) || {}; }
  async saveInstalls(installs) {
    await fs.mkdir(this.root, { recursive: true });
    await fs.writeFile(this.installsFile(), JSON.stringify(installs, null, 2), { mode: 0o600 });
  }

  async sourceVersion() { return (await readJson(path.join(this.source, "manifest.json")))?.version || null; }

  async detect() {
    const found = [];
    for (const browser of BROWSERS) {
      const where = await locate(browser, { platform: this.platform, home: this.home, env: this.env });
      if (where) found.push({ browser, where, profiles: await profilesOf(where.dataDir) });
    }
    return found;
  }

  // For Settings: each browser here, its profiles, and where Noyau for Chrome stands in it.
  async status(profileId) {
    const [installs, latest] = await Promise.all([this.installs(), this.sourceVersion()]);
    const tokens = new Map(this.pairing.list(profileId).filter((token) => !token.expired).map((token) => [token.id, token]));
    const browsers = [];
    for (const { browser, profiles } of await this.detect()) {
      const install = installs[browser.id] || null;
      const version = install ? (await readJson(path.join(this.dirOf(browser.id), "manifest.json")))?.version || null : null;
      const token = install && tokens.get(install.tokenId);
      // Only an extension that answered counts as installed; the key then no longer needs to wait in the copy's folder.
      const answered = Boolean(token?.lastUsedAt);
      if (answered) await fs.rm(path.join(this.dirOf(browser.id), PRESET_FILE), { force: true });
      browsers.push({
        id: browser.id, name: browser.name, profiles,
        installed: answered, pending: Boolean(install) && !answered, version, latest, profile: install?.profile || null,
        manual: Boolean(browser.manual), ...(browser.manual && install && !answered ? { folder: this.dirOf(browser.id) } : {}),
        connected: Boolean(token && this.lentTabs.tokenOnline(install.tokenId)),
        paired: Boolean(token),
      });
    }
    return browsers;
  }

  async install(profileId, id, { profile } = {}) {
    const detected = (await this.detect()).find((entry) => entry.browser.id === id);
    if (!detected) throw Object.assign(new Error("This browser is not installed on this computer."), { statusCode: 404 });
    const { browser, where, profiles } = detected;
    const chosen = profiles.find((entry) => entry.dir === profile)?.dir || profiles[0]?.dir || "Default";
    const dir = this.dirOf(browser.id);
    await syncExtensionCopy(dir, { source: this.source, create: true });
    const installs = await this.installs();
    const previous = installs[browser.id];
    // A fresh key for this browser, made by the user's own click: the extension reads it once and seals it.
    if (previous?.tokenId) await this.pairing.revoke(profileId, previous.tokenId).catch(() => false);
    const token = await this.apiTokens.createExtension(profileId, { name: `${browser.name} · ${os.hostname()}` });
    await fs.writeFile(path.join(dir, PRESET_FILE), JSON.stringify({ origin: this.serverOrigin, token: token.token, tokenId: token.id, name: `${browser.name} on ${os.hostname()}` }), { mode: 0o600 });
    // A launcher an earlier version left for a browser that ignores it goes away; nothing is restarted for nothing.
    if (browser.manual && previous?.launchers?.length) await this.persist.remove(browser, where);
    const launchers = browser.manual ? [] : await this.persist.add(browser, where, dir);
    installs[browser.id] = { profile: chosen, tokenId: token.id, installedAt: Date.now(), launchers };
    await this.saveInstalls(installs);
    this.audit("chrome-extension.installed", { profileId, browser: browser.id, tokenId: token.id });
    if (!browser.manual) await this.restart(browser, where, { profile: chosen, extensionDir: dir, platform: this.platform });
    // Not installed yet: only the extension's first answer says so (status).
    return { installed: false, pending: true, browser: browser.id, profile: chosen, ...(browser.manual ? { manual: true, folder: dir } : {}) };
  }

  // The files only: the extension reloads itself when it sees the new version.
  async update(id) {
    const installs = await this.installs();
    if (!installs[id]) throw Object.assign(new Error("Noyau for Chrome is not installed in this browser."), { statusCode: 404 });
    return syncExtensionCopy(this.dirOf(id), { source: this.source, create: true });
  }

  async remove(profileId, id) {
    const detected = (await this.detect()).find((entry) => entry.browser.id === id);
    const installs = await this.installs();
    const install = installs[id];
    if (!install) throw Object.assign(new Error("Noyau for Chrome is not installed in this browser."), { statusCode: 404 });
    if (detected && (!detected.browser.manual || install.launchers?.length)) await this.persist.remove(detected.browser, detected.where);
    if (install.tokenId) await this.pairing.revoke(profileId, install.tokenId).catch(() => false);
    delete installs[id];
    await this.saveInstalls(installs);
    this.audit("chrome-extension.removed", { profileId, browser: id });
    if (detected && !detected.browser.manual) await this.restart(detected.browser, detected.where, { profile: install.profile, extensionDir: null, platform: this.platform });
    await fs.rm(this.dirOf(id), { recursive: true, force: true });
    return { removed: true };
  }
}

// For a browser on another computer: the extension's shipped files, to load unpacked there.
export async function extensionZip(source = EXTENSION_SOURCE) {
  const files = {};
  async function add(dir, prefix) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await add(full, `${prefix}${entry.name}/`);
      else if (entry.isFile()) files[`noyau-for-chrome/${prefix}${entry.name}`] = new Uint8Array(await fs.readFile(full));
    }
  }
  files["noyau-for-chrome/manifest.json"] = new Uint8Array(await fs.readFile(path.join(source, "manifest.json")));
  for (const dir of ["icons", "src"]) await add(path.join(source, dir), `${dir}/`);
  return Buffer.from(zipSync(files, { level: 6 }));
}
