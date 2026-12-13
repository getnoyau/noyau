// SPDX-License-Identifier: AGPL-3.0-only
// "Isolate my own agents" (opt-in): the administrators' agents run in the members' sandbox. This file decides which agents
// are covered and what each one gets: its project, its conversations in that folder, its Git identity.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { publicError } from "./http-error.js";
import { isInside } from "./platform/path-inside.js";
import { gitDirs } from "./project-sandbox.js";

const execFileAsync = promisify(execFile);
const FEATURE_KEY = "own-agent-isolation";
export const PROJECT_MODES = ["on", "off"];
// Where the relay folder appears in the sandbox: a short path, whatever the data folder is.
const SANDBOX_SSH_DIR = "/tmp/noyau-ssh";
// The owner's instructions, read-only: no settings, hooks or MCP servers, which may hold secrets.
const INSTRUCTIONS = { claude: ["CLAUDE.md", "skills", "commands", "agents", "rules"], codex: ["AGENTS.md", "skills", "prompts"] };

export class OwnAgentIsolation {
  /** unavailable(): why the sandbox cannot run here ("platform", "missing", "forced-off", "agent-user"), or null. */
  constructor({ featureStore, projects, isAdmin, unavailable = () => null }) {
    Object.assign(this, { featureStore, projects, isAdmin, unavailable });
  }

  enabled() { return this.featureStore.get(FEATURE_KEY)?.enabled === true; }

  async setEnabled(enabled) { await this.featureStore.set(FEATURE_KEY, { enabled: enabled === true, updatedAt: new Date().toISOString() }); }

  owns(profileId) { return !profileId || this.isAdmin(profileId); }

  /** Whether the agents an administrator runs in this project are isolated: the project's own choice, else the general setting. */
  coversProject(projectId) {
    const project = projectId ? this.projects.get(projectId) : null;
    if (project && this.owns(project.profileId) && PROJECT_MODES.includes(project.agentIsolation)) return project.agentIsolation === "on";
    return this.enabled();
  }

  /** At least one agent may need it: keeps the credential copies fresh. */
  inUse() { return this.enabled() || Object.values(this.projects.all()).some((project) => project?.agentIsolation === "on"); }

  /** isolationRequired: started by an isolated agent, so never freer than it. The owner's own terminals stay on the machine. */
  applies({ profileId = null, projectId = null, assistant = null, isolationRequired = false }) {
    if (!this.owns(profileId)) return false;
    return isolationRequired || (assistant !== "shell" && this.coversProject(projectId));
  }

  /** An agent that must be isolated never starts without its sandbox. */
  assertAvailable() {
    const reason = this.unavailable();
    if (reason) throw publicError("isolation-unavailable", "This agent must run isolated, but the sandbox is not available on this machine. Install bubblewrap, or turn isolation off in Settings > Administration > Security.", 409);
  }
}

const realpath = (file) => { try { return fs.realpathSync(file); } catch { return null; } };

/**
 * The Git folder of a linked worktree, only when that folder names the worktree back: an agent can write its own `.git` file,
 * so on its own that file could point at any folder of the machine.
 */
export function verifiedCommonDir(worktree) {
  const repo = gitDirs(worktree);
  if (!repo?.gitdir) return repo?.common ? realpath(repo.common) : null;
  const gitdir = realpath(repo.gitdir);
  if (!gitdir || path.basename(path.dirname(gitdir)) !== "worktrees") return null;
  try {
    const back = realpath(path.resolve(gitdir, fs.readFileSync(path.join(gitdir, "gitdir"), "utf8").trim()));
    if (back !== realpath(path.join(repo.top, ".git"))) return null;
  } catch { return null; }
  return path.dirname(path.dirname(gitdir));
}

/** Worktrees of a repository whose own `.git` file leads back to it. */
export function verifiedWorktrees(commonDir) {
  const common = realpath(commonDir);
  if (!common) return [];
  let names = [];
  try { names = fs.readdirSync(path.join(common, "worktrees")); } catch { return []; }
  return names.map((name) => {
    try {
      const dotGit = path.resolve(common, "worktrees", name, fs.readFileSync(path.join(common, "worktrees", name, "gitdir"), "utf8").trim());
      // lstat: a link planted in a writable folder must not stand for the worktree it points at.
      if (path.basename(dotGit) !== ".git" || !fs.lstatSync(dotGit).isFile()) return null;
      const worktree = realpath(path.dirname(dotGit));
      return worktree && verifiedCommonDir(worktree) === common ? worktree : null;
    } catch { return null; }
  }).filter(Boolean);
}

