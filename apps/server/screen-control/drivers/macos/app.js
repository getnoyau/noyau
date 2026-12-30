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
import { serviceState, startUpgrade, upgradeStatus } from "../../../platform/service-upgrade.js";
import { releaseSource, unpackSigned, hasSignedBuild } from "./signed.js";

const execFileAsync = promisify(execFile);
const SOURCE_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const APP_NAME = "Noyau Screen Helper";
// Not part of sourceHash: an installed app keeps its build, as a new signature would take its permissions back.
const ICON = "Noyau.icns";
const EXECUTABLE = "NoyauScreenHelper";
const BUILD_TIMEOUT_MS = 240_000;
const CONNECT_TIMEOUT_MS = 10_000;
const RETRY_MS = 200;
const BOOTSTRAP_TRIES = 20;
// The panes of System Settings where the app is listed, as tccutil names them.
const GRANTS = { screen: "ScreenCapture", accessibility: "Accessibility", input: "ListenEvent" };
// macOS ties an entry to one build: left by an earlier one, its switch shows on and gives nothing. Removing it is all
// tccutil can do, and only for this application.
const forget = (grant, id, run) => run("/usr/bin/tccutil", ["reset", GRANTS[grant], id]).catch(() => {});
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

// The public export puts this line above the source. It is hashed whether the file holds it or not, so both trees name the
// same helper, by the value the builds released from the public tree already carry.
const LICENCE_LINE = Buffer.from("// SPDX-License-Identifier: AGPL-3.0-only\n");
export function helperHash(source) {
  const bytes = Buffer.from(source);
  const published = bytes.subarray(0, LICENCE_LINE.length).equals(LICENCE_LINE) ? bytes : Buffer.concat([LICENCE_LINE, bytes]);
  return crypto.createHash("sha256").update(published).digest("hex").slice(0, 12);
}

export const sourceHash = () => helperHash(fsSync.readFileSync(path.join(SOURCE_DIRECTORY, "helper.swift")));

export const isInstalled = (options) => { const paths = appPaths(options); return fsSync.existsSync(paths.executable) && fsSync.existsSync(paths.plist); };

// The source the installed app was built from.
export function installedBuild(options) {
  try { return /<key>NoyauSourceHash<\/key>\s*<string>([^<]*)<\/string>/.exec(fsSync.readFileSync(appPaths(options).infoPlist, "utf8"))?.[1] || ""; } catch { return ""; }
}

const xml = (value) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const plistOf = (entries) => `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n${entries}\n</dict></plist>\n`;
const strings = (values) => Object.entries(values).map(([key, value]) => `<key>${key}</key><string>${xml(value)}</string>`).join("\n");

export const infoPlist = (id, hash) => plistOf(`${strings({ CFBundleIdentifier: id, CFBundleName: APP_NAME, CFBundleDisplayName: APP_NAME, CFBundleExecutable: EXECUTABLE, CFBundlePackageType: "APPL", CFBundleShortVersionString: "1.0", CFBundleVersion: "1", LSMinimumSystemVersion: "14.0", CFBundleIconFile: ICON, NoyauSourceHash: hash })}\n<key>LSUIElement</key><true/>`);
// Started on demand (kickstart) and leaves by itself when idle: nothing runs with the grants while nobody needs the screen.
export const agentPlist = (paths) => plistOf(`${strings({ Label: paths.id, LimitLoadToSessionType: "Aqua", ProcessType: "Interactive" })}\n<key>ProgramArguments</key><array><string>${xml(paths.executable)}</string></array>`);

const domain = () => `gui/${os.userInfo().uid}`;

