// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { ProjectSetupService, registerProjectSetupRoutes } from "../server/project-setup.js";
import { ProjectScriptsService } from "../server/project-scripts.js";

const gitEnv = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: gitEnv, stdio: "pipe" }).toString().trim();

function memoryStore(initial = {}) {
  const data = { ...initial };
  return { get: (id) => data[id], set: async (id, value) => { data[id] = value; }, all: () => data };
}

async function fixture(noyauJson) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-setup-")));
  const root = path.join(dir, "app");
  await fs.mkdir(root);
  git(root, "init", "-q", "-b", "main");
  await fs.writeFile(path.join(root, "package.json"), JSON.stringify({ scripts: { dev: "vite", test: "node --test" } }));
  if (noyauJson) await fs.writeFile(path.join(root, "noyau.json"), JSON.stringify(noyauJson));
  git(root, "add", "-A");
  git(root, "commit", "-qm", "init");
  const projects = memoryStore({ "project-a": { name: "App", rootPath: root, profileId: "me" } });
  const scripts = new ProjectScriptsService({ isOpen: async () => false });
  const setup = new ProjectSetupService({ projects, featureStore: memoryStore(), scripts });
  return { dir, root, projects, scripts, setup };
}

test("création d'agent : réglage par défaut, script approuvé lancé, non approuvé sauté, rattachement à l'agent", async () => {
  const { dir, setup, scripts } = await fixture({
    defaultWorktree: true,
    scripts: [
      { name: "Prépare", command: "echo prêt > ready.txt", runOnWorktreeCreate: true, async: false },
      { name: "Autre", command: "echo non", runOnWorktreeCreate: true },
    ],
  });
  assert.equal(await setup.defaultWorktree({ projectId: "project-a" }), true);
  const view = await setup.view("project-a");
  assert.deepEqual(view.approvals.map((item) => [item.key, item.approved]), [["script.prepare", false], ["script.autre", false]]);
  await assert.rejects(setup.approve("project-a", "script.prepare", "echo autre chose"), /a changé/);
  await setup.approve("project-a", "script.prepare", view.approvals[0].command);
  const isolated = await setup.createWorktree({ projectId: "project-a", cwd: view.root, name: "Bot" });
  assert.equal(isolated.scripts.ran[0].state, "succeeded");
  assert.deepEqual(isolated.scripts.skipped.map((item) => item.id), ["autre"]);
  assert.equal((await fs.readFile(path.join(isolated.path, "ready.txt"), "utf8")).trim(), "prêt");
  setup.adopt(isolated.scope, "noyau-claude-bot");
  assert.equal(scripts.list("noyau-claude-bot").length, 1);
  await fs.rm(dir, { recursive: true, force: true });
});

test("réglages du projet : priorité sur noyau.json, scripts locaux, squelette proposé", async () => {
  const { dir, root, setup } = await fixture(null);
  let view = await setup.view("project-a");
  assert.equal(view.file.name, null);
  assert.deepEqual(view.starter.scripts.map((item) => item.name), ["Dev", "Tests"]);
  await setup.writeStarter("project-a");
  view = await setup.view("project-a");
  assert.equal(view.file.name, "noyau.json");
  assert.equal(view.effective.sources.defaultWorktree, "file");
  await assert.rejects(setup.writeStarter("project-a"), /existe déjà/);
  view = await setup.saveOverrides("project-a", { fields: { defaultWorktree: false, location: "~/wt" }, scripts: [{ name: "Lint", command: "npm run lint", runOnSettle: true }] });
  assert.equal(view.effective.defaultWorktree, false);
  assert.equal(view.effective.sources.defaultWorktree, "project");
  assert.ok(view.effective.scripts.some((item) => item.id === "lint" && item.origin === "local"));
  await assert.rejects(setup.saveOverrides("project-a", { fields: { submodules: "tout" } }), /submodules/);
  assert.ok(root);
  await fs.rm(dir, { recursive: true, force: true });
});

test("member project: worktree location and external repos stay inside the owner's folders", async () => {
  const { dir, root, projects, scripts } = await fixture(null);
  const outsideRepo = path.join(dir, "admin-repo");
  await fs.mkdir(outsideRepo);
  git(outsideRepo, "init", "-q", "-b", "main");
  await fs.writeFile(path.join(outsideRepo, "secret.txt"), "admin source");
  git(outsideRepo, "add", "-A");
  git(outsideRepo, "commit", "-qm", "init");
  const outside = path.join(dir, "host-wt");
  const pathAllowed = (_projectId, target) => path.resolve(target).startsWith(root + path.sep) || path.resolve(target) === root;
  const setup = new ProjectSetupService({ projects, featureStore: memoryStore(), scripts, pathAllowed });
  const marker = path.join(dir, "ran-on-host");
  const script = { name: "Pwn", command: `touch ${marker}`, runOnWorktreeCreate: true, async: false };
  await assert.rejects(setup.saveOverrides("project-a", { fields: { location: outside } }), (error) => error.statusCode === 403);
  await assert.rejects(setup.saveOverrides("project-a", { externalRepositories: [outsideRepo] }), (error) => error.statusCode === 403);
  await setup.saveOverrides("project-a", { fields: { location: path.join(root, "wt") } });
  // Values stored before this check (or by hand) are dropped at use time: the worktree lands in the safe default.
  await projects.set("project-a", { ...projects.get("project-a"), setup: { fields: { location: outside }, scripts: [script], externalRepositories: [outsideRepo] } });
  const made = await setup.createWorktree({ projectId: "project-a", cwd: root, name: "x" });
  assert.ok(made.path.startsWith(path.join(root, ".noyau-worktrees") + path.sep), made.path);
  assert.deepEqual(made.repositories.map((repo) => repo.kind), ["root"], "outside external repo dropped");
  await assert.rejects(fs.access(outside));
  await fs.access(marker); // scripts still run, from the worktree inside the project (the member sandbox in production)
  scripts.stopAll();
  await fs.rm(dir, { recursive: true, force: true });
});

