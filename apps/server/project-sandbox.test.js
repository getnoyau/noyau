// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { bwrapArgs, commandDir, gitDirs, hiddenPaths, matchProject, migrateTrustedProjects, outerAccess, probeBwrap, projectFolders, sandboxCommand, verifiedCommonDir } from "./project-sandbox.js";
import { configureProjectExec, projectEnv, projectExecFile } from "./project-exec.js";

async function tempDir(t, prefix = "noyau-sandbox-", parent = os.tmpdir()) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(parent, prefix)));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

const pairs = (args, flag) => args.flatMap((arg, index) => (arg === flag ? [args[index + 1]] : []));

test("bwrap argv: read-only system, secrets masked, project writable, network unchanged", () => {
  const exists = () => true;
  const isDir = (item) => !item.endsWith(".json");
  const args = bwrapArgs({ writable: ["/work/app", "/work/app/.git"], hidden: ["/srv/noyau-data", "/home/u/.ssh", "/home/u/.claude.json"], cwd: "/work/app/src", exists, isDir });
  assert.deepEqual(args.slice(0, 12), ["--die-with-parent", "--unshare-pid", "--unshare-ipc", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp"]);
  assert.ok(!args.includes("--unshare-net") && !args.includes("--unshare-all"), "network stays open");
  assert.deepEqual(pairs(args, "--tmpfs"), ["/tmp", "/srv/noyau-data", "/home/u/.ssh"]);
  assert.deepEqual(pairs(args, "--ro-bind").slice(1), ["/dev/null"]);
  assert.equal(args[args.indexOf("/dev/null") + 1], "/home/u/.claude.json");
  assert.deepEqual(pairs(args, "--bind"), ["/work/app", "/work/app/.git"]);
  assert.deepEqual(args.slice(-2), ["--chdir", "/work/app/src"]);
});

test("bwrap argv: a project inside a masked folder stays accessible, a secret inside the project stays masked", () => {
  const args = bwrapArgs({ writable: ["/data/scratch/a", "/home/u"], hidden: ["/data", "/home/u/.ssh", "/missing"], readable: ["/data/mirrors/p.git"], exists: (item) => item !== "/missing", isDir: () => true });
  const at = (flag, value) => args.findIndex((arg, index) => arg === flag && args[index + 1] === value);
  // Masks come after the home-folder bind (so .ssh stays hidden) and are followed by the project inside the data folder.
  assert.ok(at("--bind", "/home/u") < at("--tmpfs", "/home/u/.ssh"));
  assert.ok(at("--tmpfs", "/data") < args.lastIndexOf("/data/scratch/a") - 1);
  assert.equal(pairs(args, "--bind").filter((item) => item === "/data/scratch/a").length, 2);
  assert.ok(at("--ro-bind", "/data/mirrors/p.git") > at("--tmpfs", "/data"));
  assert.ok(!args.includes("/missing"));
});

test("masked: Noyau data folder, ~/.ssh and claude/codex/gh/cloud credentials", () => {
  const hidden = hiddenPaths({ dataDir: "/srv/noyau/.data", home: "/home/u" });
  for (const item of ["/srv/noyau/.data", "/home/u/.ssh", "/home/u/.claude", "/home/u/.claude.json", "/home/u/.codex", "/home/u/.config/gh", "/home/u/.aws", "/home/u/.config/gcloud", "/home/u/.git-credentials", "/home/u/.local/share/noyau"]) {
    assert.ok(hidden.includes(item), item);
  }
});

test("target folder: cwd, or git -C before the subcommand (not git log -C)", () => {
  assert.equal(commandDir("git", ["-C", "/a/b", "status"]), "/a/b");
  assert.equal(commandDir("git", ["-c", "x=y", "-C", "rel", "status"], { cwd: "/base" }), "/base/rel");
  assert.equal(commandDir("git", ["log", "-C", "/nope"], { cwd: "/repo" }), "/repo");
  assert.equal(commandDir("npm", ["run", "dev"], { cwd: "/p" }), "/p");
  assert.equal(commandDir("git", ["clone", "src", "dst"]), null);
});

test("git common dir and worktrees found on disk, without running git", async (t) => {
  const root = await tempDir(t);
  const repo = path.join(root, "app");
  execFileSync("git", ["init", "-q", repo]);
  execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init"]);
  const linked = path.join(root, ".noyau-worktrees", "app-x");
  execFileSync("git", ["-C", repo, "worktree", "add", "-q", "-b", "x", linked]);
  const found = gitDirs(path.join(linked));
  assert.equal(found.top, linked);
  assert.equal(found.common, path.join(repo, ".git"));
  const writable = projectFolders({ dir: linked, rootPath: repo }).writable;
  for (const item of [repo, path.join(repo, ".git"), linked, path.join(root, ".noyau-worktrees")]) assert.ok(writable.includes(item), item);
  assert.ok(!writable.includes(root));
});

test("trusted project, outside a project or bwrap missing: command unchanged", () => {
  const base = { bwrap: { available: true, binary: "bwrap" }, dataDir: "/data", home: "/home/u" };
  const options = { cwd: "/p", env: { A: "1" } };
  assert.equal(sandboxCommand("npm", ["test"], options, { ...base, policyFor: () => ({ trusted: true }) }).sandboxed, false);
  assert.equal(sandboxCommand("npm", ["test"], options, { ...base, policyFor: () => null }).sandboxed, false);
  const missing = sandboxCommand("npm", ["test"], options, { ...base, bwrap: { available: false, reason: "missing" }, policyFor: () => ({ trusted: false }) });
  assert.deepEqual(missing, { file: "npm", args: ["test"], options, sandboxed: false });
  const wrapped = sandboxCommand("npm", ["test"], options, { ...base, policyFor: () => ({ trusted: false, rootPath: null }) });
  assert.equal(wrapped.file, "bwrap");
  assert.deepEqual(wrapped.args.slice(-3), ["--", "npm", "test"]);
  assert.equal(wrapped.options.env.A, "1");
  assert.equal(wrapped.options.env.npm_config_cache, "/tmp/.npm");
  const shell = sandboxCommand("echo", ["hi"], { cwd: "/p", shell: true }, { ...base, policyFor: () => ({ trusted: false }) });
  assert.deepEqual(shell.args.slice(-4), ["--", "/bin/sh", "-c", "echo hi"]);
  assert.equal(shell.options.shell, false);
});

test("bwrap missing or refused: negative probe with the reason", async () => {
  const missing = await probeBwrap({ run: async () => { throw Object.assign(new Error("spawn bwrap ENOENT"), { code: "ENOENT" }); } });
  assert.equal(missing.available, false);
  if (process.platform === "linux") assert.equal(missing.reason, "missing");
  const refused = await probeBwrap({ run: async () => { throw Object.assign(new Error("failed"), { code: 1, stderr: "bwrap: setting up uid map: Permission denied" }); } });
  if (process.platform === "linux") assert.equal(refused.reason, "refused");
  const ok = await probeBwrap({ run: async () => ({ stdout: "" }) });
  assert.equal(ok.available, process.platform === "linux");
});

test("target project: the most specific folder wins", () => {
  const a = { id: "a", dirs: ["/w/app"] };
  const b = { id: "b", dirs: ["/w/app/packages/b", "/w/other"] };
  assert.equal(matchProject([a, b], "/w/app/src").entry.id, "a");
  assert.equal(matchProject([a, b], "/w/app/packages/b/src").entry.id, "b");
  assert.equal(matchProject([a, b], "/w/app/packages/b/src").base, "/w/app/packages/b");
  assert.equal(matchProject([a, b], "/w/apple"), null);
});

test("migration: existing projects become trusted only once, new ones stay isolated", () => {
  const before = { p1: { name: "a" }, p2: { name: "b", trustedCommands: false } };
  assert.deepEqual(migrateTrustedProjects(before, { migrated: false }), [["p1", { name: "a", trustedCommands: true }]]);
  assert.deepEqual(migrateTrustedProjects({ p3: { name: "new" } }, { migrated: true }), []);
});

test("real sandbox: writes in the project, sees neither Noyau data nor ~/.ssh", async (t) => {
  if (!(await probeBwrap()).available) return t.skip("bwrap unavailable");
  const root = await tempDir(t);
  const project = path.join(root, "project");
  const dataDir = path.join(root, "data");
  const home = path.join(root, "home");
  await fs.mkdir(project); await fs.mkdir(dataDir); await fs.mkdir(path.join(home, ".ssh"), { recursive: true });
  await fs.writeFile(path.join(dataDir, "secret"), "s");
  await fs.writeFile(path.join(home, ".ssh", "id_ed25519"), "k");
  await fs.writeFile(path.join(root, "outside"), "o");
  configureProjectExec({ sandbox: { bwrap: { available: true, binary: "bwrap" }, dataDir, home, policyFor: (dir) => (dir.startsWith(project) ? { trusted: false, rootPath: project } : null) } });
  t.after(() => configureProjectExec({}));
  // The test folder sits in /tmp, which is private in the sandbox: the host file is neither visible nor changed.
  const script = `echo ok > written; ls "${dataDir}"; ls "${home}/.ssh"; cat "${root}/outside" 2>/dev/null || echo hidden; echo x > "${root}/outside" 2>/dev/null`;
  const { stdout } = await projectExecFile("/bin/sh", ["-c", script], { cwd: project });
  assert.equal(await fs.readFile(path.join(project, "written"), "utf8"), "ok\n");
  assert.equal(stdout.trim(), "hidden");
  assert.equal(await fs.readFile(path.join(root, "outside"), "utf8"), "o");
  // Outside any project the command runs as before.
  await projectExecFile("/bin/sh", ["-c", `echo free > "${root}/outside"`], { cwd: root });
  assert.equal(await fs.readFile(path.join(root, "outside"), "utf8"), "free\n");
});

test("real sandbox: git commit from a worktree writes to the common repository", async (t) => {
  if (!(await probeBwrap()).available) return t.skip("bwrap unavailable");
  const root = await tempDir(t);
  const repo = path.join(root, "app");
  execFileSync("git", ["init", "-q", repo]);
  const id = ["-c", "user.name=t", "-c", "user.email=t@t"];
  execFileSync("git", ["-C", repo, ...id, "commit", "-q", "--allow-empty", "-m", "init"]);
  const linked = path.join(root, ".noyau-worktrees", "app-x");
  execFileSync("git", ["-C", repo, "worktree", "add", "-q", "-b", "x", linked]);
  configureProjectExec({ sandbox: { bwrap: { available: true, binary: "bwrap" }, dataDir: path.join(root, "data"), home: path.join(root, "home"), policyFor: () => ({ trusted: false, rootPath: repo }) } });
  t.after(() => configureProjectExec({}));
  await fs.writeFile(path.join(linked, "a.txt"), "a");
  await projectExecFile("git", ["-C", linked, "add", "a.txt"]);
  await projectExecFile("git", ["-C", linked, ...id, "commit", "-q", "-m", "from sandbox"]);
  assert.equal(execFileSync("git", ["-C", repo, "log", "-1", "--format=%s", "x"], { encoding: "utf8" }).trim(), "from sandbox");
});

test("real sandbox: separate folder created in the location chosen by the project", async (t) => {
  if (!(await probeBwrap()).available) return t.skip("bwrap unavailable");
  const root = await tempDir(t);
  const repo = path.join(root, "app");
  const location = path.join(root, "elsewhere", "wt");
  execFileSync("git", ["init", "-q", repo]);
  execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "init"]);
  await fs.mkdir(location, { recursive: true });
  configureProjectExec({ sandbox: { bwrap: { available: true, binary: "bwrap" }, dataDir: path.join(root, "data"), home: path.join(root, "home"), policyFor: () => ({ trusted: false, rootPath: repo, extra: [location] }) } });
  t.after(() => configureProjectExec({}));
  await projectExecFile("git", ["-C", repo, "worktree", "add", "-q", "-b", "y", path.join(location, "app-y")]);
  assert.ok((await fs.stat(path.join(location, "app-y", ".git"))).isFile());
  // Without the location, nothing reaches the host folder (the test root sits in the sandbox's private /tmp).
  configureProjectExec({ sandbox: { bwrap: { available: true, binary: "bwrap" }, dataDir: path.join(root, "data"), home: path.join(root, "home"), policyFor: () => ({ trusted: false, rootPath: repo }) } });
  await projectExecFile("git", ["-C", repo, "worktree", "add", "-q", "-b", "z", path.join(location, "app-z")]).catch(() => {});
  await assert.rejects(fs.stat(path.join(location, "app-z")));
});

