// SPDX-License-Identifier: AGPL-3.0-only
// SEC-04: project commands (git hooks, npm scripts, previews) run under bubblewrap unless an admin marks the project trusted.
// The project, its git common dir and worktrees stay writable; Noyau's data and credential files are hidden; network stays open.
import { execFile } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { isInside } from "./platform/path-inside.js";

const execFileAsync = promisify(execFile);

// Credentials an untrusted repo must never read: SSH, AI engines, GitHub, cloud CLIs, package registries.
const CREDENTIAL_PATHS = [
  ".ssh", ".gnupg", ".claude", ".claude.json", ".codex", ".gemini", ".config/gh", ".config/hub", ".config/gcloud", ".aws", ".azure",
  ".kube", ".docker/config.json", ".git-credentials", ".netrc", ".npmrc", ".yarnrc.yml", ".pypirc", ".cargo/credentials.toml",
  ".config/anthropic", ".config/openai", ".local/share/noyau", ".config/noyau",
];


/** Probes bwrap once: present and allowed to create namespaces (some distributions forbid unprivileged user namespaces). */
export async function probeBwrap({ run = execFileAsync, binary = "bwrap" } = {}) {
  if (process.platform !== "linux") return { available: false, reason: "platform" };
  try {
    await run(binary, ["--die-with-parent", "--unshare-pid", "--ro-bind", "/", "/", "--proc", "/proc", "--dev", "/dev", "true"], { timeout: 10_000 });
    return { available: true, binary };
  } catch (error) {
    return { available: false, reason: error.code === "ENOENT" ? "missing" : "refused", detail: String(error.stderr || error.message || "").trim().slice(0, 200) };
  }
}

// The repository holding `dir`, read from disk: running git here would already run the repo's hooks or fsmonitor.
export function gitDirs(dir) {
  for (let current = path.resolve(dir); ; current = path.dirname(current)) {
    const dotGit = path.join(current, ".git");
    let stat = null;
    try { stat = statSync(dotGit); } catch { /* keep walking up */ }
    if (stat?.isDirectory()) return { top: current, common: dotGit };
    if (stat?.isFile()) {
      try {
        const gitdir = path.resolve(current, /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, "utf8"))[1].trim());
        let common = gitdir;
        try { common = path.resolve(gitdir, readFileSync(path.join(gitdir, "commondir"), "utf8").trim()); } catch { /* not a linked worktree */ }
        return { top: current, common, gitdir };
      } catch { return { top: current, common: null }; }
    }
    if (path.dirname(current) === current) return null;
  }
}

export const realpath = (file) => { try { return realpathSync(file); } catch { return null; } };

// A submodule's Git folder names its checkout in its own config.
function configWorktree(gitdir) {
  try {
    const value = /^\s*worktree\s*=\s*(.+?)\s*$/m.exec(readFileSync(path.join(gitdir, "config"), "utf8"))?.[1];
    return value ? realpath(path.resolve(gitdir, value.replace(/^"(.*)"$/, "$1"))) : null;
  } catch { return null; }
}

/**
 * The Git folder of a checkout, only when it sits in the checkout or names it back: an agent can write its own `.git`,
 * so on its own that entry could point at any folder of the machine.
 */
export function verifiedCommonDir(checkout) {
  const repo = gitDirs(checkout);
  if (!repo?.common) return null;
  const top = realpath(repo.top);
  if (!repo.gitdir) { const common = realpath(repo.common); return common && isInside(top, common) ? common : null; }
  const gitdir = realpath(repo.gitdir);
  if (!gitdir) return null;
  if (path.basename(path.dirname(gitdir)) !== "worktrees") return configWorktree(gitdir) === top ? gitdir : null;
  try {
    const back = realpath(path.resolve(gitdir, readFileSync(path.join(gitdir, "gitdir"), "utf8").trim()));
    if (back !== realpath(path.join(repo.top, ".git"))) return null;
  } catch { return null; }
  return path.dirname(path.dirname(gitdir));
}

/** Worktrees of a repository whose own `.git` file leads back to it. */
export function verifiedWorktrees(commonDir) {
  const common = realpath(commonDir);
  if (!common) return [];
  let names = [];
  try { names = readdirSync(path.join(common, "worktrees")); } catch { return []; }
  return names.map((name) => {
    try {
      const dotGit = path.resolve(common, "worktrees", name, readFileSync(path.join(common, "worktrees", name, "gitdir"), "utf8").trim());
      // lstat: a link planted in a writable folder must not stand for the worktree it points at.
      if (path.basename(dotGit) !== ".git" || !lstatSync(dotGit).isFile()) return null;
      const worktree = realpath(path.dirname(dotGit));
      return worktree && verifiedCommonDir(worktree) === common ? worktree : null;
    } catch { return null; }
  }).filter(Boolean);
}

const worktreesFolder = (common) => path.join(path.dirname(path.dirname(common)), ".noyau-worktrees");

