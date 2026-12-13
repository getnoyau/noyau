// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ModuleService, parseSystemdShow, timerTime } from "./module-service.js";
import { parseAdbDevices } from "./module-builds.js";
import { configureProjectExec } from "./project-exec.js";

class MemoryStore {
  constructor() { this.data = {}; }
  get(id) { return this.data[id] || null; }
  all() { return this.data; }
  async set(id, value) { this.data[id] = value; }
}

test("module chat export is exposed without paths or commands and remains project-scoped", async (t) => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-module-chat-"));
  t.after(() => fs.rm(workspaceRoot, { recursive: true, force: true }));
  const projectRoot = path.join(workspaceRoot, "atlas");
  const manifestDirectory = path.join(projectRoot, ".noyau/modules");
  await fs.mkdir(manifestDirectory, { recursive: true });
  await fs.writeFile(path.join(manifestDirectory, "feed-sync.json"), JSON.stringify({
    id: "feed-sync", project: "Atlas", controlUnits: ["feed.service"], chat: { file: "feed.json" },
  }));
  await fs.writeFile(path.join(projectRoot, "feed.json"), JSON.stringify({ messages: [{ id: 1, text: "Hello", status: "sent" }] }));
  const service = new ModuleService({ workspaceRoot, store: new MemoryStore(), run: async () => ({ stdout: "" }) });
  const projects = { atlas: { name: "Atlas" } };
  const [module] = await service.discover(projects);
  const payload = await service.payload(module);
  assert.equal(payload.chat.messages[0].text, "Hello");
  assert.equal(payload.chat.file, undefined);
  await service.install(module.id, projects);
  assert.equal((await service.list(projects)).modules[0].chat.messages.length, 1);
  assert.equal((await service.list({ other: { name: "Other" } })).modules.length, 0);
});

test("production modules remain project scoped and cannot start before setup", async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-production-"));
  try {
    const projectRoot = path.join(workspaceRoot, "atlas");
    const moduleDir = path.join(projectRoot, ".noyau/modules");
    await fs.mkdir(moduleDir, { recursive: true });
    await fs.writeFile(path.join(moduleDir, "production.json"), JSON.stringify({
      id: "orbit-production", project: "Atlas", environment: "production", executionHost: "Workstation",
      controlUnits: ["orbit-worker-production.service"], setup: { status: "required", description: "API requise" },
    }));
    let controls = 0;
    const service = new ModuleService({ workspaceRoot, store: new MemoryStore(), run: async (file, args) => {
      if (args.includes("enable")) controls++;
      return { stdout: "Id=orbit-worker-production.service\nActiveState=inactive\n" };
    }});
    const projects = { atlas: { name: "Atlas" } };
    const proposal = (await service.list(projects)).proposals[0];
    assert.equal(proposal.environment, "production");
    assert.equal(proposal.projectId, "atlas");
    await service.install(proposal.id, projects);
    const module = (await service.list(projects)).modules[0];
    assert.equal(module.environment, "production");
    assert.equal(module.executionHost, "Workstation");
    assert.equal(module.enabled, false);
    await assert.rejects(() => service.setEnabled(module.id, true), /API requise/);
    assert.equal(controls, 0);
    assert.equal((await service.list({ other: { name: "Other" } })).modules.length, 0);
  } finally { await fs.rm(workspaceRoot, { recursive: true, force: true }); }
});

test("module discovery attaches manifest to project without project root", async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-modules-"));
  const projectRoot = path.join(workspaceRoot, "atlas.dev");
  await fs.mkdir(path.join(projectRoot, ".noyau", "modules"), { recursive: true });
  await fs.mkdir(path.join(projectRoot, "scripts", "report"), { recursive: true });
  await fs.writeFile(path.join(projectRoot, ".noyau", "modules", "report.json"), JSON.stringify({
    id: "orbit-report",
    project: "Atlas",
    name: "Orbit Report",
    workingDirectory: "scripts/report",
    primaryUnit: "orbit-worker.service",
    controlUnits: ["orbit-worker.service", "report.timer"],
    schedules: [{ id: "publish", label: "Publication", unit: "report.timer", defaultTime: "14:00" }],
    actions: [{ id: "next", label: "Suivant", command: { file: "/usr/bin/node", args: ["daily.js", "next"] } }],
  }));
  const service = new ModuleService({ workspaceRoot, store: new MemoryStore(), homeDir: workspaceRoot, run: async () => ({ stdout: "" }) });
  const [module] = await service.discover({ "project-atlas": { name: "Atlas", rootPath: null } });
  assert.equal(module.id, "project-atlas--orbit-report");
  assert.equal(module.workingDirectory, path.join(projectRoot, "scripts", "report"));
  assert.deepEqual(module.actions[0].command.args, ["daily.js", "next"]);
});

