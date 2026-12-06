// SPDX-License-Identifier: AGPL-3.0-only
// Agent worktrees according to noyau.json: one repository, several repositories (unversioned project folder, external repositories),
// submodules, sparse checkout, copied or linked files, approved layout script.
import fs from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import os from "node:os";
import path from "node:path";
import { projectExecFile, projectSpawn } from "./project-exec.js";
import { DEFAULTS, branchName, expandHome, folderName, isApproved, slugify } from "./project-config.js";

// Project folders are agent-writable: their git config and hooks run as the agent user when isolation is on.
const execFileAsync = projectExecFile;
const SKIP_DIRS = new Set(["node_modules", ".git", ".noyau-worktrees", "dist", "build", "target", "vendor", ".venv", "venv", "__pycache__"]);
const LAYOUT_TIMEOUT_MS = 10 * 60_000;
export const MAX_AUTO_SELECTED = 8;

const exists = (file) => fs.lstat(file).then(() => true, () => false);
// git prints resolved paths (/private/var on macOS): folders compared with its output are resolved too.
const resolved = (dir) => fs.realpath(path.resolve(dir)).catch(() => path.resolve(dir));
const git = (run) => (cwd, args, { timeout = 60_000, allowFail = false } = {}) => run("git", args, { cwd, timeout, maxBuffer: 8 * 1024 * 1024 })
  .then(({ stdout }) => String(stdout).trim(), (error) => { if (allowFail) return null; throw error; });

export async function repoTop(dir, run = execFileAsync) {
  return git(run)(dir, ["rev-parse", "--show-toplevel"], { timeout: 5000, allowFail: true });
}

// .git as a file: submodule or worktree of another repository. Worktrees are ignored (like T3).
async function repoKind(dir) {
  const dotgit = path.join(dir, ".git");
  const stat = await fs.lstat(dotgit).catch(() => null);
  if (!stat) return null;
  if (stat.isDirectory()) return "repo";
  const pointer = await fs.readFile(dotgit, "utf8").catch(() => "");
  if (/[\\/]worktrees[\\/]/.test(pointer)) return "worktree";
  return /[\\/]modules[\\/]/.test(pointer) ? "submodule" : "repo";
}

async function hasCommits(dir, run) {
  return Boolean(await git(run)(dir, ["rev-parse", "--verify", "--quiet", "HEAD"], { timeout: 5000, allowFail: true }));
}

async function listSubmodules(dir, run = execFileAsync) {
  if (!(await exists(path.join(dir, ".gitmodules")))) return [];
  const out = await git(run)(dir, ["config", "--file", ".gitmodules", "--get-regexp", "^submodule\\..*\\.path$"], { timeout: 5000, allowFail: true });
  return String(out || "").split("\n").filter(Boolean).map((line) => line.split(/\s+/).slice(1).join(" "));
}

// Repositories covered by a project: the root if it is a repository; otherwise one level below, plus one level
// inside unversioned folders (src/, packages/); plus noyau.json includes and external folders.
export async function discoverRepositories(root, { ignore = [], include = [], external = [], run = execFileAsync, home = os.homedir() } = {}) {
  const resolvedRoot = await resolved(root);
  const found = new Map();
  const add = async (dir, kind) => {
    const abs = path.resolve(dir);
    if (found.has(abs)) return;
    const rel = path.relative(resolvedRoot, abs);
    const inside = rel && !rel.startsWith("..") && !path.isAbsolute(rel);
    const relPosix = inside ? rel.split(path.sep).join("/") : null;
    if (relPosix && ignore.some((pattern) => relPosix === pattern || relPosix.startsWith(`${pattern}/`))) return;
    found.set(abs, { path: abs, rel: abs === resolvedRoot ? "." : relPosix, name: path.basename(abs), kind, hasCommits: await hasCommits(abs, run) });
  };
  const top = await repoTop(resolvedRoot, run);
  if (top && path.resolve(top) === resolvedRoot) {
    await add(resolvedRoot, "root");
  } else if (!top) {
    const level = async (dir, depth) => {
      const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
        const child = path.join(dir, entry.name);
        const kind = await repoKind(child);
        if (kind === "repo") await add(child, "nested");
        else if (!kind && depth === 0) await level(child, 1);
      }
    };
    await level(resolvedRoot, 0);
  }
  for (const rel of include) {
    const dir = path.join(resolvedRoot, rel);
    if (await repoKind(dir) === "repo" || (await repoTop(dir, run)) === dir) await add(dir, "nested");
  }
  for (const value of external) {
    const dir = path.resolve(expandHome(value, home));
    const repoRoot = await repoTop(dir, run);
    if (repoRoot) await add(repoRoot, "external");
  }
  const list = [...found.values()];
  for (const repo of list) repo.submodules = await listSubmodules(repo.path, run);
  return list;
}

