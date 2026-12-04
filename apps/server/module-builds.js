// SPDX-License-Identifier: AGPL-3.0-only
import { publicError } from "./http-error.js";
// Device builds of a module: local Android builds (npm + Gradle), builds delegated to a project agent,
// the delivered APK/IPA files kept in .noyau/builds/<module>, and the ADB install once a build lands.
import crypto from "node:crypto";
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isInside } from "./platform/path-inside.js";
import { swallow } from "./observability.js";

const BUILD_PLATFORMS = new Set(["android", "ios"]);
const BUILD_RUNNING_STATES = new Set(["queued", "building", "installing"]);
const ANDROID_VARIANTS = new Set(["debug", "release"]);
const ADB_SERIAL_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,99}$/;
const NPM_SCRIPT_PATTERN = /^[a-zA-Z0-9:_-]{1,80}$/;
const BUNDLE_ID_PATTERN = /^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/;
// Number of builds kept per platform; older ones and duplicates of the same source are deleted.
const KEPT_BUILDS_PER_PLATFORM = 3;
const ADB_TIMEOUT_MS = 15_000;
const ADB_INSTALL_TIMEOUT_MS = 5 * 60_000;
const DEFAULT_INSTRUCTIONS = "Build an installable version of the app (signed APK for Android, IPA for iOS).";

function cleanText(value, fallback, limit) {
  return String(value || fallback).trim().slice(0, limit);
}

function isPackage(name) {
  const lower = name.toLowerCase();
  return lower.endsWith(".apk") || lower.endsWith(".ipa");
}

function now() {
  return new Date().toISOString();
}

function buildPlatforms(value) {
  if (Array.isArray(value.platforms)) {
    const platforms = value.platforms.map((item) => String(item).toLowerCase()).filter((item) => BUILD_PLATFORMS.has(item));
    return platforms.length ? platforms : ["android", "ios"];
  }
  if (!value.platform) return ["android", "ios"];
  const platform = String(value.platform).toLowerCase();
  if (BUILD_PLATFORMS.has(platform)) return [platform];
  return ["android", "ios"];
}

function androidConfig(value, projectRoot) {
  if (!value?.workingDirectory) return null;
  const workingDirectory = path.resolve(projectRoot, String(value.workingDirectory));
  const variant = String(value.variant || "debug").toLowerCase();
  const syncScript = cleanText(value.syncScript, "android:sync", 80);
  const buildScript = value.buildScript ? cleanText(value.buildScript, "", 80) : null;
  const isValid = isInside(projectRoot, workingDirectory)
    && ANDROID_VARIANTS.has(variant)
    && NPM_SCRIPT_PATTERN.test(syncScript)
    && (!buildScript || NPM_SCRIPT_PATTERN.test(buildScript));
  if (!isValid) throw publicError("invalid-local-android-build", "Invalid local Android build.");
  return { workingDirectory, variant, syncScript, buildScript };
}

function iosConfig(value) {
  if (!value?.bundleId) return null;
  const bundleId = cleanText(value.bundleId, "", 180);
  if (!BUNDLE_ID_PATTERN.test(bundleId)) throw publicError("invalid-ios-bundle-id", "Invalid iOS Bundle ID.");
  return {
    bundleId,
    bundleVersion: cleanText(value.bundleVersion, "1.0", 40),
    title: cleanText(value.title, "Application", 80),
  };
}

// The "deviceBuild" block of a module manifest, validated.
export function deviceBuildConfig(value, moduleId, projectRoot) {
  if (!value) return null;
  const adbSerial = value.adbSerial ? String(value.adbSerial).trim() : null;
  if (adbSerial && !ADB_SERIAL_PATTERN.test(adbSerial)) throw publicError("invalid-adb-device-build", "Invalid ADB device build.");
  return {
    platforms: buildPlatforms(value),
    instructions: cleanText(value.instructions, DEFAULT_INSTRUCTIONS, 2000),
    adbSerial,
    android: androidConfig(value.android, projectRoot),
    ios: iosConfig(value.ios),
    outputDirectory: path.join(projectRoot, ".noyau", "builds", moduleId),
  };
}