test("link-only module exposes setup without systemd control", async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-link-module-"));
  const projectRoot = path.join(workspaceRoot, "noyau");
  await fs.mkdir(path.join(projectRoot, ".noyau", "modules"), { recursive: true });
  await fs.writeFile(path.join(projectRoot, ".noyau", "modules", "notion.json"), JSON.stringify({
    id: "notion",
    project: "Orbit",
    name: "Notion",
    links: [{ id: "setup", label: "Configurer", url: "https://www.notion.so/profile/integrations/internal" }],
    setup: { status: "required", label: "Sign-in required", description: "Token et page partagée requis." },
  }));
  let runs = 0;
  const service = new ModuleService({ workspaceRoot, store: new MemoryStore(), homeDir: workspaceRoot, run: async () => { runs += 1; return { stdout: "" }; } });
  const [module] = await service.discover({ "project-orbit": { name: "Orbit", rootPath: null } });
  const payload = await service.payload(module);
  assert.equal(payload.controllable, false);
  assert.equal(payload.enabled, false);
  assert.equal(payload.state, "setup-required");
  assert.equal(payload.links[0].url, "https://www.notion.so/profile/integrations/internal");
  assert.equal(runs, 0);
});

test("link module rejects non-HTTPS URLs", async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-link-safety-"));
  const service = new ModuleService({ workspaceRoot, store: new MemoryStore() });
  await assert.rejects(() => service.normalize({
    id: "unsafe",
    project: "Orbit",
    links: [{ id: "open", url: "javascript:alert(1)" }],
  }, workspaceRoot, path.join(workspaceRoot, "unsafe.json"), [["project-orbit", { name: "Orbit" }]]), { publicCode: "invalid-module-link" });
});

test("knowledge module accepts public Drive source", async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-module-"));
  const service = new ModuleService({ workspaceRoot, store: new MemoryStore() });
  await fs.mkdir(path.join(workspaceRoot, "orbit"));
  const module = await service.normalize({
    id: "drive", project: "Orbit", knowledge: { provider: "google-drive-public", rootId: "folder123456789" },
  }, path.join(workspaceRoot, "orbit"), path.join(workspaceRoot, "drive.json"), [["project-orbit", { name: "Orbit" }]]);
  assert.equal(module.knowledge.provider, "google-drive-public");
});

test("systemd timer output exposes current schedule", () => {
  const [state] = parseSystemdShow("Id=report.timer\nActiveState=active\nTimersCalendar={ OnCalendar=*-*-* 18:30:00 Europe/Paris }\n\n");
  assert.equal(state.ActiveState, "active");
  assert.equal(timerTime(state.TimersCalendar, "14:00"), "18:30");
});

test("module action state persists through completion and service reload", async () => {
  const store = new MemoryStore();
  const id = "project-atlas--report";
  store.data[id] = {
    id,
    primaryUnit: "orbit-worker.service",
    controlUnits: ["orbit-worker.service"],
    schedules: [],
    workingDirectory: os.tmpdir(),
    actions: [{ id: "next", label: "Template suivant", command: { file: "/usr/bin/node", args: ["daily.js", "next"], timeout: 30_000 } }],
  };
  let finishCommand;
  let finishNotification;
  const command = new Promise((resolve) => { finishCommand = resolve; });
  const notified = new Promise((resolve) => { finishNotification = resolve; });
  const run = async (file) => file === "/usr/bin/systemctl"
    ? { stdout: "Id=orbit-worker.service\nActiveState=active\n\n" }
    : command;
  const service = new ModuleService({ workspaceRoot: os.tmpdir(), store, run, onActionComplete: finishNotification });

  assert.equal(service.runAction(id, "next").state, "running");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(store.get(id).actionRuns.next.state, "running");
  finishCommand({ stdout: "next template ready" });
  await notified;
  assert.equal(store.get(id).actionRuns.next.state, "success");

  const reloaded = new ModuleService({ workspaceRoot: os.tmpdir(), store, run });
  const payload = await reloaded.payload(store.get(id));
  assert.equal(payload.actions[0].run.output, "next template ready");
});

test("runAction loads .env from project and working directories", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-env-test-"));
  const workDir = path.join(tmpDir, "sub");
  await fs.mkdir(workDir, { recursive: true });
  await fs.writeFile(path.join(tmpDir, ".env"), "FOO=bar\nOVERRIDE=base\n");
  await fs.writeFile(path.join(workDir, ".env"), "OVERRIDE=subval\nBAZ=qux\n");

  const store = new MemoryStore();
  const id = "test-env-mod";
  store.data[id] = {
    id,
    projectRoot: tmpDir,
    workingDirectory: workDir,
    actions: [{ id: "test", command: { file: "/usr/bin/node", args: ["test.js"] } }],
  };

  let capturedOptions = null;
  let finishNotification;
  const notified = new Promise((resolve) => { finishNotification = resolve; });
  const run = async (file, args, options) => {
    capturedOptions = options;
    return { stdout: "ok" };
  };

  const service = new ModuleService({ workspaceRoot: tmpDir, store, run, onActionComplete: finishNotification });
  service.runAction(id, "test");
  await notified;

  assert.equal(capturedOptions?.env?.FOO, "bar");
  assert.equal(capturedOptions?.env?.OVERRIDE, "subval");
  assert.equal(capturedOptions?.env?.BAZ, "qux");
});