async function currentBranch(dir, run) {
  const branch = await git(run)(dir, ["rev-parse", "--abbrev-ref", "HEAD"], { timeout: 5000, allowFail: true });
  return branch && branch !== "HEAD" ? branch : null;
}

async function branchExists(dir, branch, run) {
  return Boolean(await git(run)(dir, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], { timeout: 5000, allowFail: true }));
}

async function copyInto(source, target, list, linked) {
  const done = [];
  for (const rel of list) {
    const from = path.join(source, rel);
    const to = path.join(target, rel);
    if (!(await exists(from)) || (await exists(to))) continue;
    await fs.mkdir(path.dirname(to), { recursive: true });
    if (linked) await fs.symlink(from, to, (await fs.stat(from)).isDirectory() ? "dir" : "file");
    // Copy-on-write when the file system allows it (btrfs, xfs, APFS): node_modules copied instantly.
    else await fs.cp(from, to, { recursive: true, preserveTimestamps: true, mode: fsConstants.COPYFILE_FICLONE });
    done.push(rel);
  }
  return done;
}

async function applySparse(repoDir, target, patternsPath, run, warnings) {
  const file = path.join(repoDir, patternsPath);
  const patterns = await fs.readFile(file, "utf8").catch(() => null);
  if (patterns === null) { warnings.push(`Sparse checkout skipped: ${patternsPath} not found in ${path.basename(repoDir)}.`); return false; }
  const g = git(run);
  // Worktree-specific setting: the main folder keeps its full checkout.
  await g(repoDir, ["config", "extensions.worktreeConfig", "true"]);
  const list = patterns.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
  if (!list.length) { warnings.push(`Sparse checkout skipped: ${patternsPath} is empty.`); return false; }
  await g(target, ["sparse-checkout", "set", "--no-cone", "--", ...list], { timeout: 120_000 });
  return true;
}

async function initSubmodules(target, mode, run, warnings) {
  if (mode === "none" || !(await exists(path.join(target, ".gitmodules")))) return false;
  const args = ["submodule", "update", "--init", ...(mode === "recursive" ? ["--recursive"] : [])];
  const ok = await git(run)(target, args, { timeout: 10 * 60_000, allowFail: true });
  if (ok === null) warnings.push(`Submodules not fetched in ${path.basename(target)}: run "git submodule update --init" in this folder.`);
  return ok !== null;
}

// A linked worktree on the branch, for one repository.
async function addWorktree({ repoDir, target, branch, base, config, run, warnings, reuse = false }) {
  const g = git(run);
  const sparse = config.sparsePatternsPath;
  const exists_ = await branchExists(repoDir, branch, run);
  if (exists_ && !reuse) throw new Error(`Branch ${branch} already exists in ${path.basename(repoDir)}.`);
  const args = ["worktree", "add", ...(sparse ? ["--no-checkout"] : []), ...(exists_ ? [target, branch] : ["-b", branch, target, base || "HEAD"])];
  await g(repoDir, args, { timeout: 120_000 });
  if (sparse) {
    await applySparse(repoDir, target, sparse, run, warnings);
    // Without a valid pattern, the same read-tree does a full checkout.
    await g(target, ["read-tree", "-mu", "HEAD"], { timeout: 120_000 });
  }
  await initSubmodules(target, config.submodules, run, warnings);
  if (base) await g(repoDir, ["config", `branch.${branch}.noyauBase`, base], { allowFail: true });
}

const LOCKS = new Map();
async function serialized(key, task) {
  const previous = LOCKS.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => { release = resolve; });
  LOCKS.set(key, previous.then(() => current));
  await previous;
  try { return await task(); } finally { release(); if (LOCKS.get(key) === current) LOCKS.delete(key); }
}

