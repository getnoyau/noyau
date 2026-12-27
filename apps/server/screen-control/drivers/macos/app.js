// SPDX-License-Identifier: AGPL-3.0-only
// "Noyau Screen Helper.app": the helper as an application of its own, started by launchd, the only program that holds
// Screen Recording and Accessibility. The server and its agents never do: see docs/macos-screen-helper.md.
import crypto from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { HelperClient } from "./helper-client.js";

const execFileAsync = promisify(execFile);
const SOURCE_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const APP_NAME = "Noyau Screen Helper";
const EXECUTABLE = "NoyauScreenHelper";
const BUILD_TIMEOUT_MS = 240_000;
const CONNECT_TIMEOUT_MS = 10_000;
const RETRY_MS = 200;
const BOOTSTRAP_TRIES = 20;
// The panes of System Settings where the app is listed, as tccutil names them.
const GRANTS = ["ScreenCapture", "Accessibility", "ListenEvent"];
const NEEDS_TOOLS = "Install the Xcode command line tools (xcode-select --install) to build the screen helper.";

// A second identity (id, folder, grants) for trying a checkout on a Mac without touching the installed app: see
// scripts/macos-helper-test-build.mjs. It is built from the same source and serves the service only, like the other.
export const isTestHelper = (env = process.env) => env.NOYAU_MAC_HELPER_TEST === "1";

// A Mac offers screen control like any computer, behind the owner's master switch. NOYAU_MAC_SCREEN=0 takes it away (tests).
export const isMacScreenOff = (env = process.env) => env.NOYAU_MAC_SCREEN === "0";
// The helper needs macOS 14, which is Darwin 23.
export const isMacTooOld = (release = os.release()) => Number.parseInt(release, 10) < 23;

export function appPaths({ home = os.userInfo().homedir, isTest = false } = {}) {
  const id = isTest ? "app.noyau.screen-helper.test" : "app.noyau.screen-helper";
  const app = path.join(home, "Applications", `${APP_NAME}${isTest ? " Test" : ""}.app`);
  const directory = path.join(home, "Library/Application Support/Noyau", isTest ? "screen-helper-test" : "screen-helper");
  return { id, app, executable: path.join(app, "Contents/MacOS", EXECUTABLE), infoPlist: path.join(app, "Contents/Info.plist"), plist: path.join(home, "Library/LaunchAgents", `${id}.plist`), directory, socket: path.join(directory, "helper.sock"), state: path.join(directory, "state.json") };
}

export const sourceHash = () => crypto.createHash("sha256").update(fsSync.readFileSync(path.join(SOURCE_DIRECTORY, "helper.swift"))).digest("hex").slice(0, 12);

export const isInstalled = (options) => { const paths = appPaths(options); return fsSync.existsSync(paths.executable) && fsSync.existsSync(paths.plist); };

// The source the installed app was built from.
export function installedBuild(options) {
  try { return /<key>NoyauSourceHash<\/key>\s*<string>([^<]*)<\/string>/.exec(fsSync.readFileSync(appPaths(options).infoPlist, "utf8"))?.[1] || ""; } catch { return ""; }
}

const xml = (value) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const plistOf = (entries) => `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n${entries}\n</dict></plist>\n`;
const strings = (values) => Object.entries(values).map(([key, value]) => `<key>${key}</key><string>${xml(value)}</string>`).join("\n");

export const infoPlist = (id, hash) => plistOf(`${strings({ CFBundleIdentifier: id, CFBundleName: APP_NAME, CFBundleDisplayName: APP_NAME, CFBundleExecutable: EXECUTABLE, CFBundlePackageType: "APPL", CFBundleVersion: "1", LSMinimumSystemVersion: "14.0", NoyauSourceHash: hash })}\n<key>LSUIElement</key><true/>`);
// Started on demand (kickstart) and leaves by itself when idle: nothing runs with the grants while nobody needs the screen.
export const agentPlist = (paths) => plistOf(`${strings({ Label: paths.id, LimitLoadToSessionType: "Aqua", ProcessType: "Interactive" })}\n<key>ProgramArguments</key><array><string>${xml(paths.executable)}</string></array>`);

const domain = () => `gui/${os.userInfo().uid}`;