export function parseAdbDevices(output) {
  const devices = [];
  for (const line of String(output || "").split("\n").slice(1)) {
    const [serial, state] = line.trim().split(/\s+/);
    if (serial && state === "device") devices.push({ serial, network: serial.includes(":") });
  }
  return devices;
}

// Writes through a fresh temporary name then renames over the target: a link left at the target is replaced, never followed.
async function replaceFile(target, write) {
  const tmpFile = path.join(path.dirname(target), `.${path.basename(target)}.${crypto.randomBytes(4).toString("hex")}.tmp`);
  try {
    await write(tmpFile);
    await fs.rename(tmpFile, target);
  } catch (error) {
    await fs.rm(tmpFile, { force: true });
    throw error;
  }
}

async function firstFile(candidates) {
  for (const candidate of candidates) {
    const stat = await fs.stat(candidate).catch(() => null);
    if (stat?.isFile()) return candidate;
  }
  return null;
}

async function isFile(file) {
  const stat = await fs.stat(file).catch(() => null);
  return Boolean(stat?.isFile());
}

async function readVersion(file) {
  try {
    const json = JSON.parse(await fs.readFile(file, "utf8"));
    if (json.version) return `v${String(json.version).replace(/^v/, "")}`;
  } catch { /* no such file, or not JSON */ }
  return null;
}

// Version of the app in a folder: package.json first, then version.json.
async function currentVersion(dir) {
  return await readVersion(path.join(dir, "package.json")) || await readVersion(path.join(dir, "version.json"));
}

async function artifactMeta(file) {
  let handle = null;
  try {
    // A planted link must not make the server read (and show) a file outside the project.
    handle = await fs.open(`${file}.meta.json`, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
    return JSON.parse(await handle.readFile("utf8"));
  } catch {
    return {};
  } finally {
    await handle?.close();
  }
}

async function saveArtifactMeta(file, meta) {
  try {
    await replaceFile(`${file}.meta.json`, (tmpFile) => fs.writeFile(tmpFile, JSON.stringify(meta, null, 2), { encoding: "utf8", flag: "wx", mode: 0o600 }));
  } catch (error) {
    swallow("module.artifact.meta")(error);
  }
}

// Newest APK produced by Gradle for the configured variant.
async function androidArtifact(config) {
  const variantDir = path.join(config.workingDirectory, "android", "app", "build", "outputs", "apk", config.variant);
  const entries = await fs.readdir(variantDir, { withFileTypes: true }).catch(() => []);
  let newest = null;
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".apk")) continue;
    const file = path.join(variantDir, entry.name);
    const stat = await fs.stat(file);
    if (!newest || stat.mtimeMs > newest.stat.mtimeMs) newest = { file, stat };
  }
  return newest;
}

// Packages left in the web export would be bundled into the next APK.
async function removePackagedBuildArtifacts(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) await removePackagedBuildArtifacts(target);
    else if (entry.isFile() && /\.(?:apk|ipa)$/i.test(entry.name)) await fs.unlink(target);
  }
}

function dedupeKey(artifact) {
  if (artifact.commit) return `commit-${artifact.commit}`;
  if (artifact.revision) return `revision-${artifact.revision}`;
  if (artifact.version) return `version-${artifact.version}`;
  return null;
}

// Splits one platform's builds (newest first) into those kept and those to delete.
function pruneBuilds(artifacts, platform, toDelete) {
  const seen = new Set();
  const kept = [];
  for (const artifact of artifacts) {
    if (artifact.platform !== platform) continue;
    const key = dedupeKey(artifact);
    if (key && seen.has(key)) {
      toDelete.push(artifact);
      continue;
    }
    if (key) seen.add(key);
    kept.push(artifact);
  }
  toDelete.push(...kept.slice(KEPT_BUILDS_PER_PLATFORM));
  return kept.slice(0, KEPT_BUILDS_PER_PLATFORM);
}