test("parseAdbDevices parses USB and network devices", () => {
  const output = `List of devices attached
emulator-5554	device
192.0.2.42:5555	device
offline-device	offline
unauthorized-device	unauthorized
`;
  const devices = parseAdbDevices(output);
  assert.deepEqual(devices, [
    { serial: "emulator-5554", network: false },
    { serial: "192.0.2.42:5555", network: true },
  ]);
});

test("deviceBuild module normalizes Android and iOS configurations", async () => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-build-norm-"));
  const service = new ModuleService({ workspaceRoot, store: new MemoryStore() });
  const projectRoot = path.join(workspaceRoot, "my-app");
  await fs.mkdir(projectRoot, { recursive: true });

  const androidModule = await service.normalize({
    id: "app-android",
    project: "MyApp",
    deviceBuild: {
      platforms: ["android"],
      instructions: "Build debug APK",
      adbSerial: "192.0.2.100:5555",
    },
  }, projectRoot, path.join(projectRoot, "android.json"), [["project-myapp", { name: "MyApp" }]]);

  assert.deepEqual(androidModule.deviceBuild.platforms, ["android"]);
  assert.equal(androidModule.deviceBuild.instructions, "Build debug APK");
  assert.equal(androidModule.deviceBuild.adbSerial, "192.0.2.100:5555");
  assert.equal(androidModule.deviceBuild.outputDirectory, path.join(projectRoot, ".noyau", "builds", "app-android"));

  const dualModule = await service.normalize({
    id: "app-dual",
    project: "MyApp",
    deviceBuild: {
      platforms: ["android", "ios"],
      android: { workingDirectory: "mobile", syncScript: "android:sync", variant: "debug" },
      ios: { bundleId: "com.example.app", bundleVersion: "2.0", title: "My App" },
    },
  }, projectRoot, path.join(projectRoot, "dual.json"), [["project-myapp", { name: "MyApp" }]]);

  assert.deepEqual(dualModule.deviceBuild.platforms, ["android", "ios"]);
  assert.equal(dualModule.deviceBuild.instructions, "Build an installable version of the app (signed APK for Android, IPA for iOS).");
  assert.equal(dualModule.deviceBuild.android.workingDirectory, path.join(projectRoot, "mobile"));
  assert.equal(dualModule.deviceBuild.android.variant, "debug");
  assert.equal(dualModule.deviceBuild.ios.bundleId, "com.example.app");
});