test("real sandbox: a new project's clone reads the masked mirror and writes only in its folder", async (t) => {
  if (!(await probeBwrap()).available) return t.skip("bwrap unavailable");
  const root = await tempDir(t);
  const dataDir = path.join(root, "data");
  const seed = path.join(root, "seed");
  const mirror = path.join(dataDir, "git-mirrors", "project-x.git");
  const target = path.join(root, "new-project");
  execFileSync("git", ["init", "-q", "-b", "main", seed]);
  await fs.writeFile(path.join(seed, "README"), "hi");
  execFileSync("git", ["-C", seed, "add", "README"]);
  execFileSync("git", ["-C", seed, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init"]);
  execFileSync("git", ["clone", "-q", "--bare", seed, mirror]);
  await fs.writeFile(path.join(dataDir, "secret"), "s");
  await fs.mkdir(target);
  configureProjectExec({ sandbox: { bwrap: { available: true, binary: "bwrap" }, dataDir, home: path.join(root, "home"), policyFor: (dir) => (dir === target ? { trusted: false, rootPath: target, readable: [mirror] } : null) } });
  t.after(() => configureProjectExec({}));
  await projectExecFile("git", ["clone", "--quiet", "--branch", "main", "--", mirror, target], { cwd: target });
  assert.equal(await fs.readFile(path.join(target, "README"), "utf8"), "hi");
  const { stdout } = await projectExecFile("/bin/sh", ["-c", `cat "${dataDir}/secret" 2>/dev/null || echo hidden; touch "${mirror}/HACK" 2>/dev/null || echo readonly`], { cwd: target });
  assert.deepEqual(stdout.trim().split("\n"), ["hidden", "readonly"]);
});

const commitId = ["-c", "user.name=t", "-c", "user.email=t@t"];
function gitRepo(dir) {
  execFileSync("git", ["init", "-q", dir]);
  execFileSync("git", ["-C", dir, ...commitId, "commit", "-q", "--allow-empty", "-m", "init"]);
  return dir;
}

test("a project's own .git entry never opens a folder that does not know it", async (t) => {
  const root = await tempDir(t);
  const secret = path.join(root, "secret");
  await fs.mkdir(secret);
  const project = path.join(root, "project");
  await fs.mkdir(project);
  await fs.writeFile(path.join(project, ".git"), `gitdir: ${secret}\n`);
  assert.deepEqual(projectFolders({ dir: project, rootPath: project }).writable, [project]);
  await fs.rm(path.join(project, ".git"));
  await fs.symlink(secret, path.join(project, ".git"));
  assert.deepEqual(projectFolders({ dir: project, rootPath: project }).writable, [project]);
  assert.equal(verifiedCommonDir(project), null);
  // A link to another repository inside the project.
  const other = gitRepo(path.join(root, "other"));
  await fs.symlink(other, path.join(project, "link"));
  assert.deepEqual(projectFolders({ dir: path.join(project, "link"), rootPath: project }).writable, [project]);
});

test("a submodule keeps its Git folder in the parent repository", async (t) => {
  const root = await tempDir(t);
  const library = gitRepo(path.join(root, "library"));
  const parent = gitRepo(path.join(root, "parent"));
  execFileSync("git", ["-C", parent, "-c", "protocol.file.allow=always", "submodule", "--quiet", "add", library, "lib"]);
  const writable = projectFolders({ dir: path.join(parent, "lib"), rootPath: path.join(parent, "lib") }).writable;
  assert.deepEqual(writable, [path.join(parent, "lib"), path.join(parent, ".git", "modules", "lib")]);
});

test("real sandbox: another project's separate folder next to this one's stays read-only", async (t) => {
  if (!(await probeBwrap()).available) return t.skip("bwrap unavailable");
  const root = await tempDir(t);
  const [mine, theirs] = ["mine", "theirs"].map((name) => gitRepo(path.join(root, name)));
  const folder = path.join(root, ".noyau-worktrees");
  execFileSync("git", ["-C", mine, "worktree", "add", "-q", "-b", "a", path.join(folder, "mine-a")]);
  execFileSync("git", ["-C", theirs, "worktree", "add", "-q", "-b", "a", path.join(folder, "theirs-a")]);
  configureProjectExec({ sandbox: { bwrap: { available: true, binary: "bwrap" }, dataDir: path.join(root, "data"), home: path.join(root, "home"), policyFor: () => ({ trusted: false, rootPath: mine }) } });
  t.after(() => configureProjectExec({}));
  await projectExecFile("/bin/sh", ["-c", `touch "${folder}/mine-a/ok"; touch "${folder}/theirs-a/no" 2>/dev/null; true`], { cwd: mine });
  assert.ok(await fs.stat(path.join(folder, "mine-a", "ok")));
  await assert.rejects(fs.stat(path.join(folder, "theirs-a", "no")));
  await projectExecFile("git", ["-C", mine, "worktree", "add", "-q", "-b", "b", path.join(folder, "mine-b")]);
  await projectExecFile("git", ["-C", mine, "worktree", "remove", "--force", path.join(folder, "mine-a")]);
  await assert.rejects(fs.stat(path.join(folder, "mine-a")));
});

test("project commands do not inherit Noyau's environment beyond what they need", () => {
  const source = { PATH: "/usr/bin", HOME: "/home/u", HTTPS_PROXY: "http://proxy:3128", NOYAU_TOKEN: "t", NOYAU_TLS_KEY: "/k", OPENAI_API_KEY: "o", GITLAB_TOKEN: "g", SSH_AUTH_SOCK: "/s" };
  const given = { ...source, PORT: "5310", NODE_OPTIONS: "--max-old-space-size=512" };
  assert.deepEqual(projectEnv(given, { sandboxed: true, source }), { PATH: "/usr/bin", HOME: "/home/u", HTTPS_PROXY: "http://proxy:3128", PORT: "5310", NODE_OPTIONS: "--max-old-space-size=512" });
  const { NOYAU_TOKEN: _token, NOYAU_TLS_KEY: _key, ...rest } = given;
  assert.deepEqual(projectEnv(given, { source }), rest);
  assert.equal(projectEnv({ ...source, NOYAU_TOKEN: "own" }, { source }).NOYAU_TOKEN, "own");
});

test("a project command runs without Noyau's secrets, whether or not options.env is given", async (t) => {
  const previous = process.env.NOYAU_TOKEN;
  process.env.NOYAU_TOKEN = "must-stay-inside";
  t.after(() => { if (previous === undefined) delete process.env.NOYAU_TOKEN; else process.env.NOYAU_TOKEN = previous; configureProjectExec(); });
  configureProjectExec();
  for (const options of [{}, { env: { ...process.env } }]) {
    const { stdout } = await projectExecFile(process.execPath, ["-p", "String(process.env.NOYAU_TOKEN)"], options);
    assert.equal(stdout.trim(), "undefined");
  }
});

test("what a command needs from a repository larger than its project", () => {
  assert.equal(outerAccess("npm", ["test"]), "read");
  assert.equal(outerAccess("/bin/sh", ["-c", "git config x y"]), "read");
  assert.equal(outerAccess("git", ["-C", "/a", "-c", "core.quotePath=false", "commit", "-m", "config"]), "git");
  assert.equal(outerAccess("git", ["worktree", "add", "/x"]), "git");
  assert.equal(outerAccess("git", ["-C", "/a", "worktree", "remove", "/x"]), "all");
  assert.equal(outerAccess("/usr/bin/git", ["config", "branch.x.merge", "refs/heads/x"]), "all");
});

test("a project inside a larger repository: only its folder is writable, plus what Git needs", async (t) => {
  const root = await tempDir(t);
  const outer = gitRepo(path.join(root, "mono"));
  const project = path.join(outer, "packages", "app");
  await fs.mkdir(project, { recursive: true });
  const common = path.join(outer, ".git");
  assert.deepEqual(projectFolders({ dir: project, rootPath: project, outer: "read" }), { writable: [project], guarded: [common] });
  assert.deepEqual(projectFolders({ dir: project, rootPath: project, outer: "git" }), { writable: [project, common], guarded: [common] });
  // The whole repository is the project: nothing changes.
  assert.deepEqual(projectFolders({ dir: project, rootPath: outer, outer: "read" }), { writable: [outer, common], guarded: [] });
  // The separate folder of one of its agents, opened on the same package.
  const linked = path.join(root, ".noyau-worktrees", "mono-a");
  execFileSync("git", ["-C", outer, "worktree", "add", "-q", "-b", "a", linked]);
  const inside = path.join(linked, "packages", "app");
  await fs.mkdir(inside, { recursive: true });
  const agent = projectFolders({ dir: inside, rootPath: project, extra: [inside], outer: "read" });
  assert.deepEqual(agent.writable.sort(), [inside, linked, project].sort());
  // Even when the project starts a repository of its own.
  execFileSync("git", ["init", "-q", project]);
  assert.ok(!projectFolders({ dir: inside, rootPath: project, extra: [inside], outer: "read" }).writable.includes(common));
  assert.deepEqual(projectFolders({ dir: inside, rootPath: project, extra: [inside], outer: "git" }).guarded, [common]);
  await fs.rm(path.join(project, ".git"), { recursive: true });
  // A link to the project's folder does not open the repository either.
  const alias = path.join(root, "alias");
  await fs.symlink(project, alias);
  assert.deepEqual(projectFolders({ dir: alias, rootPath: alias, outer: "read" }).writable, [alias]);
});

test("real sandbox: an untrusted project inside a larger repository leaves the rest of it alone", async (t) => {
  if (!(await probeBwrap()).available) return t.skip("bwrap unavailable");
  // Not in /tmp, private in the sandbox: here the rest of the repository stays visible.
  const root = await tempDir(t, "noyau-sandbox-", "/var/tmp");
  const outer = path.join(root, "mono");
  const project = path.join(outer, "packages", "app");
  await fs.mkdir(project, { recursive: true });
  await fs.writeFile(path.join(outer, "README"), "outer");
  await fs.writeFile(path.join(project, "index.js"), "1");
  execFileSync("git", ["init", "-q", "-b", "main", outer]);
  execFileSync("git", ["-C", outer, "add", "."]);
  execFileSync("git", ["-C", outer, ...commitId, "commit", "-q", "-m", "init"]);
  const folder = path.join(root, ".noyau-worktrees");
  const [mine, theirs] = ["mono-mine", "mono-theirs"].map((name) => path.join(folder, name));
  for (const item of [mine, theirs]) execFileSync("git", ["-C", outer, "worktree", "add", "-q", "-b", path.basename(item), item]);
  const agent = path.join(mine, "packages", "app");
  const config = await fs.readFile(path.join(outer, ".git", "config"), "utf8");
  configureProjectExec({ sandbox: { bwrap: { available: true, binary: "bwrap" }, dataDir: path.join(root, "data"), home: path.join(root, "home"), policyFor: (dir) => ({ trusted: false, rootPath: project, extra: [dir.startsWith(mine) ? agent : project] }) } });
  t.after(() => configureProjectExec({}));

  const attempts = [`${outer}/README`, `${outer}/new`, `${outer}/.git/config`, `${outer}/.git/new`, `${outer}/.git/hooks/pre-commit`, `${theirs}/README`, `${folder}/new`];
  const script = `${attempts.map((file) => `echo x >> "${file}"`).join("; ")}; echo ok > built; true`;
  await projectExecFile("/bin/sh", ["-c", script], { cwd: project });
  assert.equal(await fs.readFile(path.join(project, "built"), "utf8"), "ok\n");
  assert.equal(await fs.readFile(path.join(outer, "README"), "utf8"), "outer");
  assert.equal(await fs.readFile(path.join(theirs, "README"), "utf8"), "outer");
  assert.equal(await fs.readFile(path.join(outer, ".git", "config"), "utf8"), config);
  for (const file of [attempts[1], attempts[3], attempts[4], attempts[6]]) await assert.rejects(fs.stat(file), undefined, file);

  // A hook of the repository that runs the project's own code gets the same limits.
  await fs.writeFile(path.join(outer, ".git", "hooks", "pre-commit"), `#!/bin/sh\necho x >> "${outer}/.git/config"\necho x > "${outer}/.git/hooks/post-commit"\necho x >> "${theirs}/README"\necho x >> "${outer}/.git/worktrees/mono-theirs/HEAD"\necho x >> "${outer}/README"\nexit 0\n`, { mode: 0o755 });
  const commit = async (cwd, message) => {
    await projectExecFile("git", ["-C", cwd, "add", "."]);
    await projectExecFile("git", ["-C", cwd, ...commitId, "commit", "-q", "-m", message]);
  };
  await commit(project, "from the project");
  await fs.writeFile(path.join(agent, "index.js"), "2");
  await commit(agent, "from the agent");
  const subject = (branch) => execFileSync("git", ["-C", outer, "log", "-1", "--format=%s", branch], { encoding: "utf8" }).trim();
  assert.equal(subject("main"), "from the project");
  assert.equal(subject("mono-mine"), "from the agent");
  assert.equal(await fs.readFile(path.join(outer, ".git", "config"), "utf8"), config);
  assert.equal(await fs.readFile(path.join(outer, "README"), "utf8"), "outer");
  assert.equal(await fs.readFile(path.join(theirs, "README"), "utf8"), "outer");
  assert.equal(await fs.readFile(path.join(outer, ".git", "worktrees", "mono-theirs", "HEAD"), "utf8"), "ref: refs/heads/mono-theirs\n");
  await assert.rejects(fs.stat(path.join(outer, ".git", "hooks", "post-commit")));

  // What Noyau asks of Git still works from the project's folder.
  await projectExecFile("git", ["-C", project, "config", "branch.main.noyauBase", "main"]);
  await projectExecFile("git", ["-C", project, "worktree", "add", "-q", "-b", "late", path.join(folder, "mono-late")]);
  await projectExecFile("git", ["-C", project, "worktree", "remove", "--force", path.join(folder, "mono-late")]);
  await assert.rejects(fs.stat(path.join(folder, "mono-late")));
});