function buildPrompt(module, targetPlatform) {
  const kind = targetPlatform === "ios" ? "IPA" : "APK";
  const install = targetPlatform === "android"
    ? "Noyau will attempt the ADB installation afterwards. Do not run adb install."
    : "The IPA will not be offered via a link. Prepare a signed build and install it on the device if the project configuration allows it.";
  return [
    `Noyau request: build the latest installable ${kind} for project “${module.name}”.`,
    `Work in ${module.workingDirectory}.`,
    `Module instructions: ${module.deviceBuild.instructions}`,
    `Copy the final artifact to ${module.deviceBuild.outputDirectory} with a unique filename ending in .${kind.toLowerCase()}.`,
    "This directory is only for delivery copies. Keep the original build outputs. Do not delete any versions here: Noyau keeps the three most recent versions for each platform.",
    install,
    "Finish the build and copy before your final reply. If it fails, report the exact error in your session.",
  ].join("\n");
}

// Folders where a build may have been left by hand or by a previous tool.
function searchPaths(workingDirectory) {
  return [
    workingDirectory,
    path.join(workingDirectory, "android", "app", "build", "outputs", "apk", "release"),
    path.join(workingDirectory, "android", "app", "build", "outputs", "apk", "debug"),
    path.join(workingDirectory, "build", "outputs", "apk", "release"),
    path.join(workingDirectory, "build", "outputs", "ipa"),
    path.join(workingDirectory, "dist"),
    path.join(workingDirectory, "ios", "build"),
  ];
}

export class DeviceBuilds {
  // `modules` is the ModuleService: it owns the store, get() and assertBound().
  constructor({ modules, run, homeDir, onBuildComplete, listProjectAgents, submitAgent, findAdb, findNpm, findJavaHome, sleep, pollIntervalMs, timeoutMs }) {
    this.modules = modules;
    this.run = run;
    this.homeDir = homeDir;
    this.onBuildComplete = onBuildComplete;
    this.listProjectAgents = listProjectAgents;
    this.submitAgent = submitAgent;
    this.findAdb = findAdb || (() => this.defaultAdbPath());
    this.findNpm = findNpm || (() => this.defaultNpmPath());
    this.findJavaHome = findJavaHome || (() => this.defaultJavaHome());
    this.sleep = sleep;
    this.pollIntervalMs = pollIntervalMs;
    this.timeoutMs = timeoutMs;
    // Builds in progress, by module id: one at a time per module.
    this.monitors = new Map();
  }

  defaultAdbPath() {
    return firstFile([
      "/usr/bin/adb",
      "/usr/local/bin/adb",
      "/bin/adb",
      path.join(this.homeDir, "Android", "Sdk", "platform-tools", "adb"),
      path.join(this.homeDir, "Library", "Android", "sdk", "platform-tools", "adb"),
    ]);
  }

  // Newest nvm Node first: the system npm is often too old for the app's scripts.
  async defaultNpmPath() {
    const nvmRoot = path.join(this.homeDir, ".nvm", "versions", "node");
    const nvmVersions = await fs.readdir(nvmRoot, { withFileTypes: true }).catch(() => []);
    const majorOf = (entry) => Number.parseInt(entry.name.slice(1), 10);
    const nvmNpm = nvmVersions
      .filter((entry) => entry.isDirectory() && /^v\d+/.test(entry.name))
      .sort((left, right) => majorOf(right) - majorOf(left))
      .map((entry) => path.join(nvmRoot, entry.name, "bin", "npm"));
    return firstFile([
      ...nvmNpm,
      path.join(path.dirname(process.execPath), "npm"),
      "/usr/bin/npm",
      "/usr/local/bin/npm",
    ]);
  }