/** Folders an isolated agent may write: its own, its project's, their repositories and those repositories' worktrees. */
export function ownWritableDirs({ cwd, rootPath = null, extra = [] }) {
  const out = new Set();
  for (const dir of [cwd, rootPath, ...extra].filter(Boolean)) {
    const real = realpath(dir);
    if (!real) continue;
    out.add(real);
    const common = verifiedCommonDir(real);
    if (!common) continue;
    out.add(common);
    for (const worktree of verifiedWorktrees(common)) out.add(worktree);
  }
  // A folder inside another one is already there.
  return [...out].filter((dir) => ![...out].some((other) => other !== dir && isInside(other, dir)));
}

const claudeSlug = (cwd) => path.resolve(cwd).replace(/[^a-zA-Z0-9]/g, "-");
const argumentAfter = (command, names) => { const index = command.findIndex((value) => names.includes(value)); return index >= 0 ? String(command[index + 1] || "") : ""; };
const THREAD_ID = /^[a-zA-Z0-9_-]{8,80}$/;

const lstat = (file) => { try { return fs.lstatSync(file); } catch { return null; } };

/** Copies a thread to `base`/`relative` when it is newer. One side is writable by an agent: no link is ever followed. */
function copyThread(source, base, relative) {
  const from = lstat(source), target = path.join(base, relative);
  if (!from?.isFile() || source === target) return;
  let dir = base;
  for (const part of path.dirname(relative).split(path.sep).filter((item) => item !== ".")) {
    dir = path.join(dir, part);
    const current = lstat(dir);
    if (!current) fs.mkdirSync(dir, { mode: 0o700 });
    else if (!current.isDirectory()) return;
  }
  const existing = lstat(target);
  if (existing?.isFile() && existing.mtimeMs >= from.mtimeMs) return;
  if (existing) fs.rmSync(target);
  fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
}

const isolatedCodexDir = (sessions, agentKey) => path.join(sessions, "isolated", String(agentKey).replace(/[^\w-]/g, "_"));
function newestThread(sessions, thread) {
  return fs.readdirSync(sessions, { recursive: true }).filter((file) => file.endsWith(`${thread}.jsonl`)).map((file) => ({ file, stat: lstat(path.join(sessions, file)) }))
    .filter(({ stat }) => stat?.isFile()).sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)[0]?.file || null;
}
// "isolated/<agent>/2026/…" and "2026/…" name the same thread.
const threadPath = (file) => (file.startsWith(`isolated${path.sep}`) ? file.split(path.sep).slice(2).join(path.sep) : file);

/** Isolation lifted: Codex looks threads up in its usual tree, so this agent's one goes back there. */
export function releaseCodexThread({ configDir, agentKey, threadId }) {
  if (!THREAD_ID.test(String(threadId || ""))) return;
  const sessions = path.join(configDir, "sessions");
  try {
    const dir = isolatedCodexDir(sessions, agentKey);
    const file = newestThread(dir, threadId);
    if (file) copyThread(path.join(dir, file), sessions, file);
  } catch { /* never isolated, or thread gone */ }
}

/**
 * Conversation folders, mounted from their usual place so history, resuming and account switches keep working: Claude's folder
 * for this working directory, and a Codex folder of the agent's own (Codex mixes every project in one tree).
 * wasIsolated false: a thread started on the machine is brought in once. Afterwards the agent's own reports are not trusted.
 */
