// SPDX-License-Identifier: AGPL-3.0-only
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ACCOUNT_DIR_ENV } from "./engine-accounts.js";
import { canonicalPath } from "./real-path.js";
import { SANDBOX_NET_DIR } from "./net-gate.js";

// Agents' sandbox (batch U3): bubblewrap, no root. The system is read-only, the HOME belongs
// to the account, only the working folder and the engine account folders are writable.
// Nothing from .data, other projects, the host's tmux or systemd bus; isolated pid.

// Tools installed in the host HOME, mounted back read-only so the engines start.
const HOME_TOOLS = [".nvm", ".local/bin", ".local/share/claude", ".bun", ".cargo/bin", ".rustup", ".deno", ".npm-global", ".local/share/pnpm", ".pyenv", ".cache/ms-playwright"];
// An engine's variables that name its account folder, kept writable (Claude, Codex).
// Account directories handed through these variables are mounted writable (only under the account roots).
const WRITABLE_ENV = new Set(["CLAUDE_CONFIG_DIR", "CODEX_HOME", ...ACCOUNT_DIR_ENV]);
// Host paths hidden from every sandbox: the root bind is read-only, not private (admin root, logs readable by adm, mail, backups).
const MASKED_DIRS = ["/root", "/var/log", "/var/mail", "/var/spool", "/var/backups", "/var/lib/docker", "/var/lib/containers", "/run/user", "/run/containerd", "/run/docker", "/run/podman", "/run/libvirt", "/run/lxd", "/run/incus"];
// Daemon sockets: membership of the docker / lxd / libvirt group turns these into a root shell on the host.
const MASKED_SOCKETS = ["/run/docker.sock", "/run/containerd.sock", "/run/podman.sock", "/run/snapd.socket", "/run/snapd-snap.socket", "/run/libvirt-sock", "/var/snap/lxd/common/lxd/unix.socket", "/var/lib/incus/unix.socket"];
// Shared tools that live beside the homes and must stay visible once /home is masked.
const HOME_SIBLING_TOOLS = ["/home/linuxbrew"];
// Variables that lead to the host: tmux socket, systemd bus, SSH agent.
const UNSET_ENV = ["TMUX", "TMUX_PANE", "DBUS_SESSION_BUS_ADDRESS", "SSH_AUTH_SOCK", "GPG_AGENT_INFO", "XDG_RUNTIME_DIR", "NOYAU_TOKEN", "NOYAU_ACCESS_TOKEN"];
// With an explicit environment the sandbox starts from nothing: only these host variables come in, the server's secrets stay out.
const HOST_ENV = ["PATH", "USER", "LOGNAME", "SHELL", "LANG", "LANGUAGE", "TZ", "COLORTERM", "TERM"];
const HOST_ENV_PATTERN = /^LC_[A-Z_]+$/;

// Owner subscription files a member may use, and nothing else of the owner's engine config: settings, hooks, skills,
// MCP servers and plugins are read as code by the owner's own agents, so a member must never be able to write them.
const SHARED_CREDENTIALS = [".claude/.credentials.json", ".codex/auth.json", ".gemini/antigravity-cli/antigravity-oauth-token"];
const ACCOUNT_CREDENTIALS = [".credentials.json", "auth.json"];
export const accountOverlay = (overlayRoot, dir) => path.join(overlayRoot, path.basename(path.resolve(dir)));

// Member sandbox options: owner credentials when subscriptions are shared, and a private copy of every Noyau Claude/Codex account.
export function memberCredentials({ hostHome, share, overlayRoot, accountRoots, engine = undefined, accountDir = null }) {
  return {
    credentialFiles: share && !accountDir ? SHARED_CREDENTIALS.filter((_, index) => engine === undefined || ["claude", "codex", "antigravity"][index] === engine).map((file) => path.join(hostHome, file)) : [],
    privateAccounts: { roots: accountRoots, overlayRoot, files: share ? ACCOUNT_CREDENTIALS.filter((_, index) => engine === undefined || ["claude", "codex"][index] === engine) : [] },
  };
}