const strictlyInside = (base, target) => base !== target && isInside(base, target);

// Git subcommands that run no hook of the repository: they may write its settings and other worktrees.
const HOOKLESS_GIT = new Set(["config", "remote", "worktree remove", "worktree prune"]);

/** What a command needs from a repository larger than the project: "all", "git" (it may run hooks) or "read". */
export function outerAccess(file, args = []) {
  if (path.basename(String(file)) !== "git") return "read";
  let index = 0;
  while (index < args.length && String(args[index]).startsWith("-")) index += ["-C", "-c", "--git-dir", "--work-tree", "--namespace"].includes(String(args[index])) ? 2 : 1;
  const name = String(args[index] || "");
  return HOOKLESS_GIT.has(name) || HOOKLESS_GIT.has(`${name} ${args[index + 1]}`) ? "all" : "git";
}

/**
 * Folders a command in `dir` may write: the project's, the repository's (common dir included) and its worktrees folder.
 * When the repository is larger than the project, only the project's folder is, plus what Git needs (`outer`, see outerAccess);
 * `guarded` then lists the common dirs of such repositories.
 */
export function projectFolders({ dir, rootPath = null, extra = [], outer = "git" }) {
  const out = new Set();
  const guarded = new Set();
  const add = (value) => { if (value) out.add(path.resolve(value)); };
  add(rootPath);
  const roots = [rootPath, ...extra].filter(Boolean).map((item) => path.resolve(item));
  // A link inside the project that leads out of it opens nothing.
  const strays = (base) => {
    if (!roots.some((root) => isInside(root, path.resolve(base)))) return false;
    const real = realpath(base);
    return !real || !roots.some((root) => { const target = realpath(root); return target && isInside(target, real); });
  };
  const around = (top, folders) => folders.some((item) => strictlyInside(top, item)) && !roots.some((root) => isInside(root, top));
  const allRoots = [...roots, ...roots.map(realpath).filter(Boolean)];
  for (const base of [dir, rootPath]) {
    if (!base || strays(base)) continue;
    const repo = gitDirs(base);
    if (!repo) continue;
    const common = verifiedCommonDir(base);
    // A linked worktree holding an agent's folder was made for that agent: all of it is the agent's.
    const larger = around(repo.top, repo.gitdir && rootPath ? [path.resolve(rootPath)] : roots);
    // Judged from where the repository really is: a project may hold a Git folder of its own.
    if (common && (larger || around(path.dirname(common), allRoots))) guarded.add(common);
    if (!larger) add(repo.top);
    if (!common || (guarded.has(common) && outer === "read")) continue;
    add(common);
    // Worktrees Noyau creates: <repo>/../.noyau-worktrees or inside the repo (already covered).
    add(worktreesFolder(common));
  }
  for (const value of extra) add(value);
  return { writable: [...out].filter((value) => existsSync(value)), guarded: [...guarded] };
}

/** Parts of a repository larger than the project that its hooks must not change: settings, hooks, other worktrees. */
export function guardedEntries(common, { dir }) {
  const hooks = path.join(common, "hooks");
  try { mkdirSync(hooks); } catch { /* already there */ }
  const gitdir = gitDirs(dir)?.gitdir;
  const own = gitdir ? realpath(gitdir) : null;
  let names = [];
  try { names = readdirSync(path.join(common, "worktrees")); } catch { /* no linked worktree */ }
  return [path.join(common, "config"), path.join(common, "config.worktree"), hooks, path.join(common, "modules"), ...names.map((name) => path.join(common, "worktrees", name)).filter((item) => item !== own)];
}

/** Entries of the shared worktrees folders that belong to other projects: visible, never writable. Those of `guarded` too. */
export function foreignWorktrees(writable, guarded = []) {
  const shared = writable.filter((item) => path.basename(item) === ".noyau-worktrees");
  if (!shared.length) return [];
  const own = [...writable.filter((item) => !shared.includes(item)), ...writable.filter((item) => !guarded.includes(item)).flatMap((item) => verifiedWorktrees(item))];
  return shared.flatMap((folder) => {
    let names = [];
    try { names = readdirSync(folder); } catch { return []; }
    const isFolder = (item) => { try { return lstatSync(item).isDirectory(); } catch { return false; } };
    return names.map((name) => path.join(folder, name)).filter((item) => isFolder(item) && !own.some((mine) => isInside(item, mine) || isInside(mine, item)));
  });
}

/** Paths hidden from the command: Noyau's data folder and credential files of the home folder. */
export function hiddenPaths({ dataDir, home = os.homedir() }) {
  return [dataDir, ...CREDENTIAL_PATHS.map((item) => path.join(home, item))].filter(Boolean).map((item) => path.resolve(item));
}

