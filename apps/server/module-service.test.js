// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ModuleService } from "./module-service.js";

class MemoryStore {
  constructor() { this.data = {}; }
  get(id) { return this.data[id] || null; }
  all() { return this.data; }
  async set(id, value) { this.data[id] = value; }
}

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