async function buildApp(folder, { id, run }) {
  const contents = path.join(folder, "Contents");
  await fs.mkdir(path.join(contents, "MacOS"), { recursive: true });
  await run("sh", [path.join(SOURCE_DIRECTORY, "build.sh"), path.join(contents, "MacOS", EXECUTABLE)], { timeout: BUILD_TIMEOUT_MS });
  await fs.writeFile(path.join(contents, "Info.plist"), infoPlist(id, sourceHash()));
  await fs.mkdir(path.join(contents, "Resources"), { recursive: true });
  await fs.copyFile(path.join(SOURCE_DIRECTORY, ICON), path.join(contents, "Resources", ICON));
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
// release: where the signed build of this version is found (signed.js); null builds here, as the test identity always does.
// toSigned: the owner asked to move an app built here to the signed one, which costs its permissions once.
const failure = (message, publicCode, statusCode = 500) => Object.assign(new Error(message), { publicCode, statusCode });

export async function install({ home, isTest = false, run = execFileAsync, build = buildApp, onStage = () => {}, release = null, toSigned = false } = {}) {
  const paths = appPaths({ home, isTest });
  const signedMarker = signedMarkerOf(paths);
  const isMoving = toSigned && !fsSync.existsSync(signedMarker);
  const isCurrent = !isMoving && isInstalled({ home, isTest }) && installedBuild({ home, isTest }) === sourceHash();
  let isSigned = false;
  if (!isCurrent) {
    const source = isTest ? null : release;
    const wasSigned = fsSync.existsSync(signedMarker) && isInstalled({ home, isTest });
    if (source) onStage("downloading");
    const archive = source ? await source.fetch(paths.directory) : null;
    // A local build in the place of a signed one would lose the permissions without saying so.
    if (!archive && (isMoving || wasSigned)) throw failure("No signed build of the screen helper can be had for this Noyau. The installed one is kept, with its permissions.", "screen-helper-no-signed-build", 409);
    await fs.mkdir(path.dirname(paths.app), { recursive: true });
    const staging = await fs.mkdtemp(path.join(path.dirname(paths.app), ".noyau-screen-helper-"));
    try {
      let folder = path.join(staging, path.basename(paths.app));
      if (archive) {
        folder = await unpackSigned({ archive, teamId: source.teamId, into: staging, appName: path.basename(paths.app), sourceHash: sourceHash(), run }).catch(async (error) => {
          // Downloaded again next time: a broken download must not stay.
          await fs.rm(archive, { force: true });
          throw Object.assign(error, { publicCode: "screen-helper-signed-refused", statusCode: 409 });
        });
      } else {
        onStage("building");
        await build(folder, { id: paths.id, isTest, run }).catch((error) => {
          if (/xcode|xcrun|ENOENT|command not found/i.test(`${error.stderr || ""}${error.message}`)) throw failure(NEEDS_TOOLS, "screen-helper-needs-tools");
          throw failure(`The screen helper did not build: ${String(error.stderr || error.message).split("\n").find((line) => /error/.test(line)) || error.message}`, "screen-helper-build-failed");
        });
      }
      await run("/bin/launchctl", ["bootout", `${domain()}/${paths.id}`]).catch(() => {});
      await fs.rm(paths.app, { recursive: true, force: true });
      await fs.rename(folder, paths.app);
      isSigned = Boolean(archive);
      // A signed build in the place of a signed one keeps its permissions. Any other change of identity leaves entries whose
      // switch shows on and gives nothing.
      if (!(isSigned && wasSigned)) for (const grant of Object.keys(GRANTS)) await forget(grant, paths.id, run);
    } finally {
      await fs.rm(staging, { recursive: true, force: true });
    }
  }
  onStage("starting");
  await fs.mkdir(paths.directory, { recursive: true, mode: 0o700 });
  if (isSigned) await fs.writeFile(signedMarker, "{}", { mode: 0o600 });
  else if (!isCurrent) await fs.rm(signedMarker, { force: true });
  await fs.mkdir(path.dirname(paths.plist), { recursive: true });
  await fs.writeFile(paths.plist, agentPlist(paths));
  await load(paths, run);
  return { isRebuilt: !isCurrent, ...(isSigned ? { isSigned } : {}) };
}

const signedMarkerOf = (paths) => path.join(paths.directory, "signed.json");

export async function remove({ home, isTest = false, run = execFileAsync } = {}) {
  const paths = appPaths({ home, isTest });
  const wasInstalled = fsSync.existsSync(paths.app) || fsSync.existsSync(paths.plist);
  await run("/bin/launchctl", ["bootout", `${domain()}/${paths.id}`]).catch(() => {});
  // While the app is still there: tccutil finds it by its id. It only takes back what was given to this app.
  if (wasInstalled) for (const grant of Object.keys(GRANTS)) await forget(grant, paths.id, run);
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

// macOS tells a running program late that Screen Recording was given: while a permission is missing (nothing can then be
// using the screen), the app is started again before it is believed. Not on every look: restarted each time, launchd holds it
// back (ten seconds between two starts) and it reads as unreachable.
const RESTART_EVERY_MS = 20_000;
const restartedAt = new Map();

// -> whether it was restarted.
export async function restartHelper({ home, isTest = false, run = execFileAsync, isForced = false } = {}) {
  const paths = appPaths({ home, isTest });
  if (!isForced && Date.now() - (restartedAt.get(paths.socket) || 0) < RESTART_EVERY_MS) return false;
  restartedAt.set(paths.socket, Date.now());
  await run("/bin/launchctl", ["kickstart", "-k", `${domain()}/${paths.id}`]);
  return true;
}

// -> { installed, outdated, permissions, problem, lostAfterUpdate }. problem: "" | "refused" | "unreachable".
export async function status({ home, isTest = false, run = execFileAsync, connect = connectHelper, release = null } = {}) {
  if (!isInstalled({ home, isTest })) return { installed: false, outdated: false, permissions: null, problem: "", lostAfterUpdate: false };
  const paths = appPaths({ home, isTest });
  const build = installedBuild({ home, isTest });
  const report = { installed: true, outdated: build !== sourceHash(), permissions: null, problem: "", lostAfterUpdate: false };
  // Offered, never done by itself: an app built here, of this very source, that the release can replace by a signed one.
  const isSigned = fsSync.existsSync(signedMarkerOf(paths));
  if (isSigned) report.signed = true;
  if (!isTest && release && !report.outdated && !isSigned) {
    const archive = release.cached(paths.directory);
    // Not waited for: the next look has it.
    if (!archive) void release.fetch(paths.directory);
    else if (await hasSignedBuild({ archive, teamId: release.teamId, appName: path.basename(paths.app), sourceHash: sourceHash(), run })) report.signedOffer = true;
  }
  let client = null;
  const ask = async () => {
    ({ client } = await connect({ home, isTest, run }));
    return (await client.request("permissions")).result;
  };
  try {
    let answer = await ask();
    if (!answer.accessibility || !answer.screen) {
      client.close();
      await restartHelper({ home, isTest, run });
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

// The real check at the end of the set-up: a picture is taken and thrown away.
export async function checkCapture({ home, isTest = false, run = execFileAsync, connect = connectHelper } = {}) {
  let client = null;
  try {
    ({ client } = await connect({ home, isTest, run }));
    const { result, bytes } = await client.request("capture", {});
    if (!(result?.widthPx > 0 && bytes?.length > 0)) throw new Error("The picture is empty.");
    return { ok: true };
  } catch (error) {
    throw failure(`The screen could not be captured: ${error.message}`, "screen-helper-capture-failed", 409);
  } finally {
    client?.close();
  }
}

// The pane of System Settings of each permission.
const PANES = { accessibility: "Privacy_Accessibility", screen: "Privacy_ScreenCapture", input: "Privacy_ListenEvent" };

// Asks macOS for the permissions, which lists the app in System Settings: only on the owner's click.
export async function requestPermissions({ home, isTest = false, run = execFileAsync, connect = connectHelper } = {}) {
  const { client } = await connect({ home, isTest, run });
  try { await client.request("requestPermissions"); } finally { client.close(); }
}

// Still refused by an app just started: the entry, if any, is off or from an earlier build. -> whether it is given.
async function forgetRefused({ grant, home, isTest, run, connect }) {
  await restartHelper({ home, isTest, run, isForced: true });
  const { client } = await connect({ home, isTest, run });
  try {
    if ((await client.request("permissions")).result[grant]) return true;
  } finally {
    client.close();
  }
  await forget(grant, appPaths({ home, isTest }).id, run);
  return false;
}

// Has macOS ask for one permission and opens its very pane. The request lists the app there: no dialog is relied on.
export async function openPane({ grant, home, isTest = false, run = execFileAsync, connect = connectHelper } = {}) {
  if (!Object.hasOwn(PANES, grant)) throw Object.assign(new Error("Name the permission: accessibility, screen or input."), { statusCode: 400 });
  if (await forgetRefused({ grant, home, isTest, run, connect }).catch(() => false)) return { granted: true };
  await requestPermissions({ home, isTest, run, connect }).catch(() => {});
  await run("/usr/bin/open", [`x-apple.systempreferences:com.apple.preference.security?${PANES[grant]}`]);
  return { granted: false };
}

// Shows the app in Finder, to drag it into a list that does not have it.
export async function reveal({ home, isTest = false, run = execFileAsync } = {}) {
  await run("/usr/bin/open", ["-R", appPaths({ home, isTest }).app]);
}

// The one thing still missing before an agent can use the screen, in the order a person gives them. null: ready.
export function helperNeed(report) {
  if (report.service?.reason) return "service";
  if (!report.installed || report.problem || report.job?.state === "running") return "helper";
  if (!report.permissions?.screen) return "screen-recording";
  return report.permissions.accessibility ? null : "accessibility";
}

// How long an answer is believed: asking starts the helper.
const BELIEVED_MS = { missing: 3000, ready: 60_000 };

// What the server offers its owner on a Mac. service: the running server's own, to repair a service made before the helper.
export function screenHelperApp({ platform = process.platform, env = process.env, release = os.release(), service = null, actions = { status, install, remove, openPane, reveal, checkCapture }, signed = releaseSource(), checkService = serviceState, repairService = startUpgrade, readUpgrade = upgradeStatus, now = Date.now } = {}) {
  if (platform !== "darwin" || isMacScreenOff(env) || isMacTooOld(release)) return null;
  const isTest = isTestHelper(env);
  // The last install or removal, kept so that a page left and opened again still says where it stands.
  let job = null;
  async function track(action, work) {
    if (job?.state === "running") throw failure("The screen helper is being installed or removed already.", "screen-helper-busy", 409);
    job = { action, state: "running", stage: action === "install" ? "starting" : "removing", code: "" };
    const current = job;
    try {
      const result = await work((stage) => { current.stage = stage; });
      current.state = "done";
      return result;
    } catch (error) {
      error.publicCode ||= `screen-helper-${action}-failed`;
      Object.assign(current, { state: "failed", code: error.publicCode });
      throw error;
    }
  }
  const serviceReport = async () => {
    if (!service) return { reason: "", why: "", canRepair: false, upgrade: null };
    const { reason, why, canRepair } = await checkService();
    return { reason, why, canRepair, upgrade: await readUpgrade(service.dataDir) };
  };
  let seen = { need: null, at: -Infinity };
  async function read() {
    // While it is being replaced there is nothing to ask it.
    const report = job?.state === "running" ? { installed: isInstalled({ isTest }), outdated: false, permissions: null, problem: "", lostAfterUpdate: false } : await actions.status({ isTest, release: signed });
    const full = { ...report, job, service: await serviceReport() };
    seen = { need: helperNeed(full), at: now() };
    return full;
  }
  let reading = null;
  return {
    status: read,
    // isFresh: an agent is about to use the screen, or waits for it.
    async need({ isFresh = false } = {}) {
      if (now() - seen.at >= (isFresh || seen.need ? BELIEVED_MS.missing : BELIEVED_MS.ready)) {
        reading ||= read().catch(() => {}).finally(() => { reading = null; });
        await reading;
      }
      return seen.need;
    },
    // Without waiting: what was last seen, asked again behind. For pages read often.
    seen() {
      void this.need().catch(() => {});
      return seen.at === -Infinity ? undefined : seen.need;
    },
    isInstalled: () => isInstalled({ isTest }),
    install: (options) => track("install", (onStage) => actions.install({ isTest, onStage, release: signed, toSigned: options?.toSigned === true })),
    remove: () => track("remove", () => actions.remove({ isTest })),
    openPane: (grant) => actions.openPane({ grant, isTest }),
    reveal: () => actions.reveal({ isTest }),
    check: () => actions.checkCapture({ isTest }),
    async repairService() {
      const state = service && await checkService();
      if (!state?.canRepair) throw failure("This Noyau service cannot be updated from here.", "screen-service-unrepairable", 409);
      await repairService({ ...service });
    },
  };
}