function runShell(command, { cwd, env = {}, timeout = LAYOUT_TIMEOUT_MS, spawnImpl = projectSpawn } = {}) {
  return new Promise((resolve) => {
    const shell = process.platform === "win32" ? ["cmd.exe", ["/d", "/s", "/c", command]] : ["/bin/sh", ["-c", command]];
    const child = spawnImpl(shell[0], shell[1], { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    const append = (chunk) => { log = (log + String(chunk)).slice(-20_000); };
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    const timer = setTimeout(() => { append("\nTimed out.\n"); child.kill("SIGKILL"); }, timeout);
    child.on("error", (error) => { clearTimeout(timer); resolve({ code: -1, log: `${log}${error.message}` }); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ code: code ?? -1, log }); });
  });
}

// Files outside repositories in an unversioned project folder: linked, hence shared between agents (like T3).
async function linkPlainFiles(projectRoot, wtRoot, repos) {
  const repoRels = repos.filter((repo) => repo.rel && repo.rel !== ".").map((repo) => repo.rel);
  const walk = async (rel) => {
    const dir = path.join(projectRoot, rel);
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.name === ".git" || entry.name === ".noyau-worktrees") continue;
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (repoRels.includes(childRel)) continue;
      // A repository not retained (ignored, no commit) is not linked: the agent would write in the main folder.
      if (entry.isDirectory() && (await repoKind(path.join(dir, entry.name)))) continue;
      const target = path.join(wtRoot, childRel);
      if (repoRels.some((repoRel) => repoRel.startsWith(`${childRel}/`))) { await fs.mkdir(target, { recursive: true }); await walk(childRel); continue; }
      if (!(await exists(target))) await fs.symlink(path.join(projectRoot, childRel), target);
    }
  };
  await walk("");
}

// A worktree folder nested in the repository must not show up as untracked there.
async function excludeFromRepo(repo, rel, run) {
  const file = await git(run)(repo, ["rev-parse", "--git-path", "info/exclude"], { allowFail: true });
  if (!file) return;
  const target = path.resolve(repo, String(file).trim());
  const line = `/${rel.split(path.sep).join("/")}/`;
  const current = await fs.readFile(target, "utf8").catch(() => "");
  if (current.split("\n").includes(line)) return;
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.appendFile(target, `${current && !current.endsWith("\n") ? "\n" : ""}${line}\n`);
}

function defaultLocation(anchor) {
  return path.join(path.dirname(anchor), ".noyau-worktrees");
}

async function pickName({ location, config, repoName, projectName, slug, repos, run }) {
  for (let attempt = 0; attempt <= 20; attempt += 1) {
    const suffix = attempt ? `-${attempt + 1}` : "";
    const branch = `${config.branch}${suffix}`;
    const target = path.join(location, folderName(config, { repo: repoName, project: projectName, slug: `${slug}${suffix}` }));
    let taken = await exists(target);
    for (const repo of repos) if (!taken && (await branchExists(repo.path, branch, run))) taken = true;
    if (!taken) return { branch, target };
  }
  throw new Error("Cannot create isolated folder: too many folders with the same name.");
}

/**
 * Creates an agent's separate folder.
 * root: project folder (or the agent's folder if no project); cwd: requested folder, re-anchored in the worktree.
 * Retour : { path, branch, base, cwd, repositories, layout, warnings, copied, linked }.
 */