async function buildApp(folder, { id, run }) {
  const contents = path.join(folder, "Contents");
  await fs.mkdir(path.join(contents, "MacOS"), { recursive: true });
  await run("sh", [path.join(SOURCE_DIRECTORY, "build.sh"), path.join(contents, "MacOS", EXECUTABLE)], { timeout: BUILD_TIMEOUT_MS });
  await fs.writeFile(path.join(contents, "Info.plist"), infoPlist(id, sourceHash()));
  // Ad hoc: macOS ties the grants to this exact build. A Developer ID signature would keep them across updates.
  await run("/usr/bin/codesign", ["--force", "--sign", "-", "--identifier", id, folder]);
}

async function load(paths, run) {
  await run("/bin/launchctl", ["bootout", `${domain()}/${paths.id}`]).catch(() => {});
  // bootout returns before the old job is gone: bootstrap then fails for a moment.
  for (let attempt = 1; ; attempt += 1) {
    try { await run("/bin/launchctl", ["bootstrap", domain(), paths.plist]); return; } catch (error) {
      if (attempt >= BOOTSTRAP_TRIES) throw error;
      await new Promise((resolve) => { setTimeout(resolve, RETRY_MS); });
    }
  }
}

// An app built from the same source is kept as it is: building it again would lose its permissions.
export async function install({ home, isTest = false, run = execFileAsync, build = buildApp } = {}) {
  const paths = appPaths({ home, isTest });
  const isCurrent = isInstalled({ home, isTest }) && installedBuild({ home, isTest }) === sourceHash();
  if (!isCurrent) {
    await fs.mkdir(path.dirname(paths.app), { recursive: true });
    const staging = await fs.mkdtemp(path.join(path.dirname(paths.app), ".noyau-screen-helper-"));
    try {
      const folder = path.join(staging, path.basename(paths.app));
      await build(folder, { id: paths.id, isTest, run }).catch((error) => {
        throw new Error(/xcode|xcrun|ENOENT|command not found/i.test(`${error.stderr || ""}${error.message}`) ? NEEDS_TOOLS : `The screen helper did not build: ${String(error.stderr || error.message).split("\n").find((line) => /error/.test(line)) || error.message}`);
      });
      await run("/bin/launchctl", ["bootout", `${domain()}/${paths.id}`]).catch(() => {});
      await fs.rm(paths.app, { recursive: true, force: true });
      await fs.rename(folder, paths.app);
    } finally {
      await fs.rm(staging, { recursive: true, force: true });
    }
  }
  await fs.mkdir(paths.directory, { recursive: true, mode: 0o700 });
  await fs.mkdir(path.dirname(paths.plist), { recursive: true });
  await fs.writeFile(paths.plist, agentPlist(paths));
  await load(paths, run);
  return { isRebuilt: !isCurrent };
}

export async function remove({ home, isTest = false, run = execFileAsync } = {}) {
  const paths = appPaths({ home, isTest });
  const wasInstalled = fsSync.existsSync(paths.app) || fsSync.existsSync(paths.plist);
  await run("/bin/launchctl", ["bootout", `${domain()}/${paths.id}`]).catch(() => {});
  // While the app is still there: tccutil finds it by its id. It only takes back what was given to this app.
  if (wasInstalled) for (const grant of GRANTS) await run("/usr/bin/tccutil", ["reset", grant, paths.id]).catch(() => {});
  await Promise.all([paths.plist, paths.app, paths.directory].map((target) => fs.rm(target, { recursive: true, force: true })));
  return { removed: wasInstalled };
}

// A connection to the running app, which launchd starts when it does not run yet.
export async function connectHelper({ home, isTest = false, run = execFileAsync, onEvent, timeoutMs = CONNECT_TIMEOUT_MS } = {}) {
  const paths = appPaths({ home, isTest });
  const deadline = Date.now() + timeoutMs;
  let hasStarted = false;
  for (;;) {
    const client = new HelperClient({ socketPath: paths.socket, onEvent });
    let timer;
    try {
      const hello = await Promise.race([client.ready, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("The macOS screen helper did not answer.")), Math.max(RETRY_MS, deadline - Date.now())); })]);
      return { client, hello };
    } catch (error) {
      client.close();
      if (!["ENOENT", "ECONNREFUSED"].includes(error.code) || Date.now() >= deadline) throw error;
      if (!hasStarted) await run("/bin/launchctl", ["kickstart", `${domain()}/${paths.id}`]);
      hasStarted = true;
      await new Promise((resolve) => { setTimeout(resolve, RETRY_MS); });
    } finally {
      clearTimeout(timer);
    }
  }
}

