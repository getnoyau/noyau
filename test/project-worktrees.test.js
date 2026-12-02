// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { commandHash, parseConfigFile, resolveConfig, approvalState, semanticPrefix, normalizeOverrides, readConfigFile, starterConfig } from "../server/project-config.js";
import { createProjectWorktree, discoverRepositories, layoutEnv, removeProjectWorktree } from "../server/project-worktrees.js";

const gitEnv = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_NOSYSTEM: "1" };
// Sous-modules en chemin local : autorisés pour le test, y compris pour les git lancés par le module.
Object.assign(process.env, { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "protocol.file.allow", GIT_CONFIG_VALUE_0: "always" });
const git = (cwd, ...args) => execFileSync("git", ["-c", "protocol.file.allow=always", ...args], { cwd, env: gitEnv, stdio: "pipe" }).toString().trim();

async function tmp() {
  return fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-wt-")));
}

async function repo(dir, files = { "README.md": "x\n" }) {
  await fs.mkdir(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  for (const [name, body] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await fs.writeFile(path.join(dir, name), body);
  }
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "init");
  return dir;
}

const config = (fields = {}, extra = {}) => ({ ...resolveConfig({ project: { fields } }), ...extra });

test("noyau.json : forme Noyau et clés T3, sources de chaque valeur", () => {
  const t3 = parseConfigFile(JSON.stringify({ defaultThreadEnvMode: "worktree", worktreeSubmodules: "none", ignoreRepositories: ["old"], worktreeLayout: { create: "./mk.sh" }, scripts: [{ name: "Dev", command: "npm run dev", runOnSettle: true }] }), { name: "t3.json" });
  assert.deepEqual(t3.errors, []);
  assert.equal(t3.config.fields.defaultWorktree, true);
  assert.equal(t3.config.fields.submodules, "none");
  assert.equal(t3.config.layout.create, "./mk.sh");
  const bad = parseConfigFile(JSON.stringify({ worktrees: { location: "/x", folderName: "nope", branchPrefix: "../x" }, scripts: [{ name: "x" }] }));
  assert.equal(bad.errors.length, 4);
  assert.equal(bad.config.fields.location, undefined);
  const server = normalizeOverrides({ fields: { branchPrefix: "srv/", autoPull: true } }, { project: false }).value;
  const project = normalizeOverrides({ fields: { autoPull: false }, scripts: [{ id: "dev", name: "Dev local", command: "pnpm dev" }] }).value;
  const resolved = resolveConfig({ file: t3.config, server, project });
  assert.equal(resolved.branchPrefix, "srv/");
  assert.equal(resolved.sources.branchPrefix, "server");
  assert.equal(resolved.autoPull, false);
  assert.equal(resolved.sources.autoPull, "project");
  assert.equal(resolved.sources.submodules, "file");
  assert.equal(resolved.sources.folderName, "default");
  assert.equal(resolved.scripts.length, 1);
  assert.equal(resolved.scripts[0].command, "pnpm dev");
  assert.equal(resolved.scripts[0].origin, "local");
});

test("approbations : liées à la commande exacte", () => {
  const { config: file } = parseConfigFile(JSON.stringify({ worktrees: { layout: { create: "a" } }, scripts: [{ name: "Setup", command: "npm ci", runOnWorktreeCreate: true }, { name: "Manuel", command: "make" }] }));
  const resolved = resolveConfig({ file });
  const approvals = { "layout.create": commandHash("a"), "script.setup": commandHash("npm ci --old") };
  const state = approvalState(resolved, approvals);
  assert.deepEqual(state.map((item) => [item.key, item.approved]), [["layout.create", true], ["script.setup", false]]);
});

test("préfixe sémantique et squelette", () => {
  assert.equal(semanticPrefix("Corrige le crash au démarrage"), "fix/");
  assert.equal(semanticPrefix("Ajoute un bouton export"), "feat/");
  assert.equal(semanticPrefix("Mets à jour la documentation"), "docs/");
  const starter = starterConfig({ packageJson: { scripts: { dev: "vite", test: "node --test" } } });
  assert.deepEqual(starter.scripts.map((s) => s.name), ["Dev", "Tests"]);
});