  async defaultJavaHome() {
    const candidates = [
      process.env.JAVA_HOME,
      path.join(this.homeDir, ".local", "share", "noyau", "jdk-21-home"),
      "/usr/lib/jvm/java-21-openjdk-amd64",
    ];
    for (const candidate of candidates) {
      if (candidate && await isFile(path.join(candidate, "bin", "javac"))) return candidate;
    }
    return null;
  }

  async currentCommit(dir) {
    try {
      const { stdout } = await this.run("/usr/bin/git", ["-C", dir, "rev-parse", "--short", "HEAD"], { timeout: 5000 });
      return stdout.trim() || null;
    } catch {
      return null;
    }
  }

  // Commit plus a hash of the uncommitted changes: two builds of the same dirty tree get the same revision.
  async sourceState(dir) {
    const commit = await this.currentCommit(dir);
    try {
      const { stdout = "" } = await this.run("/usr/bin/git", ["-C", dir, "status", "--porcelain=v1", "-z", "--untracked-files=no"], { timeout: 10_000 });
      if (!stdout) return { commit, revision: commit, dirty: false };
      const details = [];
      for (const record of String(stdout).split("\0")) {
        if (!record) continue;
        const stat = await fs.stat(path.join(dir, record.slice(3))).catch(() => null);
        details.push(`${record}:${stat?.size || 0}:${stat?.mtimeMs || 0}`);
      }
      const dirtyHash = crypto.createHash("sha256").update(details.sort().join("\n")).digest("hex").slice(0, 10);
      return { commit, revision: `${commit || "worktree"}-dirty-${dirtyHash}`, dirty: true };
    } catch {
      return { commit, revision: commit, dirty: false };
    }
  }

  /**
   * The builds folder sits in the project, where members and their agents write; the server writes into it as itself.
   * Refused when a link (on .noyau, builds or the module folder) sends it elsewhere.
   */
  async buildsDirectory(module, { create = false } = {}) {
    const directory = module.deviceBuild.outputDirectory;
    if (create) await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const root = path.resolve(directory, "..", "..", "..");
    let real;
    try {
      real = await Promise.all([fs.realpath(root), fs.realpath(directory)]);
    } catch (error) {
      if (error.code === "ENOENT" && !create) return null;
      throw error;
    }
    if (real[1] !== path.join(real[0], path.relative(root, directory))) {
      throw publicError("build-directory-symlink", "The build directory links to another location. Remove the link from .noyau/builds.", 409);
    }
    return directory;
  }

  async storeArtifact(module, source, name) {
    const target = path.join(await this.buildsDirectory(module, { create: true }), name);
    await replaceFile(target, (tmpFile) => fs.copyFile(source, tmpFile, fsConstants.COPYFILE_EXCL));
    return target;
  }

  // Every APK/IPA of the builds folder, newest first.
  async artifactEntries(module) {
    const directory = await this.buildsDirectory(module);
    const entries = directory ? await fs.readdir(directory, { withFileTypes: true }).catch(() => []) : [];
    const packages = entries.filter((entry) => entry.isFile() && isPackage(entry.name));
    const artifacts = await Promise.all(packages.map(async (entry) => {
      const file = path.join(directory, entry.name);
      const stat = await fs.stat(file);
      const meta = await artifactMeta(file);
      return {
        id: entry.name,
        name: entry.name,
        file,
        size: stat.size,
        createdAt: meta.createdAt || stat.mtime.toISOString(),
        modifiedAtMs: stat.mtimeMs,
        version: meta.version || null,
        commit: meta.commit || null,
        revision: meta.revision || null,
        platform: entry.name.toLowerCase().endsWith(".apk") ? "android" : "ios",
      };
    }));
    return artifacts.sort((left, right) => right.modifiedAtMs - left.modifiedAtMs);
  }

