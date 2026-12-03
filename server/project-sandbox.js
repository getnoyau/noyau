// SPDX-License-Identifier: AGPL-3.0-only
// SEC-04: project commands (git hooks, npm scripts, previews) run under bubblewrap unless an admin marks the project trusted.
// The project, its git common dir and worktrees stay writable; Noyau's data and credential files are hidden; network stays open.
import { execFile } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

// Credentials an untrusted repo must never read: SSH, AI engines, GitHub, cloud CLIs, package registries.
export const CREDENTIAL_PATHS = [
  ".ssh", ".gnupg", ".claude", ".claude.json", ".codex", ".gemini", ".config/gh", ".config/hub", ".config/gcloud", ".aws", ".azure",
  ".kube", ".docker/config.json", ".git-credentials", ".netrc", ".npmrc", ".yarnrc.yml", ".pypirc", ".cargo/credentials.toml",
  ".config/anthropic", ".config/openai", ".local/share/noyau", ".config/noyau",
];

const inside = (parent, child) => child === parent || child.startsWith(`${parent}${path.sep}`);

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

/** Folders a command in `dir` may write: the project's, the repository's (common dir included) and its worktrees folder. */
export function writableDirs({ dir, rootPath = null, extra = [] }) {
  const out = new Set();
  const add = (value) => { if (value) out.add(path.resolve(value)); };
  add(rootPath);
  for (const base of [dir, rootPath]) {
    if (!base) continue;
    const repo = gitDirs(base);
    if (!repo) continue;
    add(repo.top); add(repo.common); add(repo.gitdir);
    // Worktrees Noyau creates: <repo>/../.noyau-worktrees or inside the repo (already covered).
    if (repo.common) add(path.join(path.dirname(path.dirname(repo.common)), ".noyau-worktrees"));
  }
  for (const value of extra) add(value);
  return [...out].filter((value) => existsSync(value));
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
export function bwrapArgs({ writable, hidden, readable = [], cwd, exists = existsSync, isDir = (item) => { try { return statSync(item).isDirectory(); } catch { return false; } } }) {
  const args = ["--die-with-parent", "--unshare-pid", "--unshare-ipc", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp"];
  const writes = writable.map((item) => path.resolve(item));
  const masks = hidden.map((item) => path.resolve(item)).filter((item) => exists(item));
  for (const item of writes) args.push("--bind", item, item);
  for (const item of masks) {
    if (writes.includes(item)) continue;
    if (isDir(item)) args.push("--tmpfs", item);
    else args.push("--ro-bind", "/dev/null", item);
  }
  for (const item of writes) if (masks.some((mask) => mask !== item && inside(mask, item))) args.push("--bind", item, item);
  for (const item of readable.map((entry) => path.resolve(entry)).filter((entry) => exists(entry))) args.push("--ro-bind", item, item);
  if (cwd) args.push("--chdir", path.resolve(cwd));
  return args;
}

// Caches redirected to the private /tmp: home stays read-only, npm/pip/vite still find somewhere to write.
export const SANDBOX_ENV = { npm_config_cache: "/tmp/.npm", XDG_CACHE_HOME: "/tmp/.cache", PIP_CACHE_DIR: "/tmp/.cache/pip", YARN_CACHE_FOLDER: "/tmp/.cache/yarn" };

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
  const writable = writableDirs({ dir, rootPath: policy.rootPath, extra: policy.extra || [] });
  const wrapped = bwrapArgs({ writable, hidden: hiddenPaths({ dataDir, home }), readable: policy.readable || [], cwd: options.cwd });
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
      if (inside(base, target) && (!best || base.length > best.base.length)) best = { entry, base };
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
