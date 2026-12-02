// SPDX-License-Identifier: AGPL-3.0-only
// Worktrees d'agent selon noyau.json : un dépôt, plusieurs dépôts (dossier projet non versionné, dépôts externes),
// sous-modules, sparse checkout, fichiers copiés ou liés, script de mise en page approuvé.
import fs from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { projectExecFile, projectSpawn } from "./project-exec.js";
import { promisify } from "node:util";
import { DEFAULTS, branchName, expandHome, folderName, isApproved, slugify } from "./project-config.js";

// Project folders are agent-writable: their git config and hooks run as the agent user when isolation is on.
const execFileAsync = projectExecFile;
const SKIP_DIRS = new Set(["node_modules", ".git", ".noyau-worktrees", "dist", "build", "target", "vendor", ".venv", "venv", "__pycache__"]);
export const LAYOUT_TIMEOUT_MS = 10 * 60_000;
export const MAX_AUTO_SELECTED = 8;

const exists = (file) => fs.lstat(file).then(() => true, () => false);
const git = (run) => (cwd, args, { timeout = 60_000, allowFail = false } = {}) => run("git", args, { cwd, timeout, maxBuffer: 8 * 1024 * 1024 })
  .then(({ stdout }) => String(stdout).trim(), (error) => { if (allowFail) return null; throw error; });

export async function repoTop(dir, run = execFileAsync) {
  return git(run)(dir, ["rev-parse", "--show-toplevel"], { timeout: 5000, allowFail: true });
}

// .git en fichier : sous-module ou worktree d'un autre dépôt. Les worktrees sont ignorés (comme T3).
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

export async function listSubmodules(dir, run = execFileAsync) {
  if (!(await exists(path.join(dir, ".gitmodules")))) return [];
  const out = await git(run)(dir, ["config", "--file", ".gitmodules", "--get-regexp", "^submodule\\..*\\.path$"], { timeout: 5000, allowFail: true });
  return String(out || "").split("\n").filter(Boolean).map((line) => line.split(/\s+/).slice(1).join(" "));
}

// Dépôts couverts par un projet : la racine si c'est un dépôt ; sinon un niveau en dessous, plus un niveau
// dans les dossiers non versionnés (src/, packages/) ; plus les inclusions de noyau.json et les dossiers externes.
export async function discoverRepositories(root, { ignore = [], include = [], external = [], run = execFileAsync, home = os.homedir() } = {}) {
  const resolvedRoot = path.resolve(root);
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
    // Copie-sur-écriture quand le système de fichiers la permet (btrfs, xfs, APFS) : node_modules copié en un instant.
    else await fs.cp(from, to, { recursive: true, preserveTimestamps: true, mode: fsConstants.COPYFILE_FICLONE });
    done.push(rel);
  }
  return done;
}

async function applySparse(repoDir, target, patternsPath, run, warnings) {
  const file = path.join(repoDir, patternsPath);
  const patterns = await fs.readFile(file, "utf8").catch(() => null);
  if (patterns === null) { warnings.push(`Sparse checkout ignoré : ${patternsPath} introuvable dans ${path.basename(repoDir)}.`); return false; }
  const g = git(run);
  // Réglage propre au worktree : le dossier principal garde son checkout complet.
  await g(repoDir, ["config", "extensions.worktreeConfig", "true"]);
  const list = patterns.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
  if (!list.length) { warnings.push(`Sparse checkout ignoré : ${patternsPath} est vide.`); return false; }
  await g(target, ["sparse-checkout", "set", "--no-cone", "--", ...list], { timeout: 120_000 });
  return true;
}

async function initSubmodules(target, mode, run, warnings) {
  if (mode === "none" || !(await exists(path.join(target, ".gitmodules")))) return false;
  const args = ["submodule", "update", "--init", ...(mode === "recursive" ? ["--recursive"] : [])];
  const ok = await git(run)(target, args, { timeout: 10 * 60_000, allowFail: true });
  if (ok === null) warnings.push(`Sous-modules non récupérés dans ${path.basename(target)} : lance « git submodule update --init » dans ce dossier.`);
  return ok !== null;
}