test("readConfigFile préfère noyau.json à t3.json", async () => {
  const dir = await tmp();
  await fs.writeFile(path.join(dir, "t3.json"), JSON.stringify({ worktreeSubmodules: "none" }));
  assert.equal((await readConfigFile(dir)).name, "t3.json");
  await fs.writeFile(path.join(dir, "noyau.json"), JSON.stringify({ worktrees: { submodules: "top-level" } }));
  const read = await readConfigFile(dir);
  assert.equal(read.name, "noyau.json");
  assert.equal(read.config.fields.submodules, "top-level");
  await fs.rm(dir, { recursive: true, force: true });
});

test("dépôt unique : nommage, emplacement, fichiers copiés et liés, suffixe, retrait", async () => {
  const dir = await tmp();
  const main = await repo(path.join(dir, "app"), { "README.md": "x\n", "src/a.js": "1\n" });
  await fs.writeFile(path.join(main, ".env"), "A=1\n");
  await fs.mkdir(path.join(main, "node_modules", "lib"), { recursive: true });
  const cfg = config({ branchPrefix: "bot/", folderName: "{project}--{slug}", location: path.join(dir, "wts"), copyFiles: [".env"], linkFiles: ["node_modules"] });
  const first = await createProjectWorktree({ root: main, cwd: path.join(main, "src"), name: "Écran d'accueil", config: cfg, projectName: "Mon App" });
  assert.equal(first.branch, "bot/ecran-d-accueil");
  assert.equal(first.path, path.join(dir, "wts", "mon-app--ecran-d-accueil"));
  assert.equal(first.cwd, path.join(first.path, "src"));
  assert.equal(first.base, "main");
  assert.deepEqual(first.copied, [".env"]);
  assert.equal((await fs.lstat(path.join(first.path, "node_modules"))).isSymbolicLink(), true);
  assert.equal(git(main, "config", "branch.bot/ecran-d-accueil.noyauBase"), "main");
  const second = await createProjectWorktree({ root: main, name: "Écran d'accueil", config: cfg, projectName: "Mon App" });
  assert.equal(second.branch, "bot/ecran-d-accueil-2");
  await fs.writeFile(path.join(second.path, "README.md"), "modifié\n");
  await assert.rejects(removeProjectWorktree({ path: second.path }), /non commitées/);
  await removeProjectWorktree({ path: second.path, force: true });
  assert.equal(await fs.stat(second.path).catch(() => null), null);
  assert.ok(!git(main, "worktree", "list").includes("ecran-d-accueil-2"));
  await fs.rm(dir, { recursive: true, force: true });
});

test("nommage sémantique", async () => {
  const dir = await tmp();
  const main = await repo(path.join(dir, "app"));
  const result = await createProjectWorktree({ root: main, name: "crash", prompt: "Corrige le bug du login", config: config({ branchNaming: "semantic" }) });
  assert.equal(result.branch, "fix/crash");
  assert.equal(path.dirname(result.path), path.join(dir, ".noyau-worktrees"));
  await fs.rm(dir, { recursive: true, force: true });
});

test("sparse checkout : le worktree ne contient que les motifs, le dossier principal reste complet", async () => {
  const dir = await tmp();
  const main = await repo(path.join(dir, "mono"), { "apps/web/index.js": "w\n", "apps/api/index.js": "a\n", "sparse.txt": "/apps/web/\n/sparse.txt\n" });
  const result = await createProjectWorktree({ root: main, name: "web", config: config({ sparsePatternsPath: "sparse.txt" }) });
  assert.ok(await fs.stat(path.join(result.path, "apps/web/index.js")));
  assert.equal(await fs.stat(path.join(result.path, "apps/api/index.js")).catch(() => null), null);
  assert.ok(await fs.stat(path.join(main, "apps/api/index.js")));
  await fs.rm(dir, { recursive: true, force: true });
});

test("sous-modules : récursif par défaut, aucun sur demande", async () => {
  const dir = await tmp();
  const lib = await repo(path.join(dir, "lib"), { "lib.js": "l\n" });
  const main = await repo(path.join(dir, "app"));
  git(main, "submodule", "add", "-q", lib, "vendor/lib");
  git(main, "commit", "-qm", "sub");
  const withSub = await createProjectWorktree({ root: main, name: "a", config: config() });
  assert.ok(await fs.stat(path.join(withSub.path, "vendor/lib/lib.js")));
  const none = await createProjectWorktree({ root: main, name: "b", config: config({ submodules: "none" }) });
  assert.equal(await fs.stat(path.join(none.path, "vendor/lib/lib.js")).catch(() => null), null);
  await fs.rm(dir, { recursive: true, force: true });
});