/**
 * bwrap argv before `--`: read-only system, private /tmp and pid namespace (no /proc/<noyau>/environ), hidden secrets,
 * writable project folders, network unchanged. Order matters: a mask over a project's parent folder (a home-folder project)
 * is followed by the project again, and a project inside a hidden folder (a scratch folder in the data folder) is re-bound.
 */
export function bwrapArgs({ writable, hidden, readable = [], locked = [], cwd, exists = existsSync, isDir = (item) => { try { return statSync(item).isDirectory(); } catch { return false; } } }) {
  const args = ["--die-with-parent", "--unshare-pid", "--unshare-ipc", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp"];
  const writes = writable.map((item) => path.resolve(item));
  const masks = hidden.map((item) => path.resolve(item)).filter((item) => exists(item));
  for (const item of writes) args.push("--bind", item, item);
  for (const item of locked) args.push("--ro-bind-try", item, item);
  for (const item of masks) {
    if (writes.includes(item)) continue;
    if (isDir(item)) args.push("--tmpfs", item);
    else args.push("--ro-bind", "/dev/null", item);
  }
  for (const item of writes) if (masks.some((mask) => mask !== item && isInside(mask, item))) args.push("--bind", item, item);
  for (const item of readable.map((entry) => path.resolve(entry)).filter((entry) => exists(entry))) args.push("--ro-bind", item, item);
  if (cwd) args.push("--chdir", path.resolve(cwd));
  return args;
}

// Caches redirected to the private /tmp: home stays read-only, npm/pip/vite still find somewhere to write.
const SANDBOX_ENV = { npm_config_cache: "/tmp/.npm", XDG_CACHE_HOME: "/tmp/.cache", PIP_CACHE_DIR: "/tmp/.cache/pip", YARN_CACHE_FOLDER: "/tmp/.cache/yarn" };

/** The folder a command acts on: its cwd, or the folder after git -C. */
export function commandDir(file, args = [], options = {}) {
  let dir = options.cwd ? path.resolve(options.cwd) : null;
  if (path.basename(String(file)) !== "git") return dir;
  // Only git's own options before the subcommand: `git log -C` is copy detection, not a folder.
  for (let index = 0; index < args.length; index += 1) {
    const arg = String(args[index]);
    if (arg === "-C") { dir = path.resolve(dir || process.cwd(), String(args[index + 1] || ".")); index += 1; }
    else if (arg === "-c" || arg === "--git-dir" || arg === "--work-tree" || arg === "--namespace") index += 1;
    else if (!arg.startsWith("-")) break;
  }
  return dir;
}

/**
 * Wraps one command. policyFor(dir) → null (not a project command: unchanged) or { trusted, rootPath, extra, readable }.
 * Returns { file, args, options, sandboxed }.
 */
export function sandboxCommand(file, args, options, { bwrap, policyFor, dataDir, home }) {
  const plain = { file, args, options, sandboxed: false };
  if (!bwrap?.available) return plain;
  // shell: true would hand bwrap's own argv to /bin/sh: the shell runs inside the sandbox instead, as Node would build it.
  if (options.shell) return sandboxCommand("/bin/sh", ["-c", [file, ...args].join(" ")], { ...options, shell: false }, { bwrap, policyFor, dataDir, home });
  const dir = commandDir(file, args, options);
  const policy = dir ? policyFor(dir) : null;
  if (!policy || policy.trusted) return plain;
  const outer = outerAccess(file, args);
  const { writable, guarded } = projectFolders({ dir, rootPath: policy.rootPath, extra: policy.extra || [], outer });
  const guard = outer === "git" ? guarded : [];
  const locked = [...foreignWorktrees(writable, guard), ...guard.flatMap((common) => guardedEntries(common, { dir }))];
  const wrapped = bwrapArgs({ writable, hidden: hiddenPaths({ dataDir, home }), readable: policy.readable || [], locked, cwd: options.cwd });
  return {
    file: bwrap.binary || "bwrap",
    args: [...wrapped, "--", String(file), ...args.map(String)],
    options: { ...options, env: { ...(options.env || process.env), ...SANDBOX_ENV } },
    sandboxed: true,
  };
}

/** Longest project folder holding `dir`: { entry, base } or null. entries: [{ id, dirs: [...], ... }]. */
export function matchProject(entries, dir) {
  const target = path.resolve(dir);
  let best = null;
  for (const entry of entries) {
    for (const item of entry.dirs) {
      if (!item) continue;
      const base = path.resolve(item);
      if (isInside(base, target) && (!best || base.length > best.base.length)) best = { entry, base };
    }
  }
  return best;
}

/**
 * One-time migration: projects that existed before command isolation keep running as before (trusted), new ones do not.
 * Returns the updated entries to save, or [] when already migrated.
 */
export function migrateTrustedProjects(projects, { migrated }) {
  if (migrated) return [];
  return Object.entries(projects).filter(([, project]) => project && project.trustedCommands === undefined).map(([id, project]) => [id, { ...project, trustedCommands: true }]);
}