export function conversationMounts({ engine, configDir, cwd, agentKey, command = [], transcriptPath = null, wasIsolated = true }) {
  if (engine === "claude") {
    const dir = path.join(configDir, "projects", claudeSlug(cwd));
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const thread = argumentAfter(command, ["--resume"]);
    if (!wasIsolated && THREAD_ID.test(thread) && transcriptPath && path.basename(transcriptPath) === `${thread}.jsonl`) {
      try { copyThread(transcriptPath, dir, `${thread}.jsonl`); } catch { /* thread gone: the engine says so */ }
    }
    return [{ source: dir, dest: dir }];
  }
  if (engine === "codex") {
    const sessions = path.join(configDir, "sessions");
    fs.mkdirSync(sessions, { recursive: true, mode: 0o700 });
    const dir = isolatedCodexDir(sessions, agentKey);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const thread = argumentAfter(command, ["resume", "fork"]);
    if (!wasIsolated && THREAD_ID.test(thread)) {
      const file = newestThread(sessions, thread);
      try { if (file) copyThread(path.join(sessions, file), dir, threadPath(file)); } catch { /* same */ }
    }
    return [{ source: dir, dest: sessions }];
  }
  return [];
}

export function instructionMounts({ engine, configDir }) {
  return (INSTRUCTIONS[engine] || []).map((name) => path.join(configDir, name)).filter((file) => fs.existsSync(file)).map((file) => ({ source: file, dest: file, readOnly: true }));
}

/** Git identity and, with a relay, pushes over SSH (HTTPS remotes of the same hosts included). */
export function gitEnvironment({ identity = {}, hosts = [], ssh = false }) {
  const config = Object.entries({ "user.name": identity.name, "user.email": identity.email }).filter(([, value]) => value);
  if (ssh) for (const host of hosts) config.push([`url.git@${host}:.pushInsteadOf`, `https://${host}/`]);
  const env = { GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_COUNT: String(config.length) };
  config.forEach(([key, value], index) => { env[`GIT_CONFIG_KEY_${index}`] = key; env[`GIT_CONFIG_VALUE_${index}`] = value; });
  if (ssh) {
    // -F /dev/null: system files look foreign-owned in the sandbox's user namespace and ssh would refuse them.
    env.GIT_SSH_COMMAND = `ssh -F /dev/null -o UserKnownHostsFile=${SANDBOX_SSH_DIR}/known_hosts -o StrictHostKeyChecking=yes -o IdentityAgent=${SANDBOX_SSH_DIR}/agent.sock`;
  }
  return env;
}
export const sshMount = (dir) => ({ source: dir, dest: SANDBOX_SSH_DIR, readOnly: true });

// These run an engine or Chrome on the machine itself, with every right, on the caller's words.
const HOST_TOOLS = /^\/api\/(?:ai\/jobs|agent-tools\/(?:claude-design|chrome))\/?$/;
const AGENT_TARGET = /^\/api\/agent-tools\/agents\/([^/]+)(?:\/|$)/;
const MIGRATE_TARGET = /^\/api\/sessions\/([^/]+)\/migrate\/?$/;

/** An isolated agent must not get an agent that runs on the machine to act or read for it. */
export function isolatedAgentGate({ sessions, resolve }) {
  return async (request, response, next) => {
    const caller = request.agentSessionId ? sessions.get(request.agentSessionId) : null;
    if (!caller?.isolated) return next();
    const refuse = (error) => response.status(403).json({ error, code: "isolated-agent" });
    if (request.method === "POST" && HOST_TOOLS.test(request.path)) return refuse("This tool runs on the machine itself: it is not available to an isolated agent.");
    const match = AGENT_TARGET.exec(request.path) || MIGRATE_TARGET.exec(request.path);
    if (!match || (match[1] === "create" && request.method === "POST")) return next();
    try {
      const target = decodeURIComponent(match[1]);
      const own = target === request.agentSessionId || target === caller.agentId;
      const found = own ? null : await resolve(target, request.profile?.id);
      if (!own && !sessions.get(found.sessionId)?.isolated) return refuse("An isolated agent can only reach other isolated agents.");
      // Another project would give it other folders, or no isolation at all.
      if (/\/assign-project\/?$/.test(request.path)) return refuse("An isolated agent cannot move an agent to another project.");
      return next();
    } catch (error) { return next(error); }
  };
}

export async function gitIdentity({ run = execFileAsync, home } = {}) {
  const read = (key) => run("git", ["config", "--global", "--get", key], { timeout: 5000, cwd: home || "/", env: { PATH: process.env.PATH, HOME: home || process.env.HOME } }).then(({ stdout }) => stdout.trim(), () => "");
  const [name, email] = await Promise.all([read("user.name"), read("user.email")]);
  return { name, email };
}
