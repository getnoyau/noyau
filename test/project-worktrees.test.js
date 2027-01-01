// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { commandHash, parseConfigFile, resolveConfig, approvalState } from "../apps/server/project-config.js";
import { createProjectWorktree, layoutEnv } from "../apps/server/project-worktrees.js";

const gitEnv = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_NOSYSTEM: "1" };
// Local-path submodules: allowed for the test, including for the git calls made by the module.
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

test("approvals: bound to the exact command", () => {
  const { config: file } = parseConfigFile(JSON.stringify({ worktrees: { layout: { create: "a", remove: "rm -rf old" } }, scripts: [{ name: "Setup", command: "npm ci", runOnWorktreeCreate: true }, { name: "Manuel", command: "make" }] }));
  const resolved = resolveConfig({ file });
  const approvals = { "layout.create": commandHash("a"), "script.setup": commandHash("npm ci --old") };
  const state = approvalState(resolved, approvals);
  assert.deepEqual(state.map((item) => [item.key, item.approved]), [["layout.create", true], ["script.setup", false]], "no approval asked for layout.remove, which never runs");
});

test("single repo: naming, location, copied and linked files, suffix, removal", async () => {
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
  await fs.rm(dir, { recursive: true, force: true });
});

test("layout script: refused without approval, Noyau and T3 variables, rollback on failure", async () => {
  const dir = await tmp();
  const main = await repo(path.join(dir, "app"));
  const create = 'git worktree add -q -b "$T3_WORKTREE_BRANCH" "$NOYAU_WORKTREE_PROJECT_PATH" && echo ok > "$NOYAU_WORKTREE_PROJECT_PATH/layout.txt"';
  const cfg = config({}, { layout: { create } });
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

test("refusal outside a git repo", async () => {
  const dir = await tmp();
  await assert.rejects(createProjectWorktree({ root: dir, name: "x", config: config() }), /no git repository/);
  await fs.rm(dir, { recursive: true, force: true });
});