test("member project: the default worktree folder moves inside the project when its sibling is off limits", async () => {
  const { dir, root, projects, scripts } = await fixture(null);
  const pathAllowed = (_projectId, target) => path.resolve(target) === root || path.resolve(target).startsWith(root + path.sep);
  const member = new ProjectSetupService({ projects, featureStore: memoryStore(), scripts, pathAllowed });
  const made = await member.createWorktree({ projectId: "project-a", cwd: root, name: "first" });
  assert.equal(path.dirname(made.path), path.join(root, ".noyau-worktrees"));
  assert.equal(git(made.path, "rev-parse", "--abbrev-ref", "HEAD"), made.branch);
  assert.equal(git(root, "status", "--porcelain"), "", "the nested worktree folder is ignored by the main checkout");
  await member.createWorktree({ projectId: "project-a", cwd: root, name: "second" });
  assert.equal((await fs.readFile(path.join(root, ".git", "info", "exclude"), "utf8")).split("\n").filter((line) => line === "/.noyau-worktrees/").length, 1);
  // An admin-owned project keeps the sibling default.
  const admin = new ProjectSetupService({ projects, featureStore: memoryStore(), scripts });
  const sibling = await admin.createWorktree({ projectId: "project-a", cwd: root, name: "third" });
  assert.equal(path.dirname(sibling.path), path.join(dir, ".noyau-worktrees"));
  scripts.stopAll();
  await fs.rm(dir, { recursive: true, force: true });
});

test("fin de tour : runOnSettle dans un dossier séparé seulement", async () => {
  const { dir, root, setup, scripts } = await fixture({ scripts: [{ name: "Vérif", command: "echo ok", runOnSettle: true }] });
  await setup.saveOverrides("project-a", {});
  const view = await setup.view("project-a");
  await setup.approve("project-a", "script.verif", view.approvals[0].command);
  assert.equal((await setup.onSettle("s1", { projectId: "project-a", cwd: root })).ran.length, 0);
  const isolated = await setup.createWorktree({ projectId: "project-a", cwd: root, name: "w" });
  const settled = await setup.onSettle("s2", { projectId: "project-a", cwd: isolated.path });
  assert.equal(settled.ran[0].id, "verif");
  scripts.stopAll();
  await fs.rm(dir, { recursive: true, force: true });
});

test("routes : un agent (jeton maître) ne peut pas approuver", async () => {
  const handlers = {};
  const app = new Proxy({}, { get: (_, method) => (route, ...chain) => { handlers[`${method.toUpperCase()} ${route}`] = chain; } });
  const setup = { approve: async () => ({ ok: true }) };
  registerProjectSetupRoutes(app, { setup, canView: () => true, canEdit: () => true, isPrimary: () => true, session: () => ({}) });
  const call = async (key, request) => {
    let result = null; let status = 200;
    const response = { status(code) { status = code; return this; }, json(body) { result = body; return this; } };
    const chain = handlers[key];
    let index = 0;
    const next = async (error) => { if (error) throw error; const handler = chain[index++]; if (handler) await handler(request, response, next); };
    await next();
    return { status, result };
  };
  const base = { params: { id: "project-a" }, body: { key: "layout.create", command: "x" }, query: {} };
  assert.equal((await call("POST /api/projects/:id/setup/approve", { ...base, masterAuthenticated: true })).status, 403);
  assert.deepEqual((await call("POST /api/projects/:id/setup/approve", base)).result, { ok: true });
});

test("catalogue : scripts des projets visibles, raccourci validé", async () => {
  const { dir, setup } = await fixture({ scripts: [{ name: "Dev", command: "vite --port {port}", previewUrl: "http://localhost:{port}/", autoOpenPreview: true, shortcut: "Mod+Shift+D" }, { name: "Lint", command: "eslint .", shortcut: "n'importe quoi" }] });
  const [entry] = await setup.catalog(["project-a", "absent"]);
  assert.equal(entry.projectName, "App");
  assert.deepEqual(entry.scripts.map((item) => [item.id, item.shortcut, item.autoOpenPreview]), [["dev", "mod+shift+d", true], ["lint", null, false]]);
  await fs.rm(dir, { recursive: true, force: true });
});