// locationAllowed(dir): may the default sibling folder be used; if not, worktrees go in a hidden folder inside the anchor.
export async function createProjectWorktree({ root, cwd = root, name, prompt = "", branch: wantedBranch = null, config = { ...DEFAULTS }, approvals = {}, repositories = null, projectName = "", home = os.homedir(), run = execFileAsync, shell = runShell, locationAllowed = () => true } = {}) {
  const resolvedRoot = await resolved(root || cwd);
  const resolvedCwd = await resolved(cwd || root);
  const slug = slugify(name) || "agent";
  const warnings = [];
  const cwdTop = await repoTop(resolvedCwd, run);
  const rootTop = await repoTop(resolvedRoot, run);
  // Unversioned project folder with repositories inside, or declared external repositories: multi-repository mode.
  const discovered = await discoverRepositories(rootTop ? path.resolve(rootTop) : resolvedRoot, { ignore: config.ignoreRepositories, include: config.includeRepositories || [], external: config.externalRepositories || [], run, home });
  const multi = !rootTop || discovered.some((repo) => repo.kind === "external");
  const anchor = multi ? resolvedRoot : path.resolve(cwdTop || rootTop || "");
  if (!multi && !cwdTop) throw new Error("Cannot create isolated folder: this folder is not a git repository.");
  let repos = multi ? discovered.filter((repo) => repo.hasCommits) : [{ path: anchor, rel: ".", name: path.basename(anchor), kind: "root", hasCommits: true }];
  if (multi) {
    if (Array.isArray(repositories)) repos = repos.filter((repo) => repositories.includes(repo.rel) || repositories.includes(repo.path));
    else if (repos.length > MAX_AUTO_SELECTED) {
      // Many repositories: only the one where the agent works, like T3 (none selected beyond 8).
      repos = repos.filter((repo) => resolvedCwd === repo.path || resolvedCwd.startsWith(`${repo.path}${path.sep}`));
    }
    if (!repos.length) throw new Error("Cannot create isolated folder: no git repository with commits in this project.");
  }
  const sibling = defaultLocation(anchor);
  const location = path.resolve(expandHome(config.location, home) || (locationAllowed(sibling) ? sibling : path.join(anchor, ".noyau-worktrees")));
  if (!multi && location.startsWith(`${anchor}${path.sep}`)) await excludeFromRepo(anchor, path.relative(anchor, location), run);
  // A ticket names its own branch (NOY-12-titre); otherwise the project's naming rule applies.
  const naming = { ...config, branch: wantedBranch || branchName(config, slug, prompt) };
  return serialized(`project:${anchor}`, async () => {
    const { branch, target } = await pickName({ location, config: naming, repoName: path.basename(anchor), projectName: projectName || path.basename(anchor), slug, repos, run });
    const base = repos.length === 1 ? await currentBranch(repos[0].path, run) : null;
    const placed = repos.map((repo) => ({ ...repo, target: repo.kind === "external" ? path.join(target, repo.name) : repo.rel === "." ? target : path.join(target, repo.rel) }));
    const created = [];
    const rollback = async () => {
      for (const repo of [...created].reverse()) await git(run)(repo.path, ["worktree", "remove", "--force", repo.target], { allowFail: true });
      for (const repo of created) await git(run)(repo.path, ["branch", "-D", branch], { allowFail: true });
      await fs.rm(target, { recursive: true, force: true });
    };
    await fs.mkdir(location, { recursive: true });
    let usedLayout = false;
    try {
      if (config.layout?.create) {
        if (!isApproved(approvals, "layout.create", config.layout.create)) {
          throw Object.assign(new Error("The worktrees.layout.create script in noyau.json is not approved: approve it in project settings."), { statusCode: 409, code: "layout-not-approved" });
        }
        usedLayout = true;
        await fs.mkdir(target, { recursive: true });
        const projectPath = multi ? target : placed[0].target;
        const env = layoutEnv({ projectRoot: anchor, wtRoot: target, projectPath, branch, base, repositories: placed.map((repo) => repo.rel === "." ? anchor : repo.path) });
        const result = await shell(config.layout.create, { cwd: anchor, env, timeout: LAYOUT_TIMEOUT_MS });
        // Worktrees possibly created by the script must be cleanable on failure.
        created.push(...placed.filter((repo) => repo.target));
        if (result.code !== 0) throw new Error(`Layout script failed (exit code ${result.code}).\n${result.log.slice(-2000)}`);
        for (const repo of placed) await assertLinkedWorktree(repo.target, branch, run);
      } else {
        for (const repo of placed) {
          await fs.mkdir(path.dirname(repo.target), { recursive: true });
          await addWorktree({ repoDir: repo.path, target: repo.target, branch, base: repos.length === 1 ? base : await currentBranch(repo.path, run), config, run, warnings });
          created.push(repo);
        }
        if (multi && !rootTop) await linkPlainFiles(resolvedRoot, target, placed);
      }
    } catch (error) {
      await rollback();
      throw error;
    }
    const source = multi ? resolvedRoot : anchor;
    const copied = await copyInto(source, target, config.copyFiles || [], false).catch((error) => { warnings.push(`Copie de fichiers : ${error.message}`); return []; });
    const linked = await copyInto(source, target, config.linkFiles || [], true).catch((error) => { warnings.push(`Liens : ${error.message}`); return []; });
    const mappedCwd = mapCwd(resolvedCwd, { anchor, target, placed, multi });
    return {
      path: target,
      branch,
      base,
      cwd: mappedCwd,
      layout: usedLayout,
      repositories: placed.map((repo) => ({ name: repo.name, rel: repo.rel, source: repo.path, path: repo.target, kind: repo.kind })),
      copied,
      linked,
      warnings,
    };
  });
}