test("requestBuild compiles Android locally without available agent", async () => {
  const store = new MemoryStore();
  const id = "project-app--build";
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-build-local-"));
  const webRoot = path.join(workspaceRoot, "web");
  const androidRoot = path.join(webRoot, "android");
  const apkDirectory = path.join(androidRoot, "app", "build", "outputs", "apk", "debug");
  const exportDirectory = path.join(webRoot, ".next-export", "downloads");
  const outputDirectory = path.join(workspaceRoot, ".noyau", "builds", "build");
  await fs.mkdir(apkDirectory, { recursive: true });
  await fs.mkdir(exportDirectory, { recursive: true });
  await fs.mkdir(path.join(webRoot, "node_modules", ".bin"), { recursive: true });
  await fs.mkdir(outputDirectory, { recursive: true });
  await fs.writeFile(path.join(webRoot, "package.json"), JSON.stringify({ version: "1.2.3" }));
  await fs.writeFile(path.join(androidRoot, "gradlew"), "#!/bin/sh\n");
  await fs.writeFile(path.join(webRoot, "node_modules", ".bin", "cap"), "#!/bin/sh\n");
  await fs.writeFile(path.join(exportDirectory, "old.apk"), "must not ship");
  await fs.writeFile(path.join(exportDirectory, "keep.txt"), "web asset");

  store.data[id] = {
    id,
    moduleId: "build",
    projectId: "project-app",
    name: "Builds",
    workingDirectory: workspaceRoot,
    deviceBuild: {
      platforms: ["android", "ios"],
      android: { workingDirectory: webRoot, buildScript: "build:mobile", variant: "debug" },
      instructions: "Build app",
      outputDirectory,
    },
  };

  let completed = null;
  const commands = [];
  const service = new ModuleService({
    workspaceRoot,
    store,
    listProjectAgents: async () => [],
    findNpm: async () => "/usr/bin/npm",
    findJavaHome: async () => "/usr/lib/jvm/test-jdk",
    findAdb: async () => null,
    run: async (file, args) => {
      commands.push([file, ...args]);
      if (args.includes("rev-parse")) return { stdout: "abc1234\n" };
      if (file.endsWith("gradlew")) await fs.writeFile(path.join(apkDirectory, "app-debug.apk"), "local apk");
      return { stdout: "ok\n" };
    },
    onBuildComplete: async ({ run }) => { completed = run; },
  });

  const started = await service.requestBuild(id);
  assert.equal(started.executor, "local");
  const deadline = Date.now() + 1500;
  while (!completed && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(completed?.state, "download-ready");
  assert.ok(commands.some(([file, ...args]) => file === "/usr/bin/npm" && args.join(" ") === "run build:mobile"));
  assert.ok(commands.some(([file, ...args]) => file.endsWith("/cap") && args.join(" ") === "sync android"));
  assert.ok(commands.some(([file, ...args]) => file.endsWith("gradlew") && args[0] === "assembleDebug"));
  await assert.rejects(() => fs.stat(path.join(exportDirectory, "old.apk")), /ENOENT/);
  assert.equal(await fs.readFile(path.join(exportDirectory, "keep.txt"), "utf8"), "web asset");
  const builds = await service.deviceBuilds.list(store.get(id));
  assert.equal(builds[0].name, "build-1.2.3-abc1234.apk");
});

test("requestBuild rejects when no agent is available in project", async () => {
  const store = new MemoryStore();
  const id = "project-app--build";
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-build-noagent-"));
  const outputDirectory = path.join(workspaceRoot, ".noyau", "builds", "build");
  store.data[id] = {
    id,
    projectId: "project-app",
    name: "App Build",
    workingDirectory: workspaceRoot,
    deviceBuild: { platform: "android", instructions: "Build APK", outputDirectory },
  };

  const service = new ModuleService({
    workspaceRoot,
    store,
    listProjectAgents: async () => [{ id: "agent-1", name: "Codex", state: "working" }],
  });

  await assert.rejects(() => service.requestBuild(id), /No agent available in this project/);
});

test("requestBuild submits agent and finishes Android build with ADB install", async () => {
  const store = new MemoryStore();
  const id = "project-app--build";
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-build-adb-"));
  const outputDirectory = path.join(workspaceRoot, ".noyau", "builds", "build");
  await fs.mkdir(outputDirectory, { recursive: true });

  store.data[id] = {
    id,
    projectId: "project-app",
    name: "App Build",
    workingDirectory: workspaceRoot,
    deviceBuild: { platform: "android", instructions: "Build APK", outputDirectory },
  };

  let submittedMessage = "";
  let buildCompletedRun = null;
  const executedCommands = [];

  const service = new ModuleService({
    workspaceRoot,
    store,
    listProjectAgents: async () => [{ id: "agent-avail", name: "Codex Agent", state: "available" }],
    submitAgent: async (agentId, message) => { submittedMessage = message; },
    findAdb: async () => "/usr/bin/adb",
    run: async (file, args) => {
      executedCommands.push([file, ...args]);
      if (args[0] === "devices") return { stdout: "List of devices attached\ndevice-123\tdevice\n" };
      if (args.includes("install")) return { stdout: "Success\n" };
      return { stdout: "" };
    },
    onBuildComplete: async ({ run }) => { buildCompletedRun = run; },
    buildPollInterval: 10,
    buildTimeout: 1000,
  });

  const run = await service.requestBuild(id);
  assert.equal(run.state, "building");
  assert.match(submittedMessage, /Noyau request: build the latest installable APK/);

  // Simulate agent dropping APK
  const apkPath = path.join(outputDirectory, "app-debug.apk");
  await fs.writeFile(apkPath, "dummy apk content");

  // Wait for monitor to pick it up
  let deadline = Date.now() + 1500;
  while (!buildCompletedRun && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }

  assert.ok(buildCompletedRun, "onBuildComplete was called");
  assert.equal(buildCompletedRun.state, "installed");
  assert.equal(buildCompletedRun.device.serial, "device-123");

  const payload = await service.payload(store.get(id));
  assert.equal(payload.deviceBuild.builds.length, 1);
  assert.equal(payload.deviceBuild.builds[0].name, "app-debug.apk");
  assert.equal(payload.deviceBuild.builds[0].downloadUrl, `/api/modules/${encodeURIComponent(id)}/builds/app-debug.apk`);
});

test("build retention keeps only 3 latest builds and deletes older ones", async () => {
  const store = new MemoryStore();
  const id = "project-app--build";
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-retention-"));
  const outputDirectory = path.join(workspaceRoot, ".noyau", "builds", "build");
  await fs.mkdir(outputDirectory, { recursive: true });

  const module = {
    id,
    projectId: "project-app",
    name: "App Build",
    workingDirectory: workspaceRoot,
    deviceBuild: { platform: "android", instructions: "Build APK", outputDirectory },
  };
  store.data[id] = module;

  // Create 5 build files with stepped timestamps
  for (let i = 1; i <= 5; i++) {
    const file = path.join(outputDirectory, `app-v${i}.apk`);
    await fs.writeFile(file, `content v${i}`);
    const time = new Date(2026, 0, i, 12, 0, 0);
    await fs.utimes(file, time, time);
  }

  const service = new ModuleService({ workspaceRoot, store });
  const builds = await service.deviceBuilds.list(module);

  assert.equal(builds.length, 3);
  assert.deepEqual(builds.map((b) => b.name), ["app-v5.apk", "app-v4.apk", "app-v3.apk"]);

  const remainingFiles = await fs.readdir(outputDirectory);
  assert.deepEqual(remainingFiles.sort(), ["app-v3.apk", "app-v4.apk", "app-v5.apk"]);

  // Test buildFile
  const artifact = await service.buildFile(id, "app-v5.apk");
  assert.equal(artifact.name, "app-v5.apk");

  // Unsafe buildId rejection
  await assert.rejects(() => service.buildFile(id, "../../../etc/passwd"), { publicCode: "build-not-found" });
  await assert.rejects(() => service.buildFile(id, "missing.apk"), { publicCode: "build-not-found" });
});

test("requestBuild cancels if current commit is already built", async () => {
  const store = new MemoryStore();
  const id = "project-app--build";
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-dup-check-"));
  const outputDirectory = path.join(workspaceRoot, ".noyau", "builds", "build");
  await fs.mkdir(outputDirectory, { recursive: true });

  const apkFile = path.join(outputDirectory, "app-release.apk");
  await fs.writeFile(apkFile, "apk content");
  await fs.writeFile(`${apkFile}.meta.json`, JSON.stringify({ version: "v1.0.0", commit: "abcdef1", createdAt: new Date().toISOString() }));

  store.data[id] = {
    id,
    projectId: "project-app",
    name: "App Build",
    workingDirectory: workspaceRoot,
    deviceBuild: { platform: "android", instructions: "Build APK", outputDirectory },
  };

  const service = new ModuleService({
    workspaceRoot,
    store,
    listProjectAgents: async () => [{ id: "agent-1", name: "Codex", state: "available" }],
    run: async (file, args) => {
      if (args.includes("rev-parse")) return { stdout: "abcdef1\n" };
      return { stdout: "" };
    },
  });

  await assert.rejects(() => service.requestBuild(id), /Latest APK build already available/);
});

test("refreshBuilds discovers external build and imports it with metadata", async () => {
  const store = new MemoryStore();
  const id = "project-app--build";
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-refresh-"));
  const outputDirectory = path.join(workspaceRoot, ".noyau", "builds", "build");
  const distDir = path.join(workspaceRoot, "dist");
  await fs.mkdir(outputDirectory, { recursive: true });
  await fs.mkdir(distDir, { recursive: true });

  await fs.writeFile(path.join(workspaceRoot, "package.json"), JSON.stringify({ version: "1.2.3" }));
  await fs.writeFile(path.join(distDir, "my-app.apk"), "compiled apk data");

  store.data[id] = {
    id,
    projectId: "project-app",
    name: "App Build",
    workingDirectory: workspaceRoot,
    deviceBuild: { platform: "android", instructions: "Build APK", outputDirectory },
  };

  const service = new ModuleService({
    workspaceRoot,
    store,
    run: async (file, args) => {
      if (args.includes("rev-parse")) return { stdout: "c0ffee7\n" };
      return { stdout: "" };
    },
  });

  const result = await service.refreshBuilds(id);
  assert.equal(result.imported, "my-app.apk");
  assert.equal(result.builds.length, 1);
  assert.equal(result.builds[0].name, "my-app.apk");
  assert.equal(result.builds[0].version, "v1.2.3");
  assert.equal(result.builds[0].commit, "c0ffee7");
});

test("builds deduplicates multiple files with identical commit on same platform", async () => {
  const store = new MemoryStore();
  const id = "project-app--build";
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-dedup-"));
  const outputDirectory = path.join(workspaceRoot, ".noyau", "builds", "build");
  await fs.mkdir(outputDirectory, { recursive: true });

  const module = {
    id,
    projectId: "project-app",
    name: "App Build",
    workingDirectory: workspaceRoot,
    deviceBuild: { platforms: ["android", "ios"], instructions: "Build app", outputDirectory },
  };
  store.data[id] = module;

  // Create 2 android APKs with same commit (older app-debug.apk and newer custom named apk)
  const apk1 = path.join(outputDirectory, "app-debug.apk");
  const apk2 = path.join(outputDirectory, "orbit-dev.apk");
  await fs.writeFile(apk1, "apk 1");
  await fs.writeFile(`${apk1}.meta.json`, JSON.stringify({ version: "v1.0.0", commit: "a1b2c3d" }));
  const t1 = new Date(2026, 0, 1, 10, 0, 0);
  await fs.utimes(apk1, t1, t1);

  await fs.writeFile(apk2, "apk 2");
  await fs.writeFile(`${apk2}.meta.json`, JSON.stringify({ version: "v1.0.0", commit: "a1b2c3d" }));
  const t2 = new Date(2026, 0, 1, 12, 0, 0);
  await fs.utimes(apk2, t2, t2);

  const service = new ModuleService({ workspaceRoot, store });
  const builds = await service.deviceBuilds.list(module);

  assert.equal(builds.length, 1);
  assert.equal(builds[0].name, "orbit-dev.apk");

  // Old duplicate file was pruned
  const remaining = await fs.readdir(outputDirectory);
  assert.ok(remaining.includes("orbit-dev.apk"));
  assert.ok(!remaining.includes("app-debug.apk"));
});

test("long-running actions run as transient units with input, progress, stop and resume", async () => {
  const workingDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-long-"));
  try {
    const store = new MemoryStore();
    const id = "project-atlas--growth";
    const progressFile = path.join(workingDirectory, "run-state.json");
    store.data[id] = {
      id,
      controlUnits: [],
      schedules: [],
      workingDirectory,
      actions: [{
        id: "run", label: "Lancer", longRunning: true,
        input: { label: "Groupes", min: 1, max: 500, default: 100 },
        resumeArgs: ["cli.py", "resume"], progressFile,
        command: { file: "/usr/bin/python3", args: ["cli.py", "run", "{input}", "auto"], timeout: 900_000 },
      }],
    };
    let active = "inactive";
    const calls = [];
    const run = async (file, args) => {
      calls.push([file, args]);
      if (file === "/usr/bin/systemctl" && args.includes("show")) return { stdout: `ActiveState=${active}\n` };
      return { stdout: "" };
    };
    const service = new ModuleService({ workspaceRoot: os.tmpdir(), store, run });

    await assert.rejects(service.runAction(id, "run", { input: 0 }), /entre 1 et 500/);
    await service.runAction(id, "run", { input: 98 });
    const [file, args] = calls.find(([name]) => name === "/usr/bin/systemd-run");
    assert.equal(file, "/usr/bin/systemd-run");
    assert.ok(args.includes(`--unit=noyau-action-${id}-run.service`));
    assert.deepEqual(args.slice(-4), ["cli.py", "run", "98", "auto"]);

    active = "active";
    await fs.writeFile(progressFile, JSON.stringify({ state: "running", done: 3, total: 98, current: "item 3", phase: "warmup", counts: { warmup: 3 } }));
    let [action] = (await service.payload(store.get(id))).actions;
    assert.equal(action.run.state, "running");
    assert.equal(action.run.progress.done, 3);
    assert.equal(action.run.resumable, false);
    await assert.rejects(service.runAction(id, "run", { input: 5 }), { publicCode: "action-already-in-progress" });

    await service.stopAction(id, "run");
    assert.ok(calls.some(([name, list]) => name === "/usr/bin/systemctl" && list.includes("stop")));
    active = "inactive";
    [action] = (await service.payload(store.get(id))).actions;
    assert.equal(action.run.state, "stopped");
    assert.equal(action.run.resumable, true);

    await service.runAction(id, "run", { resume: true });
    const resumed = calls.filter(([name]) => name === "/usr/bin/systemd-run").at(-1)[1];
    assert.deepEqual(resumed.slice(-2), ["cli.py", "resume"]);
  } finally {
    await fs.rm(workingDirectory, { recursive: true, force: true });
  }
});

async function moduleWorkspace(t, manifest) {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-module-trust-"));
  t.after(() => fs.rm(workspaceRoot, { recursive: true, force: true }));
  const projectRoot = path.join(workspaceRoot, "atlas");
  await fs.mkdir(path.join(projectRoot, ".noyau", "modules"), { recursive: true });
  await fs.writeFile(path.join(projectRoot, ".noyau", "modules", "worker.json"), JSON.stringify({ id: "worker", project: "Atlas", ...manifest }));
  return { workspaceRoot, projectRoot };
}

test("a module never controls Noyau's own units", async (t) => {
  const { workspaceRoot, projectRoot } = await moduleWorkspace(t, { controlUnits: ["noyau.service"] });
  const service = new ModuleService({ workspaceRoot, store: new MemoryStore(), homeDir: workspaceRoot, resolveProject: () => ({ root: projectRoot, trusted: true }) });
  assert.deepEqual(await service.discover({ atlas: { name: "Atlas" } }), []);
});

test("a member's project module gets no systemd units, planning nor drop-in", async (t) => {
  const { workspaceRoot, projectRoot } = await moduleWorkspace(t, {
    controlUnits: ["worker.service", "report.timer"],
    schedules: [{ id: "publish", unit: "report.timer", defaultTime: "14:00" }],
    links: [{ id: "site", url: "https://example.com" }],
  });
  const calls = [];
  let trusted = false;
  const service = new ModuleService({ workspaceRoot, store: new MemoryStore(), homeDir: workspaceRoot, run: async (file, args) => { calls.push([file, ...args]); return { stdout: "" }; }, resolveProject: () => ({ root: projectRoot, trusted }) });
  const [module] = await service.discover({ atlas: { name: "Atlas" } });
  assert.deepEqual(module.controlUnits, []);
  assert.deepEqual(module.schedules, []);
  // An entry installed while the project was trusted is refused at use time.
  trusted = true;
  const [admin] = await service.discover({ atlas: { name: "Atlas" } });
  await service.install(admin.id, { atlas: { name: "Atlas" } });
  trusted = false;
  await assert.rejects(service.setEnabled(admin.id, false), { publicCode: "module-admin-required" });
  await assert.rejects(service.setSchedule(admin.id, "publish", "10:00"), { publicCode: "module-admin-required" });
  assert.equal(calls.some((call) => call.includes("disable") || call.includes("daemon-reload")), false);
  await assert.rejects(fs.access(path.join(workspaceRoot, ".config", "systemd", "user", "report.timer.d")));
});

test("a same-named project elsewhere does not adopt a module, and actions get no server secrets", async (t) => {
  const { workspaceRoot, projectRoot } = await moduleWorkspace(t, { actions: [{ id: "run", command: { file: "/usr/bin/env", args: [] } }] });
  await fs.writeFile(path.join(projectRoot, ".env"), "PROJECT_KEY=visible\n");
  const roots = { admin: path.join(workspaceRoot, "elsewhere"), copycat: path.join(workspaceRoot, "copycat") };
  const admins = new Set(["admin"]);
  let adminFolder = false;
  const service = new ModuleService({
    workspaceRoot, store: new MemoryStore(),
    run: async (file, args, options) => { seenEnv = options.env; return { stdout: "" }; },
    resolveProject: (id) => ({ root: roots[id], trusted: admins.has(id) }),
    folderTrusted: () => adminFolder,
  });
  let seenEnv = null;
  assert.deepEqual(await service.discover({ copycat: { name: "Atlas" } }), [], "a member's same-named project does not adopt it");
  assert.deepEqual(await service.discover({ admin: { name: "Atlas" } }), [], "a member's folder cannot name an admin project");
  adminFolder = true;
  assert.deepEqual(await service.discover({ copycat: { name: "Atlas" } }), [], "nor an admin's folder a member project");
  roots.admin = projectRoot;
  const [module] = await service.discover({ copycat: { name: "Atlas" }, admin: { name: "Atlas" } });
  assert.equal(module.projectId, "admin");
  await service.install(module.id, { admin: { name: "Atlas" } });
  process.env.NOYAU_TEST_SECRET = "hidden";
  t.after(() => { delete process.env.NOYAU_TEST_SECRET; });
  service.runAction(module.id, "run");
  // Waits for the action to reach run() instead of a fixed delay, which fails under load.
  for (let waited = 0; !seenEnv && waited < 2000; waited += 10) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(seenEnv.PROJECT_KEY, "visible");
  assert.equal(seenEnv.NOYAU_TEST_SECRET, undefined);
  assert.equal(seenEnv.PATH, process.env.PATH);
  roots.admin = roots.copycat;
  admins.delete("admin");
  assert.throws(() => service.runAction(module.id, "run"), { publicCode: "module-detached" });
});

test("device builds: links planted in the builds folder never make the server write or read outside the project", async (t) => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-build-links-"));
  t.after(() => fs.rm(workspaceRoot, { recursive: true, force: true }));
  const project = path.join(workspaceRoot, "app");
  const outside = path.join(workspaceRoot, "outside");
  const outputDirectory = path.join(project, ".noyau", "builds", "build");
  await fs.mkdir(path.join(project, "dist"), { recursive: true });
  await fs.mkdir(outside, { recursive: true });
  await fs.mkdir(outputDirectory, { recursive: true });
  await fs.writeFile(path.join(project, "dist", "app.apk"), "member apk");
  const victim = path.join(outside, "victim.txt");
  await fs.writeFile(victim, "server file");
  await fs.writeFile(path.join(outside, "secret.json"), JSON.stringify({ version: "secret-value" }));
  await fs.symlink(victim, path.join(outputDirectory, "app.apk"));
  await fs.symlink(path.join(outside, "secret.json"), path.join(outputDirectory, "old.apk.meta.json"));
  await fs.writeFile(path.join(outputDirectory, "old.apk"), "old");

  const store = new MemoryStore();
  store.data.build = { id: "build", moduleId: "build", projectId: "p", name: "Builds", workingDirectory: project, deviceBuild: { platforms: ["android"], instructions: "x", outputDirectory } };
  const service = new ModuleService({ workspaceRoot, store, run: async () => ({ stdout: "" }) });
  const { builds } = await service.refreshBuilds("build");
  assert.equal(await fs.readFile(victim, "utf8"), "server file", "the link target is untouched");
  assert.equal(await fs.readFile(path.join(outputDirectory, "app.apk"), "utf8"), "member apk");
  assert.equal((await fs.lstat(path.join(outputDirectory, "app.apk"))).isSymbolicLink(), false);
  assert.equal(builds.find((build) => build.id === "old.apk")?.version ?? null, null, "a linked meta file is not read");

  await fs.rm(outputDirectory, { recursive: true });
  await fs.symlink(outside, outputDirectory);
  await assert.rejects(service.refreshBuilds("build"), { statusCode: 409 });
  await assert.rejects(service.buildFile("build", "victim.txt"), { publicCode: "build-directory-symlink" });
  assert.equal(await fs.readFile(victim, "utf8"), "server file");
});