  // The builds shown to the user; deletes duplicates and those past the last three of each platform.
  async list(module) {
    const artifacts = await this.artifactEntries(module);
    const toDelete = [];
    const androids = pruneBuilds(artifacts, "android", toDelete);
    const ioses = pruneBuilds(artifacts, "ios", toDelete);
    const ignoreMissing = swallow("module.artifact.prune", { ignore: ["ENOENT"] });
    await Promise.all(toDelete.map(async (artifact) => {
      await fs.unlink(artifact.file).catch(ignoreMissing);
      await fs.unlink(`${artifact.file}.meta.json`).catch(ignoreMissing);
    }));
    const kept = [...androids, ...ioses].sort((a, b) => b.modifiedAtMs - a.modifiedAtMs);
    return kept.map(({ file: _file, modifiedAtMs: _modifiedAtMs, ...artifact }) => ({
      ...artifact,
      downloadUrl: `/api/modules/${encodeURIComponent(module.id)}/builds/${encodeURIComponent(artifact.id)}`,
    }));
  }

  // The "deviceBuild" part of a module payload. A build run left "in progress" whose package already landed is finished here.
  async payload(module) {
    const builds = await this.list(module);
    if (BUILD_RUNNING_STATES.has(module.buildRun?.state) && !this.monitors.has(module.id)) {
      const requestedAt = new Date(module.buildRun.requestedAt || 0).getTime();
      const artifact = builds.find((build) => new Date(build.createdAt).getTime() >= requestedAt);
      if (artifact) void this.finish(module, artifact).catch(() => {});
    }
    return {
      platforms: module.deviceBuild.platforms || ["android", "ios"],
      capabilities: {
        localAndroid: Boolean(module.deviceBuild.android),
        iosOta: Boolean(module.deviceBuild.ios?.bundleId),
      },
      run: this.monitors.get(module.id)?.run || module.buildRun || null,
      builds,
    };
  }

  async saveRun(moduleId, run) {
    const current = this.modules.get(moduleId);
    await this.modules.store.set(moduleId, { ...current, buildRun: run });
    const monitor = this.monitors.get(moduleId);
    if (monitor) monitor.run = run;
  }

  async runNpmScripts(config, npm, environment) {
    const options = { cwd: config.workingDirectory, env: environment, timeout: this.timeoutMs };
    if (!config.buildScript) {
      await this.run(npm, ["run", config.syncScript], options);
      return;
    }
    await this.run(npm, ["run", config.buildScript], options);
    await removePackagedBuildArtifacts(path.join(config.workingDirectory, ".next-export"));
    const capacitor = path.join(config.workingDirectory, "node_modules", ".bin", "cap");
    if (!await isFile(capacitor)) throw publicError("local-capacitor-cli-not-found", "Local Capacitor CLI not found.", 404);
    await this.run(capacitor, ["sync", "android"], options);
  }

  // Copies the APK Gradle produced into the builds folder, under a name made of the module, version and commit.
  async deliverAndroidBuild(module, config) {
    const built = await androidArtifact(config);
    if (!built || built.stat.size <= 0) throw publicError("gradle-finished-without-a-usable-apk", "Gradle finished without a usable APK.");
    const source = await this.sourceState(module.workingDirectory);
    const version = await currentVersion(config.workingDirectory) || await currentVersion(module.workingDirectory);
    const stamp = now().replace(/[-:]/g, "").replace(/\..+/, "");
    const stem = cleanText(module.moduleId || module.name, "app", 50).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "app";
    const suffix = [version?.replace(/^v/, ""), source.commit || stamp].filter(Boolean).join("-");
    const filename = `${stem}-${suffix}.apk`;
    const target = await this.storeArtifact(module, built.file, filename);
    await saveArtifactMeta(target, { version, commit: source.commit, revision: source.revision, createdAt: now() });
    const artifact = (await this.artifactEntries(module)).find((candidate) => candidate.id === filename);
    if (!artifact) throw publicError("local-apk-copied-but-not-found", "Local APK copied but not found.", 404);
    return artifact;
  }