test("multi-dépôts : découverte, ignorés, miroir avec fichiers liés, dépôt externe", async () => {
  const dir = await tmp();
  const project = path.join(dir, "projet");
  await repo(path.join(project, "web"));
  await repo(path.join(project, "services", "api"));
  await repo(path.join(project, "old"));
  await fs.writeFile(path.join(project, "notes.md"), "n\n");
  const external = await repo(path.join(dir, "ailleurs", "shared"));
  const found = await discoverRepositories(project, { ignore: ["old"], external: [external] });
  assert.deepEqual(found.map((r) => (r.kind === "external" ? r.name : r.rel)).sort(), ["services/api", "shared", "web"]);
  const cfg = config({ ignoreRepositories: ["old"] }, { externalRepositories: [external] });
  const result = await createProjectWorktree({ root: project, cwd: path.join(project, "web"), name: "multi", config: cfg });
  assert.equal(result.repositories.length, 3);
  assert.equal(git(path.join(result.path, "web"), "rev-parse", "--abbrev-ref", "HEAD"), "agent/multi");
  assert.equal(git(path.join(result.path, "services", "api"), "rev-parse", "--abbrev-ref", "HEAD"), "agent/multi");
  assert.equal(git(path.join(result.path, "shared"), "rev-parse", "--abbrev-ref", "HEAD"), "agent/multi");
  assert.equal((await fs.lstat(path.join(result.path, "notes.md"))).isSymbolicLink(), true);
  assert.equal(await fs.lstat(path.join(result.path, "old")).catch(() => null), null);
  assert.equal(result.cwd, path.join(result.path, "web"));
  const only = await createProjectWorktree({ root: project, name: "seul", config: cfg, repositories: ["web"] });
  assert.deepEqual(only.repositories.map((r) => r.rel), ["web"]);
  await removeProjectWorktree({ path: result.path, repositories: result.repositories });
  assert.ok(!git(path.join(project, "web"), "worktree", "list").includes("multi"));
  await fs.rm(dir, { recursive: true, force: true });
});

test("script de mise en page : refusé sans approbation, variables Noyau et T3, annulation si échec", async () => {
  const dir = await tmp();
  const main = await repo(path.join(dir, "app"));
  const create = 'git worktree add -q -b "$T3_WORKTREE_BRANCH" "$NOYAU_WORKTREE_PROJECT_PATH" && echo ok > "$NOYAU_WORKTREE_PROJECT_PATH/layout.txt"';
  const cfg = config({}, { layout: { create, remove: null } });
  await assert.rejects(createProjectWorktree({ root: main, name: "l", config: cfg }), (error) => error.code === "layout-not-approved");
  const result = await createProjectWorktree({ root: main, name: "l", config: cfg, approvals: { "layout.create": commandHash(create) } });
  assert.equal(result.layout, true);
  assert.equal((await fs.readFile(path.join(result.path, "layout.txt"), "utf8")).trim(), "ok");
  const failing = 'git worktree add -q -b "$T3_WORKTREE_BRANCH" "$T3_WORKTREE_PROJECT_PATH" && exit 3';
  await assert.rejects(createProjectWorktree({ root: main, name: "f", config: config({}, { layout: { create: failing } }), approvals: { "layout.create": commandHash(failing) } }), /code 3/);
  assert.ok(!git(main, "branch").includes("agent/f"));
  assert.equal(await fs.stat(path.join(dir, ".noyau-worktrees", "app-f")).catch(() => null), null);
  const env = layoutEnv({ projectRoot: "/p", wtRoot: "/w", projectPath: "/w", branch: "b", base: "", repositories: ["/p"] });
  assert.equal(env.T3_WORKTREE_BRANCH, "b");
  assert.equal(env.NOYAU_WORKTREE_ROOT, "/w");
  await fs.rm(dir, { recursive: true, force: true });
});

test("refus hors dépôt git", async () => {
  const dir = await tmp();
  await assert.rejects(createProjectWorktree({ root: dir, name: "x", config: config() }), /aucun dépôt/);
  await fs.rm(dir, { recursive: true, force: true });
});