test("a module found in two folders of the same project is listed once and not rewritten on every read", async (t) => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-module-dupe-"));
  t.after(() => fs.rm(workspaceRoot, { recursive: true, force: true }));
  for (const folder of ["admin-tools", "atlas"]) {
    await fs.mkdir(path.join(workspaceRoot, folder, ".noyau/modules"), { recursive: true });
    await fs.writeFile(path.join(workspaceRoot, folder, ".noyau/modules/app-build.json"), JSON.stringify({ id: "app-build", project: "Atlas", controlUnits: ["atlas-build.service"] }));
  }
  const store = new MemoryStore();
  let writes = 0;
  const set = store.set.bind(store);
  store.set = async (id, value) => { writes += 1; return set(id, value); };
  const service = new ModuleService({
    workspaceRoot, store, run: async () => ({ stdout: "" }),
    resolveProject: () => ({ root: path.join(workspaceRoot, "atlas"), trusted: true }), folderTrusted: () => true,
  });
  const projects = { atlas: { name: "Atlas" } };
  const discovered = await service.discover(projects);
  assert.equal(discovered.length, 1);
  assert.equal(discovered[0].projectRoot, path.join(workspaceRoot, "atlas"));
  await service.install(discovered[0].id, projects);
  await service.list(projects);
  writes = 0;
  for (let i = 0; i < 3; i += 1) await service.list(projects);
  assert.equal(writes, 0);
});