  async runLocalAndroidBuild(module, initialRun) {
    const config = module.deviceBuild.android;
    try {
      const npm = await this.findNpm();
      const javaHome = await this.findJavaHome();
      const gradlew = path.join(config.workingDirectory, "android", "gradlew");
      if (!npm) throw publicError("build-npm-missing", "npm not found on the Noyau machine.");
      if (!javaHome) throw publicError("build-jdk-missing", "JDK 21 with javac not found on the Noyau machine.");
      if (!await isFile(gradlew)) throw publicError("android-gradle-wrapper-not-found", "Android Gradle wrapper not found.", 404);

      let run = { ...initialRun, state: "building", startedAt: now(), output: `Synchronisation Android locale sur ${os.hostname()}…` };
      await this.saveRun(module.id, run);
      const environment = { ...process.env, JAVA_HOME: javaHome, PATH: `${path.dirname(npm)}:${path.join(javaHome, "bin")}:${process.env.PATH || ""}` };
      await this.runNpmScripts(config, npm, environment);

      run = { ...run, output: `Compilation APK ${config.variant} locale…` };
      await this.saveRun(module.id, run);
      const task = `assemble${config.variant[0].toUpperCase()}${config.variant.slice(1)}`;
      await this.run(gradlew, [task], { cwd: path.join(config.workingDirectory, "android"), env: environment, timeout: this.timeoutMs });

      const artifact = await this.deliverAndroidBuild(module, config);
      await this.finish(module, artifact, "android");
    } catch (error) {
      const current = this.modules.get(module.id).buildRun || initialRun;
      const detail = String(error.stderr || error.stdout || error.message || error).trim().slice(-500);
      const run = { ...current, state: "error", finishedAt: now(), output: detail || "Local Android build failed." };
      await this.saveRun(module.id, run);
      await this.onBuildComplete?.({ module, run });
    } finally {
      this.monitors.delete(module.id);
    }
  }

  async startLocalAndroidBuild(module, targetPlatform, source) {
    const run = {
      state: "queued",
      requestedAt: now(),
      agent: { id: "local", name: os.hostname() },
      executor: "local",
      platform: targetPlatform,
      output: "Android build scheduled on the Noyau machine.",
      sourceRevision: source.revision,
    };
    await this.saveRun(module.id, run);
    this.monitors.set(module.id, { run });
    void this.runLocalAndroidBuild(module, run);
    return run;
  }

  // Asks an available project agent for the build, then watches the builds folder for the package.
  async startAgentBuild(module, targetPlatform, source) {
    const agents = await this.listProjectAgents(module.projectId);
    const agent = agents.find((candidate) => candidate.state === "available");
    if (!agent) {
      const detail = targetPlatform === "ios" ? "No Mac/Xcode or agent available to produce the IPA." : "No agent available in this project.";
      throw new Error(detail);
    }
    const before = new Map();
    for (const artifact of await this.artifactEntries(module)) before.set(artifact.id, artifact.modifiedAtMs);
    let run = { state: "queued", requestedAt: now(), agent: { id: agent.id, name: agent.name }, platform: targetPlatform, sourceRevision: source.revision };
    await this.saveRun(module.id, run);
    try {
      await this.submitAgent(agent.id, buildPrompt(module, targetPlatform));
      run = { ...run, state: "building", startedAt: now(), output: `${agent.name} produit ${targetPlatform === "android" ? "APK" : "IPA"}.` };
      await this.saveRun(module.id, run);
    } catch (error) {
      run = { ...run, state: "error", finishedAt: now(), output: String(error.message || error).slice(-500) };
      await this.saveRun(module.id, run);
      throw error;
    }
    void this.watchForPackage(module, before, run, targetPlatform).catch(() => {});
    return run;
  }