let probed = null;
export function bwrapAvailable(binary = "bwrap") {
  if (probed?.binary === binary) return probed.ok;
  const result = spawnSync(binary, ["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--unshare-pid", "--", "/bin/true"], { timeout: 5000, stdio: "ignore" });
  probed = { binary, ok: result.status === 0 };
  return probed.ok;
}

// Landlock (kernel 6.12+): cuts access to the host's abstract sockets (X11 display, ICE), reachable through the shared network.
export const SCOPE_SCRIPT = path.join(path.dirname(new URL(import.meta.url).pathname), "sandbox-scope.py");
let scopeProbed = null;
export function scopePrefix(python = "python3") {
  if (scopeProbed?.python === python) return scopeProbed.prefix;
  const prefix = [python, "-I", SCOPE_SCRIPT];
  const result = spawnSync(prefix[0], [...prefix.slice(1), "/bin/true"], { timeout: 5000, stdio: "ignore" });
  scopeProbed = { python, prefix: result.status === 0 ? prefix : null };
  return scopeProbed.prefix;
}

const inside = (child, parent) => { const rel = path.relative(path.resolve(parent), path.resolve(child)); return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel)); };

/** Folders a sandbox may write: never the HOME, Noyau, its data, or a hidden folder of the HOME. */
export function workingDirectoryAllowed(real, { hostHome, root, dataDir, realpath = (p) => canonicalPath(p) }) {
  const data = path.resolve(dataDir);
  // Members' drafts and project files: the only .data subfolders allowed, even when .data is a hidden folder of the HOME (~/.noyau/data).
  // Compared on canonical paths too: a symlinked HOME, Noyau or data dir must not slip past these checks.
  const homes = [...new Set([path.resolve(hostHome), realpath(path.resolve(hostHome))])];
  const roots = [...new Set([path.resolve(root), realpath(path.resolve(root))])];
  const datas = [...new Set([data, realpath(data)])];
  const dataWork = ["project-files", "scratch"].some((dir) => datas.some((base) => inside(real, path.join(base, dir)) && real !== path.join(base, dir)));
  return !([...homes, ...roots, ...datas].some((dir) => inside(dir, real))
    || (roots.some((dir) => inside(real, dir)) && !dataWork)
    || (datas.some((dir) => inside(real, dir)) && !dataWork)
    || (homes.some((dir) => inside(real, dir) && /^\./.test(path.relative(dir, real))) && !dataWork));
}

const ENV_FILE = /^\.env(\..*)?$/;

/**
 * Strict mode: what a project's writable folders hide and lock. Their .env files read as empty; the folder holding
 * each one is read-only when it lies inside the HOME (elsewhere the read-only root already covers it).
 */
export function strictMounts({ dirs, hostHome, list = safeList }) {
  const top = dirs.map((dir) => path.resolve(dir)).filter((dir, index, all) => !all.some((other, at) => at !== index && other !== dir && inside(dir, other)));
  const home = path.resolve(hostHome);
  const parents = [...new Set(top.map((dir) => path.dirname(dir)))].filter((dir) => dir !== home && inside(dir, home) && !top.some((other) => inside(dir, other)));
  const envFiles = [...new Set(dirs.map((dir) => path.resolve(dir)))].flatMap((dir) => list(dir).filter((name) => ENV_FILE.test(name)).map((name) => path.join(dir, name)));
  return { parents, envFiles };
}