test("listing asks systemd once for every module's units", async (t) => {
  const workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-module-batch-"));
  t.after(() => fs.rm(workspaceRoot, { recursive: true, force: true }));
  await fs.mkdir(path.join(workspaceRoot, "atlas/.noyau/modules"), { recursive: true });
  for (const id of ["feed", "mail"]) await fs.writeFile(path.join(workspaceRoot, `atlas/.noyau/modules/${id}.json`), JSON.stringify({ id, project: "Atlas", controlUnits: [`${id}.service`] }));
  const calls = [];
  const run = async (file, args) => {
    calls.push(args);
    return { stdout: args.includes("show") ? "Id=feed.service\nActiveState=active\n\nId=mail.service\nActiveState=failed\n" : "" };
  };
  const service = new ModuleService({ workspaceRoot, store: new MemoryStore(), run });
  const projects = { atlas: { name: "Atlas" } };
  for (const candidate of await service.discover(projects)) await service.install(candidate.id, projects);
  calls.length = 0;
  const { modules } = await service.list(projects);
  assert.equal(calls.filter((args) => args.includes("show")).length, 1);
  assert.deepEqual(Object.fromEntries(modules.map((module) => [module.id.split("--")[1], module.state])), { feed: "active", mail: "failed" });
});

test("actions of a project whose commands are not trusted run in its sandbox", async (t) => {
  const binary = path.join(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-module-sandbox-")), "bwrap");
  t.after(() => { configureProjectExec(); return fs.rm(path.dirname(binary), { recursive: true, force: true }); });
  await fs.writeFile(binary, "#!/bin/sh\necho sandboxed\n", { mode: 0o755 });
  const { workspaceRoot, projectRoot } = await moduleWorkspace(t, { actions: [
    { id: "run", command: { file: "/usr/bin/env", args: [] } },
    { id: "long", longRunning: true, command: { file: "/usr/bin/env", args: ["true"] } },
  ] });
  let trusted = false;
  configureProjectExec({ sandbox: { bwrap: { available: true, binary }, dataDir: path.join(workspaceRoot, "data"), home: workspaceRoot, policyFor: (dir) => (dir.startsWith(projectRoot) ? { trusted, rootPath: projectRoot } : null) } });
  const projects = { atlas: { name: "Atlas" } };
  const service = new ModuleService({ workspaceRoot, store: new MemoryStore(), homeDir: workspaceRoot });
  const [candidate] = await service.discover(projects);
  const { id } = await service.install(candidate.id, projects);
  const output = async () => {
    service.actionRuns.clear();
    service.runAction(id, "run");
    while (service.actionRuns.get(`${id}:run`).state === "running") await new Promise((resolve) => setTimeout(resolve, 10));
    return service.actionRuns.get(`${id}:run`).output;
  };
  assert.equal(await output(), "sandboxed");
  const calls = [];
  service.run = async (file, args) => { calls.push([file, ...args]); return { stdout: "" }; };
  await service.runAction(id, "long");
  assert.ok(calls.at(-1).includes(binary));
  assert.deepEqual(calls.at(-1).slice(-3), ["--", "/usr/bin/env", "true"]);
  trusted = true;
  await service.runAction(id, "long");
  assert.equal(calls.at(-1).includes(binary), false);
});