  async request(id, { platform = "android", force = false } = {}) {
    const module = this.modules.get(id);
    if (!module.deviceBuild) throw publicError("module-has-no-device-build", "Module has no device build.");
    this.modules.assertBound(module);
    const targetPlatform = String(platform || "android").toLowerCase();
    if (!BUILD_PLATFORMS.has(targetPlatform)) throw publicError("invalid-platform", "Invalid platform.");
    if (BUILD_RUNNING_STATES.has(module.buildRun?.state) || this.monitors.has(id)) throw publicError("build-already-in-progress", "Build already in progress.");

    // The same source was already built: refused unless forced.
    const source = await this.sourceState(module.workingDirectory);
    const existing = await this.list(module);
    const matching = existing.find((build) => {
      if (build.platform !== targetPlatform) return false;
      if (build.revision) return build.revision === source.revision;
      return !source.dirty && build.commit === source.commit;
    });
    if (!force && matching) {
      const label = [matching.version, source.commit].filter(Boolean).join(" · ");
      throw new Error(`Latest ${targetPlatform === "android" ? "APK" : "IPA"} build already available (${label || "up to date"}).`);
    }

    await this.buildsDirectory(module, { create: true });
    if (targetPlatform === "android" && module.deviceBuild.android) return this.startLocalAndroidBuild(module, targetPlatform, source);
    return this.startAgentBuild(module, targetPlatform, source);
  }

  async watchForPackage(module, before, initialRun, targetPlatform) {
    if (this.monitors.has(module.id)) return;
    const monitor = { run: initialRun };
    this.monitors.set(module.id, monitor);
    try {
      const deadline = Date.now() + this.timeoutMs;
      const extension = targetPlatform === "ios" ? ".ipa" : ".apk";
      const isNew = (candidate) => candidate.name.toLowerCase().endsWith(extension) && (!before.has(candidate.id) || candidate.modifiedAtMs > before.get(candidate.id));
      while (Date.now() <= deadline) {
        const artifact = (await this.artifactEntries(module)).find(isNew);
        if (artifact) {
          await this.finish(module, artifact, targetPlatform);
          return;
        }
        await this.sleep(this.pollIntervalMs);
      }
      const run = { ...monitor.run, state: "error", finishedAt: now(), output: "Build not received after 15 minutes. Check the agent session." };
      await this.saveRun(module.id, run);
      await this.onBuildComplete?.({ module, run });
    } finally {
      this.monitors.delete(module.id);
    }
  }

  async connectedAndroidDevice(module) {
    const adb = await this.findAdb();
    if (!adb) return { adb: null, device: null, devices: [] };
    const serial = module.deviceBuild.adbSerial;
    // A network serial (host:port) needs "adb connect" before it shows in the device list.
    if (serial?.includes(":")) await this.run(adb, ["connect", serial], { timeout: ADB_TIMEOUT_MS }).catch(() => {});
    const { stdout = "" } = await this.run(adb, ["devices"], { timeout: ADB_TIMEOUT_MS });
    const devices = parseAdbDevices(stdout);
    const device = serial ? devices.find((candidate) => candidate.serial === serial) || null : devices[0] || null;
    return { adb, device, devices };
  }

  // Installs an APK on the connected device; any failure leaves the APK downloadable.
  async installAndroid(module, artifact, run) {
    try {
      const { adb, device } = await this.connectedAndroidDevice(module);
      if (!adb) return { ...run, state: "download-ready", finishedAt: now(), output: "ADB missing. APK ready to download." };
      if (!device) return { ...run, state: "download-ready", finishedAt: now(), output: "No reachable ADB device. APK ready to download." };
      const { stdout = "", stderr = "" } = await this.run(adb, ["-s", device.serial, "install", "-r", artifact.file], { timeout: ADB_INSTALL_TIMEOUT_MS });
      return { ...run, state: "installed", finishedAt: now(), device, output: String(stdout || stderr || `Installed on ${device.serial}`).trim().slice(-500) };
    } catch (error) {
      return { ...run, state: "error", finishedAt: now(), output: `${String(error.stderr || error.message || error).trim().slice(-430)} · APK available to download.` };
    }
  }