const readState = async (paths) => { try { return JSON.parse(await fs.readFile(paths.state, "utf8")); } catch { return {}; } };

// The card asks for the status every few seconds while a permission is missing. Restarted each time, the app is held back
// by launchd (ten seconds between two starts) and reads as unreachable.
const RESTART_EVERY_MS = 20_000;
const restartedAt = new Map();

// -> { installed, outdated, permissions, problem, lostAfterUpdate }. problem: "" | "refused" | "unreachable".
export async function status({ home, isTest = false, run = execFileAsync, connect = connectHelper } = {}) {
  if (!isInstalled({ home, isTest })) return { installed: false, outdated: false, permissions: null, problem: "", lostAfterUpdate: false };
  const paths = appPaths({ home, isTest });
  const build = installedBuild({ home, isTest });
  const report = { installed: true, outdated: build !== sourceHash(), permissions: null, problem: "", lostAfterUpdate: false };
  let client = null;
  const ask = async () => {
    ({ client } = await connect({ home, isTest, run }));
    return (await client.request("permissions")).result;
  };
  try {
    let answer = await ask();
    // macOS tells a running program late that Screen Recording was given: while a permission is missing (nothing can then
    // be using the screen), the app is started again before it is believed.
    if ((!answer.accessibility || !answer.screen) && Date.now() - (restartedAt.get(paths.socket) || 0) >= RESTART_EVERY_MS) {
      restartedAt.set(paths.socket, Date.now());
      client.close();
      await run("/bin/launchctl", ["kickstart", "-k", `${domain()}/${paths.id}`]);
      answer = await ask();
    }
    const { accessibility, screen, input } = answer;
    report.permissions = { accessibility, screen, input };
    const state = await readState(paths);
    if (accessibility && screen) await fs.writeFile(paths.state, JSON.stringify({ grantedBuild: build }), { mode: 0o600 });
    else report.lostAfterUpdate = Boolean(state.grantedBuild) && state.grantedBuild !== build;
  } catch (error) {
    report.problem = error.code === "refused" ? "refused" : "unreachable";
  } finally {
    client?.close();
  }
  return report;
}

// The pane of System Settings of each permission.
const PANES = { accessibility: "Privacy_Accessibility", screen: "Privacy_ScreenCapture", input: "Privacy_ListenEvent" };

// Asks macOS for the permissions, which lists the app in System Settings: only on the owner's click.
export async function requestPermissions({ home, isTest = false, run = execFileAsync, connect = connectHelper } = {}) {
  const { client } = await connect({ home, isTest, run });
  try { await client.request("requestPermissions"); } finally { client.close(); }
}

// Opens the very pane of one permission. The request first only lists the app there: no dialog is waited for or relied on.
export async function openPane({ grant, home, isTest = false, run = execFileAsync, connect = connectHelper } = {}) {
  if (!Object.hasOwn(PANES, grant)) throw Object.assign(new Error("Name the permission: accessibility, screen or input."), { statusCode: 400 });
  await requestPermissions({ home, isTest, run, connect }).catch(() => {});
  await run("/usr/bin/open", [`x-apple.systempreferences:com.apple.preference.security?${PANES[grant]}`]);
}

// Shows the app in Finder, to drag it into a list that does not have it.
export async function reveal({ home, isTest = false, run = execFileAsync } = {}) {
  await run("/usr/bin/open", ["-R", appPaths({ home, isTest }).app]);
}

// What the server offers its owner on a Mac.
export function screenHelperApp({ platform = process.platform, env = process.env, release = os.release() } = {}) {
  if (platform !== "darwin" || isMacScreenOff(env) || isMacTooOld(release)) return null;
  const isTest = isTestHelper(env);
  return { status: () => status({ isTest }), install: () => install({ isTest }), remove: () => remove({ isTest }), openPane: (grant) => openPane({ grant, isTest }), reveal: () => reveal({ isTest }) };
}