// binds: folders seen at another path, or read-only ([{ source, dest, readOnly }]), chosen by the server only.
// strict: { netDir } for a strict sandbox (no network but the gate's sockets, .env hidden, parent folders read-only).
export function sandboxCommand(command, { cwd, home, hostHome, root, dataDir, uid = process.getuid?.() ?? 1000, readable = [], launchers = [], writable = [], binds = [], accountRoots = [], credentialFiles = [], privateAccounts = null, credentialMirror = null, credentialEngine = null, mountCredentialMirror = true, accountEnv = null, env = null, tools: extraTools = [], masked = [], prefix = [], chdir = null, strict = null, binary = "bwrap", exists = fs.existsSync, mkdir = (dir) => fs.mkdirSync(dir, { recursive: true, mode: 0o700 }), realpath = (p) => canonicalPath(p) }) {
  if (!cwd || !home || !hostHome || !root || !dataDir) throw new Error("Sandbox: required paths are missing.");
  const work = path.resolve(cwd);
  const real = realpath(work);
  const data = path.resolve(dataDir);
  if (!workingDirectoryAllowed(real, { hostHome, root, dataDir, realpath })) throw new Error("Sandbox: working directory is not allowed.");
  const args = [binary, "--die-with-parent", "--unshare-pid", "--unshare-ipc", "--unshare-uts", "--unshare-cgroup-try", ...(strict ? ["--unshare-net"] : []), "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc"];
  const mirroredFile = (file) => {
    if (!credentialMirror) return file;
    const mirror = credentialEngine ? credentialMirror.assertFresh(file, credentialEngine) : credentialMirror.file(file);
    return mountCredentialMirror ? mirror : file;
  };
  const mounts = [];
  const mount = (flag, source, dest = source) => mounts.push({ flag, source, dest: path.resolve(dest) });
  for (const dir of ["/tmp", "/var/tmp", "/var/crash", "/mnt", "/media", `/run/user/${uid}`]) if (dir === "/tmp" || exists(dir)) mount("--tmpfs", null, dir);
  // masked: the isolated agent user's home and sockets (its runner would run commands outside this sandbox).
  for (const dir of [...MASKED_DIRS, ...masked]) if (exists(dir) && !inside(hostHome, dir)) mount("--tmpfs", null, dir);
  for (const file of MASKED_SOCKETS) if (exists(file)) mount("--ro-bind", "/dev/null", file);
  // Other accounts' homes: /home is emptied, then only this HOME and what is bound below come back.
  if (path.dirname(path.resolve(hostHome)) === "/home" && exists("/home")) {
    mount("--tmpfs", null, "/home");
    for (const dir of HOME_SIBLING_TOOLS) if (exists(dir)) mount("--ro-bind", dir);
  }
  // The account's HOME instead of the host's: no ~/.claude, ~/.codex, ~/.ssh or other projects.
  mount("--bind", home, hostHome);
  // Tools: a fixed list plus the engine folders configured by the server, never inferred from the command.
  const toolDirs = [...new Set([...HOME_TOOLS.map((dir) => path.join(hostHome, dir)), ...extraTools])].filter((dir) => exists(dir));
  for (const dir of toolDirs) mount("--ro-bind", dir);
  // Noyau read-only (hook and noyau-agent scripts), without its data, its secrets or the other agents' worktrees.
  if (exists(root)) mount("--ro-bind", root);
  mount("--tmpfs", null, data);
  if (exists(path.join(root, ".noyau-worktrees"))) mount("--tmpfs", null, path.join(root, ".noyau-worktrees"));
  for (const name of safeList(root)) if (/^\.env(\..*)?$/.test(name)) mount("--ro-bind", "/dev/null", path.join(root, name));
  const accounts = [];
  const privateRoots = privateAccounts?.roots || [];
  for (const [key, value] of accountEnv || commandEnv(command).pairs) {
    // Only under account folders: a free command does not choose what gets mounted.
    const allowed = path.isAbsolute(value) && accountRoots.some((dir) => inside(path.resolve(value), dir) && path.resolve(value) !== path.resolve(dir)) && exists(value);
    if (!WRITABLE_ENV.has(key) || !allowed) continue;
    const dir = path.resolve(value);
    if (!privateRoots.some((base) => inside(dir, base))) { accounts.push(dir); continue; }
    // An owner's Noyau account: the member gets a private config at that path, with only the account's credentials bound in.
    const overlay = accountOverlay(privateAccounts.overlayRoot, dir);
    mkdir(overlay);
    mount("--bind", overlay, dir);
    for (const name of privateAccounts.files) {
      const file = path.join(dir, name);
      const source = exists(file) ? mirroredFile(file) : null;
      if (source) mount("--ro-bind", source, file);
    }
  }
  // Shared tokens must not be modified by a member.
  for (const file of credentialFiles) if (path.isAbsolute(file) && inside(file, hostHome) && exists(file)) {
    const source = mirroredFile(file);
    if (source) mount("--ro-bind", source, file);
  }
  for (const file of readable) if (exists(file)) mount("--ro-bind", file);
  // Engine launched through a path in the masked HOME (~/bin/claude -> …): otherwise not found, the agent dies at start (126).
  // Outside the HOME, or already in a tool folder mounted read-only (e.g. ~/.local/bin/claude), the path is already visible: mounting a link there fails in bwrap.
  for (const file of launchers) if (path.isAbsolute(file) && inside(file, hostHome) && !toolDirs.some((dir) => inside(file, dir)) && exists(file)) mount("--ro-bind", file);
  for (const dir of [...writable, ...accounts]) if (exists(dir)) mount("--bind", dir);
  for (const { source, dest, readOnly } of binds) if (exists(source)) mount(readOnly ? "--ro-bind" : "--bind", source, dest);
  mount("--bind", real, work);
  const locked = [];
  if (strict) {
    const { parents, envFiles } = strictMounts({ dirs: [work, ...writable.filter((dir) => exists(dir))], hostHome });
    // An empty tmpfs under the folders that come back above it, made read-only once they are all mounted.
    for (const dir of parents) { mount("--tmpfs", null, dir); locked.push(dir); }
    for (const file of envFiles) mount("--ro-bind", "/dev/null", file);
    if (strict.netDir) mount("--ro-bind", strict.netDir, SANDBOX_NET_DIR);
  }
  // From parent to child, whatever the layout (HOME in .data, project in the HOME…); for equal paths, the mask first.
  const depth = (dest) => dest.split(path.sep).filter(Boolean).length;
  mounts.map((item, order) => ({ ...item, order })).sort((a, b) => depth(a.dest) - depth(b.dest) || (a.flag === "--tmpfs" ? 0 : 1) - (b.flag === "--tmpfs" ? 0 : 1) || a.order - b.order)
    .forEach(({ flag, source, dest }) => args.push(...(flag === "--tmpfs" ? [flag, dest] : [flag, source, dest])));
  for (const dir of locked) args.push("--remount-ro", dir);
  if (env) {
    args.push("--clearenv");
    const host = Object.entries(process.env).filter(([key]) => HOST_ENV.includes(key) || HOST_ENV_PATTERN.test(key));
    for (const [key, value] of [...host, ...Object.entries(env)]) if (!UNSET_ENV.includes(key) && /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && value != null) args.push("--setenv", key, String(value));
  } else for (const key of UNSET_ENV) args.push("--unsetenv", key);
  // chdir: a subfolder of the mounted area (git -C, a subfolder's script), never above it.
  const start = chdir && inside(path.resolve(chdir), work) ? path.resolve(chdir) : work;
  args.push("--setenv", "HOME", hostHome, "--setenv", "NOYAU_SANDBOX", "1", "--chdir", start, "--");
  return [...args, ...prefix, ...(command.length ? command : ["/bin/bash", "-l"])];
}