// Un worktree lié sur la branche, pour un dépôt.
async function addWorktree({ repoDir, target, branch, base, config, run, warnings, reuse = false }) {
  const g = git(run);
  const sparse = config.sparsePatternsPath;
  const exists_ = await branchExists(repoDir, branch, run);
  if (exists_ && !reuse) throw new Error(`La branche ${branch} existe déjà dans ${path.basename(repoDir)}.`);
  const args = ["worktree", "add", ...(sparse ? ["--no-checkout"] : []), ...(exists_ ? [target, branch] : ["-b", branch, target, base || "HEAD"])];
  await g(repoDir, args, { timeout: 120_000 });
  if (sparse) {
    await applySparse(repoDir, target, sparse, run, warnings);
    // Sans motif valide, le même read-tree fait un checkout complet.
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

export function runShell(command, { cwd, env = {}, timeout = LAYOUT_TIMEOUT_MS, spawnImpl = projectSpawn } = {}) {
  return new Promise((resolve) => {
    const shell = process.platform === "win32" ? ["cmd.exe", ["/d", "/s", "/c", command]] : ["/bin/sh", ["-c", command]];
    const child = spawnImpl(shell[0], shell[1], { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    const append = (chunk) => { log = (log + String(chunk)).slice(-20_000); };
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    const timer = setTimeout(() => { append("\nDélai dépassé.\n"); child.kill("SIGKILL"); }, timeout);
    child.on("error", (error) => { clearTimeout(timer); resolve({ code: -1, log: `${log}${error.message}` }); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ code: code ?? -1, log }); });
  });
}

// Fichiers hors dépôts d'un dossier projet non versionné : liés, donc partagés entre agents (comme T3).
async function linkPlainFiles(projectRoot, wtRoot, repos) {
  const repoRels = repos.filter((repo) => repo.rel && repo.rel !== ".").map((repo) => repo.rel);
  const walk = async (rel) => {
    const dir = path.join(projectRoot, rel);
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.name === ".git" || entry.name === ".noyau-worktrees") continue;
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (repoRels.includes(childRel)) continue;
      // Un dépôt non retenu (ignoré, sans commit) n'est pas lié : l'agent écrirait dans le dossier principal.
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

export function defaultLocation(anchor) {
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
  throw new Error("Dossier séparé impossible : trop de dossiers du même nom.");
}

/**
 * Crée le dossier séparé d'un agent.
 * root : dossier du projet (ou dossier de l'agent si pas de projet) ; cwd : dossier demandé, recalé dans le worktree.
 * Retour : { path, branch, base, cwd, repositories, layout, warnings, copied, linked }.
 */
// locationAllowed(dir): may the default sibling folder be used; if not, worktrees go in a hidden folder inside the anchor.
export async function createProjectWorktree({ root, cwd = root, name, prompt = "", branch: wantedBranch = null, config = { ...DEFAULTS }, approvals = {}, repositories = null, projectName = "", home = os.homedir(), run = execFileAsync, shell = runShell, locationAllowed = () => true } = {}) {
  const resolvedRoot = path.resolve(root || cwd);
  const resolvedCwd = path.resolve(cwd || resolvedRoot);
  const slug = slugify(name) || "agent";
  const warnings = [];
  const cwdTop = await repoTop(resolvedCwd, run);
  const rootTop = await repoTop(resolvedRoot, run);
  // Dossier projet non versionné avec des dépôts dedans, ou dépôts externes déclarés : mode multi-dépôts.
  const discovered = await discoverRepositories(rootTop ? path.resolve(rootTop) : resolvedRoot, { ignore: config.ignoreRepositories, include: config.includeRepositories || [], external: config.externalRepositories || [], run, home });
  const multi = !rootTop || discovered.some((repo) => repo.kind === "external");
  const anchor = multi ? resolvedRoot : path.resolve(cwdTop || rootTop || "");
  if (!multi && !cwdTop) throw new Error("Dossier séparé impossible : ce dossier n'est pas un dépôt git.");
  let repos = multi ? discovered.filter((repo) => repo.hasCommits) : [{ path: anchor, rel: ".", name: path.basename(anchor), kind: "root", hasCommits: true }];
  if (multi) {
    if (Array.isArray(repositories)) repos = repos.filter((repo) => repositories.includes(repo.rel) || repositories.includes(repo.path));
    else if (repos.length > MAX_AUTO_SELECTED) {
      // Beaucoup de dépôts : seul celui où l'agent travaille, comme T3 (aucun sélectionné au-delà de 8).
      repos = repos.filter((repo) => resolvedCwd === repo.path || resolvedCwd.startsWith(`${repo.path}${path.sep}`));
    }
    if (!repos.length) throw new Error("Dossier séparé impossible : aucun dépôt git avec des commits dans ce projet.");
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
          throw Object.assign(new Error("Le script worktrees.layout.create de noyau.json n'est pas approuvé : approuve-le dans les réglages du projet."), { statusCode: 409, code: "layout-not-approved" });
        }
        usedLayout = true;
        await fs.mkdir(target, { recursive: true });
        const projectPath = multi ? target : placed[0].target;
        const env = layoutEnv({ projectRoot: anchor, wtRoot: target, projectPath, branch, base, repositories: placed.map((repo) => repo.rel === "." ? anchor : repo.path) });
        const result = await shell(config.layout.create, { cwd: anchor, env, timeout: LAYOUT_TIMEOUT_MS });
        // Les worktrees éventuellement créés par le script doivent pouvoir être nettoyés en cas d'échec.
        created.push(...placed.filter((repo) => repo.target));
        if (result.code !== 0) throw new Error(`Le script de mise en page a échoué (code ${result.code}).\n${result.log.slice(-2000)}`);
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
  // Noms Noyau, plus ceux de T3 : un script écrit pour T3 marche tel quel.
  return Object.fromEntries(Object.entries(values).flatMap(([key, value]) => [[`NOYAU_${key}`, value], [`T3_${key}`, value]]));
}

async function assertLinkedWorktree(dir, branch, run) {
  const g = git(run);
  const head = await g(dir, ["rev-parse", "--abbrev-ref", "HEAD"], { timeout: 5000, allowFail: true });
  const gitDir = await g(dir, ["rev-parse", "--git-dir"], { timeout: 5000, allowFail: true });
  const common = await g(dir, ["rev-parse", "--git-common-dir"], { timeout: 5000, allowFail: true });
  if (head !== branch || !gitDir || path.resolve(dir, gitDir) === path.resolve(dir, common || "")) {
    throw new Error(`Le script de mise en page doit créer un worktree lié (git worktree add) sur ${branch} dans ${dir}.`);
  }
}

// Dossier séparé encore utile ? Modifications non commitées dans un des dépôts.
export async function worktreeDirty(dir, run = execFileAsync) {
  const out = await git(run)(dir, ["status", "--porcelain"], { timeout: 10_000, allowFail: true });
  return Boolean(out);
}

/** Retire un dossier séparé : script layout.remove approuvé, puis git worktree remove (refusé si modifié, sauf force). */
export async function removeProjectWorktree({ path: target, repositories = [], config = {}, approvals = {}, anchor = null, branch = "", force = false, run = execFileAsync, shell = runShell }) {
  const repos = repositories.length ? repositories : [{ source: (await git(run)(target, ["rev-parse", "--path-format=absolute", "--git-common-dir"], { allowFail: true }))?.replace(/[\\/]\.git$/, ""), path: target }];
  if (!force) for (const repo of repos) if (await worktreeDirty(repo.path, run)) throw Object.assign(new Error(`Modifications non commitées dans ${repo.path} : rien n'a été retiré.`), { statusCode: 409 });
  if (config.layout?.remove && isApproved(approvals, "layout.remove", config.layout.remove)) {
    await shell(config.layout.remove, { cwd: anchor || target, env: layoutEnv({ projectRoot: anchor || target, wtRoot: target, projectPath: target, branch, base: "", repositories: repos.map((repo) => repo.source || repo.path) }) });
  }
  for (const repo of repos) if (repo.source) await git(run)(repo.source, ["worktree", "remove", ...(force ? ["--force"] : []), repo.path], { allowFail: true });
  await fs.rm(target, { recursive: true, force: true });
  for (const repo of repos) if (repo.source) await git(run)(repo.source, ["worktree", "prune"], { allowFail: true });
  return { removed: true, path: target };
}