  async finish(module, artifact, targetPlatform = "android") {
    const current = this.modules.get(module.id);
    if (!BUILD_RUNNING_STATES.has(current.buildRun?.state)) return current.buildRun;

    const source = await this.sourceState(module.workingDirectory);
    const previousMeta = await artifactMeta(artifact.file);
    const version = await currentVersion(module.workingDirectory) || previousMeta.version || null;
    await saveArtifactMeta(artifact.file, {
      version,
      commit: source.commit || previousMeta.commit || null,
      revision: previousMeta.revision || source.revision || null,
      createdAt: artifact.createdAt || now(),
    });

    const isIos = artifact.name.toLowerCase().endsWith(".ipa") || targetPlatform === "ios";
    let run = { ...current.buildRun, state: "installing", artifact: artifact.id, platform: isIos ? "ios" : "android", output: "Build received. Processing…" };
    await this.saveRun(module.id, run);
    if (isIos) run = { ...run, state: "download-ready", finishedAt: now(), output: "IPA ready to download and install over the air." };
    else run = await this.installAndroid(module, artifact, run);
    await this.saveRun(module.id, run);
    await this.list(this.modules.get(module.id));
    await this.onBuildComplete?.({ module, run });
    return run;
  }

  // Imports a package found in one of the usual build folders, with the current version and commit.
  async importPackage(module, searchDir, entry, existing, source, version) {
    const srcFile = path.join(searchDir, entry.name);
    const destFile = path.join(module.deviceBuild.outputDirectory, entry.name);
    const srcStat = await fs.stat(srcFile).catch(() => null);
    if (!srcStat || srcStat.size <= 0) return false;
    if (!existing.has(entry.name) || srcFile !== destFile) {
      if (srcFile !== destFile) await this.storeArtifact(module, srcFile, entry.name);
      await saveArtifactMeta(destFile, { version, commit: source.commit, revision: source.revision, createdAt: srcStat.mtime.toISOString() });
      existing.add(entry.name);
      return true;
    }
    // Already in the builds folder: only fill in a missing commit.
    const meta = await artifactMeta(destFile);
    if (!meta.commit && source.commit) {
      await saveArtifactMeta(destFile, { version: meta.version || version, commit: source.commit, revision: meta.revision || source.revision, createdAt: meta.createdAt || srcStat.mtime.toISOString() });
    }
    return false;
  }

  async refresh(id) {
    const module = this.modules.get(id);
    if (!module.deviceBuild) throw publicError("module-has-no-device-build", "Module has no device build.");
    await this.buildsDirectory(module, { create: true });
    const existing = new Set();
    for (const artifact of await this.artifactEntries(module)) existing.add(artifact.id);
    const source = await this.sourceState(module.workingDirectory);
    const version = await currentVersion(module.workingDirectory);
    const imported = [];
    for (const searchDir of searchPaths(module.workingDirectory)) {
      const entries = await fs.readdir(searchDir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (!entry.isFile() || !isPackage(entry.name)) continue;
        if (await this.importPackage(module, searchDir, entry, existing, source, version)) imported.push(entry.name);
      }
    }
    const builds = await this.list(module);
    return { builds, imported: imported.join(", ") || null };
  }

  async file(id, buildId) {
    const module = this.modules.get(id);
    if (!module.deviceBuild || path.basename(String(buildId)) !== String(buildId)) throw publicError("build-not-found", "Build not found.", 404);
    const artifact = (await this.artifactEntries(module)).find((candidate) => candidate.id === buildId);
    if (!artifact) throw publicError("build-not-found", "Build not found.", 404);
    return artifact;
  }
}