// A private Claude config would stop on onboarding: these keys are copied from the owner's matching config when missing.
const CLAUDE_SEED_KEYS = { json: ["hasCompletedOnboarding", "lastOnboardingVersion", "oauthAccount"], settings: ["theme", "skipDangerousModePermissionPrompt"] };
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } };
// Runs inside the sandbox, as the member: a symlink the member planted can only lead where the member can already write.
const SEED_SCRIPT = `const fs = require("fs"), path = require("path");
for (const { file, values } of JSON.parse(process.argv[1])) {
  try {
    let current = {};
    try { if (!fs.lstatSync(file).isFile()) continue; current = JSON.parse(fs.readFileSync(file, "utf8")); } catch (error) { if (error.code !== "ENOENT") continue; }
    if (!current || typeof current !== "object" || Array.isArray(current)) continue;
    const missing = Object.keys(values).filter((key) => !(key in current));
    if (!missing.length) continue;
    for (const key of missing) current[key] = values[key];
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file + ".noyau-seed", JSON.stringify(current, null, 2), { mode: 0o600 });
    fs.renameSync(file + ".noyau-seed", file);
  } catch {}
}`;

// Seeding run before a member's agent: null when its Claude config is neither the shared HOME one nor a private account copy.
export function seedCommand(command, options, { share, omit = [], node = process.execPath, read = readJson }) {
  const accountEnv = commandEnv(command).pairs;
  const configDir = accountEnv.find(([key]) => key === "CLAUDE_CONFIG_DIR")?.[1];
  const roots = options.privateAccounts?.roots || [];
  const privateDir = configDir && path.isAbsolute(configDir) && roots.some((base) => inside(configDir, base) && path.resolve(configDir) !== path.resolve(base)) ? path.resolve(configDir) : null;
  if (configDir ? !privateDir : !share) return null;
  const files = privateDir ? { json: path.join(privateDir, ".claude.json"), settings: path.join(privateDir, "settings.json") } : { json: path.join(options.hostHome, ".claude.json"), settings: path.join(options.hostHome, ".claude", "settings.json") };
  // Same path on both sides: read on the host (the owner's file), written in the sandbox (the member's copy).
  const seeds = Object.entries(files).map(([kind, file]) => {
    const source = read(file);
    const values = source && typeof source === "object" ? Object.fromEntries(CLAUDE_SEED_KEYS[kind].filter((key) => source[key] !== undefined && !omit.includes(key)).map((key) => [key, source[key]])) : {};
    return { file, values };
  }).filter(({ values }) => Object.keys(values).length);
  if (!seeds.length) return null;
  return sandboxCommand([node, "-e", SEED_SCRIPT, JSON.stringify(seeds)], { ...options, accountEnv, env: null, readable: [], launchers: [] });
}