function mapCwd(cwd, { anchor, target, placed, multi }) {
  for (const repo of placed) {
    if (cwd === repo.path || cwd.startsWith(`${repo.path}${path.sep}`)) return path.join(repo.target, path.relative(repo.path, cwd));
  }
  if (!multi || cwd === anchor || cwd.startsWith(`${anchor}${path.sep}`)) return path.join(target, path.relative(anchor, cwd));
  return target;
}

export function layoutEnv({ projectRoot, wtRoot, projectPath, branch, base, repositories }) {
  const values = {
    PROJECT_ROOT: projectRoot,
    WORKTREE_ROOT: wtRoot,
    WORKTREE_PROJECT_PATH: projectPath,
    WORKTREE_BRANCH: branch,
    WORKTREE_BASE: base || "",
    WORKTREE_REPOSITORIES: repositories.join("\n"),
  };
  // Noyau names, plus T3's: a script written for T3 works as is.
  return Object.fromEntries(Object.entries(values).flatMap(([key, value]) => [[`NOYAU_${key}`, value], [`T3_${key}`, value]]));
}

async function assertLinkedWorktree(dir, branch, run) {
  const g = git(run);
  const head = await g(dir, ["rev-parse", "--abbrev-ref", "HEAD"], { timeout: 5000, allowFail: true });
  const gitDir = await g(dir, ["rev-parse", "--git-dir"], { timeout: 5000, allowFail: true });
  const common = await g(dir, ["rev-parse", "--git-common-dir"], { timeout: 5000, allowFail: true });
  if (head !== branch || !gitDir || path.resolve(dir, gitDir) === path.resolve(dir, common || "")) {
    throw new Error(`Layout script must create a linked worktree (git worktree add) on ${branch} in ${dir}.`);
  }
}

// Separate folder still useful? Uncommitted changes in one of the repositories.
async function worktreeDirty(dir, run = execFileAsync) {
  const out = await git(run)(dir, ["status", "--porcelain"], { timeout: 10_000, allowFail: true });
  return Boolean(out);
}

/** Removes a separate folder: approved layout.remove script, then git worktree remove (refused if modified, unless force). */
export async function removeProjectWorktree({ path: target, repositories = [], config = {}, approvals = {}, anchor = null, branch = "", force = false, run = execFileAsync, shell = runShell }) {
  const repos = repositories.length ? repositories : [{ source: (await git(run)(target, ["rev-parse", "--path-format=absolute", "--git-common-dir"], { allowFail: true }))?.replace(/[\\/]\.git$/, ""), path: target }];
  if (!force) for (const repo of repos) if (await worktreeDirty(repo.path, run)) throw Object.assign(new Error(`Uncommitted changes in ${repo.path}: nothing was removed.`), { statusCode: 409 });
  if (config.layout?.remove && isApproved(approvals, "layout.remove", config.layout.remove)) {
    await shell(config.layout.remove, { cwd: anchor || target, env: layoutEnv({ projectRoot: anchor || target, wtRoot: target, projectPath: target, branch, base: "", repositories: repos.map((repo) => repo.source || repo.path) }) });
  }
  for (const repo of repos) if (repo.source) await git(run)(repo.source, ["worktree", "remove", ...(force ? ["--force"] : []), repo.path], { allowFail: true });
  await fs.rm(target, { recursive: true, force: true });
  for (const repo of repos) if (repo.source) await git(run)(repo.source, ["worktree", "prune"], { allowFail: true });
  return { removed: true, path: target };
}