function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }

// `env -u X KEY=value program …`: KEY=value pairs set before the program.
export function commandEnv(command) {
  const pairs = [];
  if (command[0] !== "env") return { pairs, skip: 0 };
  let index = 1;
  for (; index < command.length; index += 1) {
    const value = String(command[index]);
    if (value === "-u") { index += 1; continue; }
    const match = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(value);
    if (!match) break;
    pairs.push([match[1], match[2]]);
  }
  return { pairs, skip: index };
}

// Files the engine reads at launch (Claude --settings, long launch script).
export function referencedFiles(command, prefixes) {
  return command.filter((value) => typeof value === "string" && path.isAbsolute(value) && prefixes.some((prefix) => path.resolve(value) === value && inside(value, prefix)));
}

// The selected executable, not caller-supplied arguments, determines which subscription is exposed.
export function sharedCredentialEngine(command, binaries) {
  const executable = command[commandEnv(command).skip];
  if (typeof executable !== "string") return null;
  for (const [engine, binary] of Object.entries(binaries)) {
    if (binary && (executable === binary || (!path.isAbsolute(executable) && executable === path.basename(binary)))) return engine;
  }
  return null;
}

export function sharedCredentialConfigDirectory(command, engine) {
  const key = engine === "claude" ? "CLAUDE_CONFIG_DIR" : engine === "codex" ? "CODEX_HOME" : engine === "antigravity" ? "HOME" : null;
  return key ? commandEnv(command).pairs.find(([name]) => name === key)?.[1] || null : null;
}
