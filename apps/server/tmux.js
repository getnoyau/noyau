// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import { pauseAtCreation } from "./screen-control/pause.js";
import { effectivePermissionMode, permissionArgs, permissionModeOf } from "../../packages/shared/permission-modes.js";
import { copyClaudeTranscript } from "./claude-transcript-move.js";
import { canonicalPath } from "./real-path.js";
import { engineOf, launchPlan, normalizeRestrictions } from "./agent-restrictions.js";
import { recordedLevel } from "./autonomy.js";
import { withToken } from "./claude-long-token.js";
import { commandEnv } from "./sandbox.js";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { resolveTrustPrompt } from "./trust-prompt.js";
import { paneAgentState } from "./agent-status.js";
import { ERROR_LINE, firstErrorLine } from "./engine-health.js";
import { ENGINE_MISSING, EngineMissingError, isEngineMissing } from "./engine-presence.js";
import { agentIdentity } from "./agent-identity.js";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { CLAUDE_ACCOUNT_PROVIDER_ENV } from "./claude-account-env.js";
import { confirmSubmitted, endsWithText, hasInput, inputHolds, inputIsEmpty } from "./submit-confirm.js";
import { PendingPastes } from "./pending-paste.js";
import { parsePanePrompt } from "./pane-prompt.js";
import { publicError } from "./http-error.js";
import { returnToComposer } from "./terminal-overlay.js";
import { engineEntry, genericLaunchArgs, isGenericEngine, normalizeCustomCommand } from "./engine-registry.js";
import { scrubServerEnvCommands, tmuxClientEnv } from "./agent-env.js";
import { runnerCall } from "./project-exec.js";
import { HOURLY, swallow } from "./observability.js";
import { accountSettingsArgs, autoModeHooks, defaultSettingsArgs } from "./claude-agent-settings.js";
import { claudeGuardrailSettings, repositoryStopHook } from "./agent-guardrails.js";
import { claudeAutoModeSettings } from "../../packages/shared/agent-guardrails.js";
import { createAutoModeDetector } from "./claude-auto-mode.js";
import { canSleep } from "./sessions/agent-awake-reasons.js";
import { STEER_SETTLE_MS, TMUX_SEPARATOR, batchTmuxCommands, chainCommands, literalKeyCommands, shellQuote, steerKeys, submitTextCommands, tmuxArgument } from "./tmux-commands.js";

// apps/server/index.js imports these from here.
export { batchTmuxCommands, literalKeyCommands, submitTextCommands };

// How long an automatic message waits for a menu to close, as long as it waits for a draft (InputGate.waitFree).
const COMPOSER_WAIT_MS = 30 * 60_000;
const COMPOSER_POLL_MS = 2000;
// How long typed text may take to show in the input.
const TAKEN_WAIT_MS = 2500;
const TAKEN_POLL_MS = 150;
const KNOWN_INPUTS = new Set(["claude", "claude-design", "codex", "antigravity"]);
// A question that stays open while an agent wakes up needs its person: no need to wait the whole start.
const QUESTION_WAIT_MS = 8000;
// Outcome of an attempt that typed nothing: the message stays held.
const HELD = Symbol("held");

const COMPOSER_COVERED = "composer_covered";
const NOT_TAKEN = "message_not_taken";
const composerCovered = (kind) => publicError(COMPOSER_COVERED, kind === "blank"
  ? "Message not sent: the agent's terminal shows nothing yet. Send again in a moment."
  : "Message not sent: a menu or a question is open in the agent's terminal. Close or answer it, then send again.", 409);
const notTaken = () => publicError(NOT_TAKEN, "Message not sent: the agent's terminal did not take it. Send again in a moment.", 409);
// Pasted and not drawn yet, or another text still ahead of it: kept, never typed again on top.
const stillWaiting = (paste) => Object.assign(publicError(NOT_TAKEN, "Waiting: the agent is busy and has not read the message yet. It goes out by itself.", 409), { isWaiting: true, isDraft: Boolean(paste?.isDraft), paste });

// Runs an agent's operations one after the other; a failed one does not stop the next.
function inTurn(queues, id, operation) {
  const previous = queues.get(id) || Promise.resolve();
  const run = previous.catch(() => {}).then(operation);
  const tail = run.catch(() => {});
  queues.set(id, tail);
  tail.then(() => { if (queues.get(id) === tail) queues.delete(id); });
  return run;
}

// No update check, no usage analytics sent to OpenAI ([analytics] enabled = false).
const CODEX_LAUNCH_CONFIG = ["-c", "check_for_update_on_startup=false", "-c", "analytics.enabled=false"];

export const opensShell = (assistant) => assistant === "shell" || Boolean(engineEntry(assistant)?.custom);

const SCREEN_MCP = fileURLToPath(new URL("../../scripts/noyau-desktop-mcp.mjs", import.meta.url));
const ACP_BRIDGE = fileURLToPath(new URL("./acp-bridge.mjs", import.meta.url));
const DEDICATED_ASSISTANTS = ["codex", "claude", "claude-design", "shell", "antigravity"];
const launchableAssistant = (assistant) => DEDICATED_ASSISTANTS.includes(assistant) || isGenericEngine(assistant);

const execFileAsync = promisify(execFile);

const HIBERNATE_SCREEN = "printf '\\n  Noyau put this agent to sleep to free up PC memory.\\n  Send it a message: it will wake up and resume its conversation.\\n'; exec sleep 2147483647";

// $1: headline, $2: the CLI's first error line (arguments, never spliced into the script).
const LAUNCH_FAILED_SCREEN = "printf '\\n  %s\\n  %s\\n\\n  Switch its engine or restart it once the CLI is fixed.\\n' \"$1\" \"$2\"; exec sleep 2147483647";
const LAUNCH_WINDOW_MS = 15_000;
// A CLI that was never seen ready and is gone this soon after its launch failed to start: it did not run.
const YOUNG_LAUNCH_MS = 60_000;
const ERROR_TAIL_LINES = 8;

const SUSPENDED_SCREEN = "printf '\\n  An administrator removed agents from this account: this agent is stopped.\\n  Its conversation is preserved; it will resume when access is restored.\\n'; exec sleep 2147483647";

/**
 * tmux socket folder: some distributions (openSUSE) build it as /run/tmux, created by systemd at boot.
 * Without systemd (container, WSL), every tmux command then fails: fall back to the temporary folder.
 */
export async function prepareTmuxSocketDir(binary = "tmux", { env = process.env, exec = execFileAsync, log = console.warn, tmpdir = os.tmpdir() } = {}) {
  if (env.TMUX_TMPDIR) return null;
  const failure = await exec(binary, ["-u", "list-sessions"], { env }).then(() => "", (error) => String(error.stderr || error.message || ""));
  const match = failure.match(/couldn't create directory (\S+)/);
  if (!match) return null;
  env.TMUX_TMPDIR = tmpdir;
  log(`[tmux] ${match[1]} unavailable (no systemd): tmux sockets in ${tmpdir}`);
  return tmpdir;
}

const MEMORY_WAIT = "\nReview this memory and wait for the next request. Do not execute earlier tasks.";
// With a launch instruction, "wait for the next request" would contradict it: the agent handles it.
export function launchPrompt(memoryInitial, prompt) {
  if (!prompt) return memoryInitial || "";
  if (!memoryInitial) return prompt;
  return `${memoryInitial.endsWith(MEMORY_WAIT) ? `${memoryInitial.slice(0, -MEMORY_WAIT.length)}\nReview this memory, then handle the request below.` : memoryInitial}\n\n${prompt}`;
}

// execFile's raw error repeats the whole command line (agent token, injected memory, instruction): it would reach the interface as is.
// A server that is going down first cuts its clients off ("server exited unexpectedly", "lost server"), then stops answering.
const SERVER_GONE = /no server running|failed to connect|error connecting|server exited|lost server/i;

export function tmuxFailure(command, error) {
  const detail = String(error?.stderr || "").trim() || String(error?.message || "").split("\n")[0].replace(/^Command failed:.*$/, "").trim();
  const failure = new Error(`tmux ${command} failed${detail ? `: ${detail}` : ""}`);
  Object.assign(failure, { code: error?.code, signal: error?.signal, stderr: error?.stderr || "", stdout: error?.stdout || "" });
  return failure;
}

function wait(milliseconds) {
  return new Promise((resolve) => { setTimeout(resolve, milliseconds); });
}
const SESSION_PATTERN = /^[a-zA-Z0-9_-]{1,80}$/;
// window_activity moves with pane output (session_activity only with client input): it tells whether a pane can have changed.
const FORMATS = ["#{session_name}", "#{session_activity}", "#{session_windows}", "#{pane_current_command}", "#{pane_current_path}", "#{pane_pid}", "#{window_activity}"].join("\t");
const STILL_PANE_MAX_AGE = 30_000;
const MAX_MESSAGE_CHARS = 50_000;
const SESSION_GONE = "session-gone";
const CLAUDE_DESIGN_PROMPT = "You are a dedicated Claude Design agent. Handle design/UI/UX requests forwarded by other agents in the same project. Produce concrete results directly in the repository code: pages, CSS and components stay in the repo, never in Noyau shared files. Use Noyau shared files (node scripts/noyau-file.mjs put) only for generated images/assets, because users cannot open a /tmp/ path. Do not change business logic unless required for design.";

export function validSessionId(id) {
  return SESSION_PATTERN.test(id);
}

export function createSessionId() {
  const suffix = crypto.randomBytes(2).toString("hex");
  return `noyau-agent-${Date.now().toString(36)}-${suffix}`;
}

export function classifyAssistant(command, storedAssistant) {
  if (storedAssistant) return storedAssistant;
  if (command.includes("claude")) return "claude";
  if (command.includes("codex")) return "codex";
  if (command.includes("antigravity") || /\bagy\b/.test(command)) return "antigravity";
  return "shell";
}

// tmux rejects past ~16 KB ("command too long"): margin for cwd, env and UTF-8.
const MAX_INLINE_COMMAND_BYTES = 8000;
const TMUX_VALUE_FLAGS = new Set(["-s", "-t", "-c", "-e", "-n"]);

const READ_CACHE_MS = 1000;
const READ_ONLY_TMUX = new Set(["capture-pane", "list-sessions", "list-panes", "list-windows", "display-message", "show-options", "has-session", "list-clients"]);

// The folder as given and where it really was: an isolated agent could later turn it into a link to somewhere else.
function isolatedFolder(args, index, fallback) {
  const flag = args.indexOf("-c");
  const folder = flag > 0 && flag < index ? args[flag + 1] : fallback;
  return { path: folder, real: canonicalPath(folder) };
}

// Claude in Chrome on by default for every Claude agent launch; NOYAU_CLAUDE_CHROME=0 turns it off. Said aloud when computer
// control replaces it: the account's own settings may turn it on. Not asked for on an account whose sign-in cannot use it.
function claudeChromeArgs({ isReplaced = false, isUnsupported = false } = {}, env = process.env) {
  if (isReplaced) return ["--no-chrome"];
  return isUnsupported || env.NOYAU_CLAUDE_CHROME === "0" ? [] : ["--chrome"];
}

// The screen tools of an agent allowed to use the computer. "=" because the option otherwise swallows what follows it.
const screenMcpArgs = () => [`--mcp-config=${JSON.stringify({ mcpServers: { "noyau-desktop": { command: process.execPath, args: [SCREEN_MCP] } } })}`];

export class TmuxController {
  /** @type {PendingPastes | undefined} */ pendingPastes;
  /** What the server knows of an agent, to tell a lost paste. @type {import("./pending-paste.js").PasteProof | undefined} */ pasteProof;

  constructor({ binary = "tmux", store, workspaceRoot, codexBinary = "codex", claudeBinary = "claude", antigravityBinary = "antigravity", antigravityArgs = [], codexSessionsRoot = path.join(os.homedir(), ".codex", "sessions"), agentSettingsRoot = null, memory = null, launchRoot = null, claudeConfigForAccount = null, codexConfigFile = path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "config.toml"), serverScope = null, agentSlice = null, acpStateRoot = null, agentToken = null, fullAccessAllowed = null, agentsAllowed = null, terminalAllowed = null, launchAllowed = null, sandbox = null, ownIsolation = null, agentEnv = {}, isolation = null, guardrailsFor = null, claudeAutoMode = null }) {
    /** Set by the server: the conversation a running Codex shows. @type {((id: string) => Promise<string | null>) | null} */
    this.findCodexThread = null;
    this.binary = binary;
    // Isolated agent user ({ tmuxSocket, runnerSocket }): agents live in a tmux server owned by that user, reached by socket path.
    this.isolation = isolation;
    // Server's local address and data folder: the agent's hooks and tools no longer assume port 4242.
    this.agentEnv = agentEnv;
    // Sandbox (batch U3): { applies(profileId), wrap(command, { cwd, profileId, id }) }.
    this.sandbox = sandbox;
    // Administrators' agents isolated on request (own-agent-isolation.js): decided per agent, at each launch.
    this.ownIsolation = ownIsolation;
    this.agentToken = agentToken;
    this.fullAccessAllowed = fullAccessAllowed;
    this.guardrailsFor = guardrailsFor;
    this.claudeAutoMode = claudeAutoMode || createAutoModeDetector({ binary: claudeBinary });
    this.agentsAllowed = agentsAllowed;
    this.terminalAllowed = terminalAllowed;
    // launchAllowed(profileId, { cwd, projectId }): the owner may still work in that folder and project.
    this.launchAllowed = launchAllowed;
    this.serverScope = serverScope;
    this.agentSlice = agentSlice;
    this.codexSessionsRoot = codexSessionsRoot;
    this.agentSettingsRoot = agentSettingsRoot;
    this.memory = memory;
    this.claudeConfigForAccount = claudeConfigForAccount;
    this.codexConfigFile = codexConfigFile;
    this.store = store;
    this.workspaceRoot = workspaceRoot;
    this.commands = { codex: codexBinary, claude: claudeBinary, "claude-design": claudeBinary, antigravity: antigravityBinary };
    // Antigravity exposes no known options yet: the command line stays configurable.
    this.antigravityArgs = antigravityArgs;
    this.launchRoot = launchRoot || agentSettingsRoot || path.join(os.tmpdir(), "noyau");
    this.acpStateRoot = acpStateRoot || path.join(this.launchRoot, "acp");

    // Hooks wired by index.js after construction, and lazy state created on first use: declared for the type checker only.
    /** @type {((entry: any) => Promise<string | null>) | undefined} */ this.defaultClaudeAccount;
    /** @type {((profileId: string, accountDir: string) => any) | undefined} */ this.memberAccountDir;
    /** @type {((engine: "codex", entry: any) => { root: string } | null) | undefined} */ this.memberRoot;
    /** @type {((accountId: string) => any) | undefined} */ this.prepareClaudeAccount;
    /** @type {(() => number | null) | undefined} */ this.autoCompactTokens;
    /** @type {((assistant: string) => Promise<string | null>) | undefined} */ this.findCli;
    /** @type {Map<string, number> | undefined} */ this.unready;
    /** @type {((accountId: string) => string) | undefined} */ this.codexHomeForAccount;
    /** @type {((accountId: string) => any) | undefined} */ this.prepareCodexAccount;
    /** @type {((accountId: string, assistant: string) => Promise<Record<string, string>>) | undefined} */ this.engineAccountEnvironment;
    /** @type {((accountId: string) => any) | undefined} */ this.ensureChromeForAccount;
    /** @type {((id: string, launching?: any) => boolean) | undefined} */ this.screenControlEnabled;
    /** @type {((id: string, launching?: any) => boolean) | undefined} */ this.replacesChrome;
    /** @type {((accountId?: string | null) => Promise<boolean>) | undefined} */ this.lacksChrome;
    /** @type {((id: string) => string | null) | undefined} */ this.engineBinary;
    /** @type {((id: string) => Record<string, string>) | undefined} */ this.engineEnvironment;
    /** @type {any} */ this.engineHealth;
    /** @type {any} */ this.inputGate;
    /** @type {Map<string, Promise<void>> | undefined} */ this.fallingAsleep;
    /** Why nothing may write to an agent, set by the server. @type {((by: { byPerson?: boolean }) => Promise<Error | null>) | undefined} */ this.refusal;
    /** @type {((target: string) => Promise<void>) | undefined} */ this.memoryGate;
    /** @type {((id: string) => void) | undefined} */ this.onStopped;
    /** Set by the server: the live session of an archived agent, brought back. @type {((id: string) => Promise<string | null>) | undefined} */ this.revive;
    /** @type {Map<string, Promise<boolean>> | undefined} */ this.starting;
    // Set by the server: the person has just stopped this agent (sessions/agent-stop.js).
    /** @type {((id: string) => boolean) | undefined} */ this.isHeld;
    /** @type {((id: string, startedAt: number) => boolean) | undefined} */ this.stoppedSince;
    /** @type {((id: string) => void) | undefined} */ this.releaseHold;
    /** @type {((id: string, entry: any) => boolean) | undefined} */ this.restoreAsleep;
    /** @type {((id: string) => Promise<any>) | undefined} */ this.wake;
    /** @type {number | undefined} */ this.launchWindowMs;
    /** @type {number | undefined} */ this.launchPollMs;
    /** @type {Promise<any> | undefined} */ this.socketDirReady;
    /** @type {Map<string, any> | undefined} */ this.readCache;
    /** @type {Map<string, number> | undefined} */ this.outputAt;
    /** @type {((id: string) => void) | null} a message reached this agent */
    this.onDelivered = null;
    /** @type {((id: string) => void) | null} */
    this.onLaunched = null;
    /** @type {Map<string, Promise<any>> | undefined} */ this.launches;
    /** @type {Map<string, Promise<any>> | undefined} */ this.submitQueues;
    /** @type {Map<string, Promise<any>> | undefined} */ this.automaticQueues;
    /** @type {Map<string, Promise<any>> | undefined} */ this.waking;
    /** @type {import("./sessions/message-outbox.js").MessageOutbox | undefined} */ this.outbox;
    /** @type {Array<{ target: string, resolve: Function, reject: Function }> | undefined} */ this.captureQueue;
  }

  // Only the accounts from the settings are used: the shared ~/.claude profile changes identity on any /login.
  async bindClaudeAccount(id, entry) {
    if (entry?.assistant !== "claude") return entry;
    // Thread written elsewhere (agent launched before the binding): copied before resuming.
    const accountId = entry.claudeAccountId || await this.defaultClaudeAccount?.(entry).catch(() => null);
    if (!accountId) return entry;
    return this.moveClaudeAccount(id, entry, accountId);
  }

  // Switches an agent's account without losing its thread: the conversation follows into the target account's folder.
  async moveClaudeAccount(id, entry, accountId) {
    const root = this.claudeRootFor(entry.profileId, accountId);
    const transcriptPath = await copyClaudeTranscript(entry.transcriptPath, root).catch(() => null) || entry.transcriptPath || null;
    const next = { ...entry, claudeAccountId: accountId || null, transcriptPath };
    if (id && this.store.get?.(id)) await this.store.set(id, { ...this.store.get(id), claudeAccountId: accountId || null, transcriptPath });
    return next;
  }

  // Where the agent's Claude really writes: a sandboxed member writes into its private copy of the account (memberAccountDir).
  claudeRootFor(profileId, accountId) {
    const root = accountId ? this.claudeConfigForAccount(accountId) : path.join(os.homedir(), ".claude");
    return accountId && profileId && this.memberAccountDir && this.sandbox?.applies(profileId) ? this.memberAccountDir(profileId, root) : root;
  }

  // Files the agent reads (settings, launch scripts). Isolated, it reads them through an ACL entry that group bits cap.
  agentFileMode(executable = false) {
    if (!this.isolation) return executable ? 0o700 : 0o600;
    return executable ? 0o750 : 0o640;
  }

  // The launch folder also lets the isolated agent delete its one-shot script.
  agentDirMode(writable = false) {
    if (!this.isolation) return 0o700;
    return writable ? 0o770 : 0o750;
  }

  // Variables set on every agent: its id and, when the server issues one, its account-bound token.
  sessionEnv(id) {
    const env = ["-e", `NOYAU_SESSION_ID=${id}`];
    for (const [key, value] of Object.entries(this.agentEnv || {})) if (value) env.push("-e", `${key}=${value}`);
    if (this.agentToken) env.push("-e", `NOYAU_AGENT_TOKEN=${this.agentToken(id)}`);
    return env;
  }

  // respawn-pane -e only reaches the new process: the session environment, inherited by new windows and panes,
  // would keep the previous token. Values never reach a log (tmuxFailure keeps only tmux's own message).
  async syncSessionEnv(id) {
    if (!validSessionId(id)) return false;
    const env = this.sessionEnv(id);
    for (let index = 1; index < env.length; index += 2) {
      const at = env[index].indexOf("=");
      await this.run(["set-environment", "-t", `=${id}`, env[index].slice(0, at), env[index].slice(at + 1)]);
    }
    return true;
  }

  // At startup the signing secret or the token format may have changed: every live Noyau session gets fresh values.
  async refreshSessionEnvs() {
    const live = await this.list().catch(() => []);
    let refreshed = 0;
    let failed = 0;
    for (const session of live) {
      if (!session.id || !this.store?.get?.(session.id)) continue;
      try { if (await this.syncSessionEnv(session.id)) refreshed += 1; }
      catch (error) { failed += 1; console.warn(`[agents] environment of ${session.id} not refreshed: ${error.message}`); }
    }
    return { refreshed, failed };
  }

  // Full access (yolo): only when the owning account is allowed it. No account = the admin's legacy session.
  fullAllowed(profileId) {
    return !profileId || !this.fullAccessAllowed || Boolean(this.fullAccessAllowed(profileId));
  }

  // "agents" right withdrawn: no launch, wake-up or restart for this account.
  // Shell and free commands (custom, ACP) amount to a terminal on the machine: the "terminal" right is needed too.
  assertAgentsAllowed(profileId, assistant = null) {
    if (profileId && this.agentsAllowed && !this.agentsAllowed(profileId)) throw Object.assign(new Error("This account's agents were suspended by an administrator."), { statusCode: 403 });
    if (profileId && assistant && opensShell(assistant) && this.terminalAllowed && !this.terminalAllowed(profileId)) throw Object.assign(new Error("Host terminal is restricted to administrators."), { statusCode: 403 });
  }

  // A relaunch re-mounts the agent's folder writable: an owner who lost that folder or project does not get it back this way.
  assertLaunchAllowed(profileId, { cwd = null, projectId = null } = {}) {
    if (profileId && this.launchAllowed && !this.launchAllowed(profileId, { cwd, projectId })) throw Object.assign(new Error("This folder or project is no longer open to this account: the agent cannot restart."), { statusCode: 403 });
  }

  // Stops the engine without deleting the agent: its conversation stays, it restarts if the right comes back.
  async suspend(id) {
    if (!validSessionId(id) || !id.startsWith("noyau-") || !this.store.get(id)) return false;
    if (this.memory) await this.memory.capture(id, this.store.get(id)).catch(swallow("tmux.suspend.memory", { ignore: ["ENOENT"] }));
    await this.run(["respawn-pane", "-k", "-t", `=${id}:0.0`, "sh", "-c", SUSPENDED_SCREEN]).catch(() => {});
    await this.store.set(id, { ...this.store.get(id), suspendedAt: new Date().toISOString(), hibernatedAt: null });
    return true;
  }

  async launchEnvironment(assistant, claudeAccountId, codexAccountId, engineAccountId = null) {
    // Other engines' accounts (engine-accounts.js): the account's own directory, plus the engine's usual variables.
    if (engineAccountId && !["claude", "claude-design", "codex", "shell"].includes(assistant) && this.engineAccountEnvironment) {
      const variables = await Promise.resolve(this.engineAccountEnvironment(engineAccountId, assistant)).catch(() => null);
      if (variables) return ["env", ...Object.entries({ ...(this.engineEnvironment?.(assistant) || {}), ...variables }).map(([key, value]) => `${key}=${value}`)];
    }
    if (assistant !== "codex" || !codexAccountId || !this.codexHomeForAccount) return this.accountEnvironment(assistant, claudeAccountId);
    try {
      await this.prepareCodexAccount?.(codexAccountId);
      return ["env", `CODEX_HOME=${this.codexHomeForAccount(codexAccountId)}`];
    } catch { return []; }
  }

  accountEnvironment(assistant, accountId) {
    // Engine-specific variables (OPENCODE_CONFIG for Ollama models), set by index.js.
    const engineVariables = assistant === "claude" ? [] : Object.entries(this.engineEnvironment?.(assistant) || {}).map(([key, value]) => `${key}=${value}`);
    if (engineVariables.length) return ["env", ...engineVariables];
    if (!accountId || assistant !== "claude") return [];
    if (!this.claudeConfigForAccount) throw new Error("Claude account unavailable.");
    return ["env", ...CLAUDE_ACCOUNT_PROVIDER_ENV.flatMap((key) => ["-u", key]), `CLAUDE_CONFIG_DIR=${this.claudeConfigForAccount(accountId)}`];
  }

  async memoryLaunch(id, metadata) {
    if (!this.memory || metadata.assistant === "shell" || metadata.assistant === "custom") return { args: [], initial: "" };
    const context = await this.memory.prepare(id, metadata);
    if (["claude", "claude-design"].includes(metadata.assistant)) return { args: ["--append-system-prompt", context.instructions], initial: "" };
    if (metadata.assistant === "codex") {
      const config = await fs.readFile(this.codexConfigFile, "utf8").catch((error) => { if (error.code === "ENOENT") return ""; throw error; });
      // Never override a user's developer instructions, including profile-specific settings.
      if (!/^[^#=\n]*\bdeveloper_instructions["']?\s*=/m.test(config)) return { args: ["-c", `developer_instructions=${JSON.stringify(context.instructions)}`], initial: "" };
      return { args: [], initial: context.instructions + MEMORY_WAIT };
    }
    if (isGenericEngine(metadata.assistant)) return { args: [], initial: context.instructions + MEMORY_WAIT };
    return { args: ["--add-dir", context.directory], initial: context.instructions + MEMORY_WAIT };
  }

  // Registry engine: detected binary (or the agent's custom command), then the declared arguments.
  genericCommand(assistant, entry, options) {
    const engine = engineEntry(assistant);
    const custom = engine.custom ? normalizeCustomCommand(entry?.customCommand) : null;
    if (engine.acp) {
      const bridge = { script: ACP_BRIDGE, state: this.acpStateFile(options.id) };
      return { command: [process.execPath, ...genericLaunchArgs(engine, { ...options, custom, bridge })], typed: "" };
    }
    const binary = custom ? custom.command : this.engineBinary?.(assistant);
    if (!binary) throw new Error(`${engine.label} is not installed on this PC.`);
    const args = genericLaunchArgs(engine, { ...options, custom });
    // Without a first-message option, Noyau types it as soon as the CLI is ready.
    const typed = options.prompt && !engine.capabilities?.prompt && !engine.custom ? String(options.prompt) : "";
    return { command: [binary, ...args], typed };
  }

  acpStateFile(id) {
    if (!id || !/^[\w.-]+$/.test(String(id))) throw new Error("Agent ACP sans identifiant.");
    return path.join(this.acpStateRoot, `${id}.json`);
  }

  deliverWhenReady(id, text) {
    if (!text) return;
    void (async () => { await this.waitReady(id); await this.submit(id, text, { force: true }); })().catch(() => {});
  }

  // Codex compacts at the same threshold as Noyau's global setting.
  codexCompactArgs() {
    const tokens = this.autoCompactTokens?.();
    return Number.isFinite(tokens) && tokens > 0 ? ["-c", `model_auto_compact_token_limit=${Math.round(tokens)}`] : [];
  }

  async chromeArgs(id, accountId, entry) {
    return claudeChromeArgs({ isReplaced: this.replacesChrome?.(id, entry), isUnsupported: await this.lacksChrome?.(accountId) });
  }

  // The agent's own settings file ({id}.json, written from its context-trimming options); missing = the project's settings.
  async agentSettingsArgs(id, accountId = null, entry = null, { isAutoMode = false } = {}) {
    if (!this.agentSettingsRoot || !validSessionId(id)) {
      if (accountId) throw new Error("Agent settings unavailable: account switch cancelled.");
      return [];
    }
    const file = path.join(this.agentSettingsRoot, `${id}.json`);
    const options = { file, dirMode: this.agentDirMode(), fileMode: this.agentFileMode(), guardrails: await this.guardrailSettings(id, entry, { isAutoMode }) };
    if (!accountId) return defaultSettingsArgs({ ...options, runtimeFile: path.join(this.agentSettingsRoot, `${id}.default-runtime.json`) });
    // Every launch completes the account's onboarding: otherwise the theme and trust prompts block the agent.
    await this.prepareClaudeAccount?.(accountId);
    // The account's Chrome profile is loaded on every launch, without waiting: Claude in Chrome finds its browser.
    if ((await this.chromeArgs(id, accountId, entry)).includes("--chrome")) Promise.resolve(this.ensureChromeForAccount?.(accountId)).catch(() => {});
    return accountSettingsArgs({ ...options, runtimeFile: path.join(this.agentSettingsRoot, `${id}.account-runtime.json`) });
  }

  // Settings, Chrome, memory and permission arguments of a Claude launch (create, restart, restore).
  async claudeLaunchArgs(id, { assistant, accountId, mode, agent, memoryArgs = [] }) {
    const permissions = await this.claudePermissionArgs(assistant, mode, agent);
    const settings = await this.agentSettingsArgs(id, accountId, agent, { isAutoMode: permissions.includes("auto") });
    return [...settings, ...(this.screenControlEnabled?.(id, { ...agent, assistant }) ? screenMcpArgs() : []), ...await this.chromeArgs(id, accountId, { ...agent, assistant }), ...memoryArgs, ...permissions];
  }

  // Full access means Claude's own auto mode (a classifier reviews each action) once a preset other than "free" was
  // saved (agentGuardrails().nativeAuto) and the installed Claude Code has it; otherwise the flags stay as they were.
  async claudePermissionArgs(assistant, mode, agent) {
    if (mode !== "full") return permissionArgs(assistant, mode);
    const guardrails = await this.guardrailsFor?.(agent);
    return guardrails?.nativeAuto && await this.claudeAutoMode() ? permissionArgs(assistant, "auto") : ["--dangerously-skip-permissions"];
  }

  // The project's guardrails for this agent, as Claude settings (deny rules, PreToolUse and Stop hooks).
  async guardrailSettings(id, entry = null, { isAutoMode = false } = {}) {
    if (!this.guardrailsFor) return null;
    const agent = entry || this.store.get?.(id) || {};
    const guardrails = await this.guardrailsFor(agent);
    const settings = claudeGuardrailSettings(guardrails, { stateFile: path.join(this.agentSettingsRoot, `${id}.finish-state.json`), hasOwnStopHook: repositoryStopHook(agent.cwd) });
    if (!isAutoMode) return settings;
    return { deny: settings?.deny || [], hooks: { ...settings?.hooks, ...autoModeHooks() }, autoMode: claudeAutoModeSettings(guardrails?.autoMode) };
  }

  // Each pane already has its tmux-spawn-* scope, but the tmux server inherited noyau.service's cgroup:
  // if systemd-oomd or a crash killed that cgroup, the server went with it and every agent fell at once.
  // No server: started in a scope of its own. Server already in Noyau's cgroup: adopted live, without a restart.
  // tmux arguments that select the agents' server: the agent user's socket when isolated, the default one otherwise.
  socketArgs() {
    return this.isolation ? ["-S", this.isolation.tmuxSocket] : [];
  }

  // Environment of every tmux client Noyau runs: a server it starts copies it, so it is the allowlist, never Noyau's own.
  /** @returns {NodeJS.ProcessEnv} */
  clientEnv() {
    return /** @type {NodeJS.ProcessEnv} */ (tmuxClientEnv(process.env, { isolated: Boolean(this.isolation) }));
  }

  // A server started by an older Noyau holds Noyau's whole environment and hands it to every new pane: drop what is not allowed.
  async scrubServerEnv() {
    if (this.serverEnvScrubbed) return;
    const { stdout } = await this.run(["show-environment", "-g"]).catch(() => ({ stdout: null }));
    if (stdout === null || stdout === undefined) return;
    this.serverEnvScrubbed = true;
    const commands = scrubServerEnvCommands(stdout, { isolated: Boolean(this.isolation) });
    if (commands.length) await this.run(chainCommands(commands)).catch(() => {});
  }

  async ensureServer() {
    await (this.socketDirReady ??= prepareTmuxSocketDir(this.binary).catch(() => null));
    // Isolated: the agent user's service owns the server and lets Noyau in; it is only asked to make sure it is up.
    if (this.isolation) {
      await runnerCall(this.isolation.runnerSocket, { op: "tmux" }).catch((error) => { throw Object.assign(new Error(`Isolated agents service unreachable: ${error.message}`), { statusCode: 503 }); });
      await this.scrubServerEnv();
      return "isolated";
    }
    const scoped = await this.ensureScopedServer();
    await this.scrubServerEnv();
    return scoped;
  }

  async ensureScopedServer() {
    if (!this.serverScope) return false;
    const { unit = "noyau-agents", systemdRun = "systemd-run", busctl = "busctl", proc = "/proc" } = this.serverScope;
    const name = `${unit}-${Date.now().toString(36)}`;
    let pid = 0;
    try {
      pid = Number((await execFileAsync(this.binary, ["-u", "display-message", "-p", "#{pid}"], { maxBuffer: 1024 * 1024, env: this.clientEnv() })).stdout.trim());
    } catch (error) {
      if (!/no server running|error connecting|No such file/i.test(`${error.stderr || ""}${error.message || ""}`)) return false;
      try {
        await execFileAsync(systemdRun, ["--user", "--scope", "--collect", "--quiet", `--unit=${name}`,
          this.binary, "-u", "start-server", ";", "set-option", "-g", "exit-empty", "off"], { maxBuffer: 1024 * 1024, timeout: 15_000, env: this.clientEnv() });
        return "started";
      } catch (startError) {
        console.warn(`[tmux] systemd scope unavailable, server started in Noyau's cgroup: ${startError.message}`);
        return false;
      }
    }
    if (!(pid > 1)) return false;
    const [server, own] = await Promise.all([`${proc}/${pid}/cgroup`, `${proc}/self/cgroup`].map((file) => fs.readFile(file, "utf8").catch(() => "")));
    if (!server || server !== own) return false;
    try {
      await execFileAsync(busctl, ["--user", "call", "org.freedesktop.systemd1", "/org/freedesktop/systemd1", "org.freedesktop.systemd1.Manager", "StartTransientUnit",
        "ssa(sv)a(sa(sv))", `${name}.scope`, "fail", "2", "PIDs", "au", "1", String(pid), "CollectMode", "s", "inactive-or-failed", "0"], { timeout: 15_000 });
      await execFileAsync(this.binary, ["-u", "set-option", "-g", "exit-empty", "off"], { env: this.clientEnv() }).catch(() => {});
      console.log(`[tmux] server ${pid} moved out of Noyau's cgroup into ${name}.scope`);
      return "adopted";
    } catch (error) {
      console.warn(`[tmux] could not move the server into a scope: ${error.message}`);
      return false;
    }
  }

  // By default tmux stops with its last session: a lone agent that quits would look like a tmux crash. Kept running, the two differ.
  async keepServer() {
    await this.run(["set-option", "-s", "exit-empty", "off"]);
    return true;
  }

  async isServerGone() {
    return this.run(["show-options", "-s", "exit-empty"]).then(() => false, (error) => SERVER_GONE.test(`${error.stderr || ""}${error.message || ""}`));
  }

  async run(args) {
    // A test started without run-tests.mjs would act on the machine's own tmux, where live agents are.
    if (process.env.NODE_TEST_CONTEXT && !process.env.TMUX_TMPDIR && !this.socketArgs().length && this.binary === "tmux") throw new Error("this test would use the machine's tmux: run it with npm test -- <file>");
    await (this.socketDirReady ??= prepareTmuxSocketDir(this.binary).catch(() => null));
    if (args[0] === "new-session") await this.ensureServer();
    // Any command acting on an agent makes its cached reads stale.
    if (!READ_ONLY_TMUX.has(args[0])) this.invalidateReads(args);
    // -u: without a UTF-8 locale (systemd service, fresh install) tmux replaces the tabs of -F with "_".
    const argv = args.map((value) => (value === TMUX_SEPARATOR ? ";" : tmuxArgument(String(value))));
    const result = await execFileAsync(this.binary, ["-u", ...this.socketArgs(), ...argv], { maxBuffer: 1024 * 1024, env: this.clientEnv() }).catch((error) => { throw tmuxFailure(args[0], error); });
    if (this.agentSlice?.limitMb && ["new-session", "respawn-pane"].includes(args[0])) await this.limitPaneMemory(args);
    return result;
  }

  async limitPaneMemory(args) {
    const target = args[args.indexOf(args[0] === "new-session" ? "-s" : "-t") + 1];
    const pane = args[0] === "new-session" ? `=${target}:` : target;
    const { stdout } = await this.run(["display-message", "-p", "-t", pane, "#{pane_pid}"]).catch(() => ({ stdout: "" }));
    await this.agentSlice.place(Number(stdout.trim()));
  }

  invalidateReads(args) {
    this.readCache ??= new Map();
    const index = args.indexOf("-t");
    const target = index >= 0 ? String(args[index + 1] || "").replace(/^=/, "").split(":")[0] : null;
    if (!target || ["new-session", "kill-session", "rename-session", "kill-server"].includes(args[0])) { this.readCache.clear(); return; }
    for (const key of this.readCache.keys()) if (key === "list" || key.endsWith(`|${target}`)) this.readCache.delete(key);
  }

  // Screens, the interface and background loops each re-read the same terminals:
  // a read less than a second old is shared, and simultaneous reads become one.
  async cachedRead(key, read, ttl = READ_CACHE_MS) {
    this.readCache ??= new Map();
    const hit = this.readCache.get(key);
    if (hit && Date.now() - hit.at < ttl) return hit.value;
    const value = read();
    this.readCache.set(key, { at: Date.now(), value });
    if (this.readCache.size > 2000) this.readCache.clear();
    value.catch(() => { if (this.readCache.get(key)?.value === value) this.readCache.delete(key); });
    return value;
  }

  // 88 agents were recaptured every few seconds (~2,000 pane reads a minute) though most had printed nothing.
  // A capture taken at least 2 s after the pane's last output (tmux counts in seconds) stays valid while that output time
  // does not move; input to the pane clears it through invalidateReads like any read.
  async stillPaneRead(key, id, read) {
    const outputAt = this.outputAt?.get(id) || 0;
    const kept = this.readCache?.get(`still:${key}`);
    if (kept && outputAt && kept.outputAt === outputAt && Date.now() - kept.at < STILL_PANE_MAX_AGE) return kept.stdout;
    const startedAt = Date.now();
    const { stdout } = await this.cachedRead(key, read);
    if (outputAt && startedAt >= (outputAt + 2) * 1000) this.readCache.set(`still:${key}`, { at: startedAt, outputAt, stdout });
    return stdout;
  }

  // TERM tmux gives its panes; only a successful answer is kept (no server yet answers nothing).
  async defaultTerminal() {
    if (this.terminalName) return this.terminalName;
    const name = await this.run(["show-options", "-gv", "default-terminal"]).then(({ stdout }) => String(stdout || "").trim(), () => "");
    if (name) this.terminalName = name;
    return name || "tmux-256color";
  }

  // Launches an agent; a command too long (memory, handover) goes through a one-shot script.
  /**
   * @param {string[]} args
   * @param {{ profileId?: string | null, launch?: any }} [options]
   */
  async spawn(args, { profileId, launch = null } = {}) {
    const target = args.find((value, position) => position > 0 && args[position - 1] === "-s") || String(args.find((value) => String(value).startsWith("=")) || "").replace(/^=|:.*$/g, "");
    if (this.memoryGate) await this.memoryGate(target || "agent");
    // Isolated: an account folder Noyau just created (0700, so a null ACL mask) is opened to the agent user before it starts.
    try { this.isolation?.prepare?.(); } catch { /* best effort: the periodic pass retries */ }
    let index = 1;
    while (index < args.length && String(args[index]).startsWith("-")) index += TMUX_VALUE_FLAGS.has(args[index]) ? 2 : 1;
    let command = args.slice(index);
    const { pairs, skip } = commandEnv(command);
    const tokenDir = command[skip] === this.commands?.claude ? pairs.find(([key]) => key === "CLAUDE_CONFIG_DIR")?.[1] : null;
    // Non-admin account: the program (shell included) runs in bwrap, with no access to the machine.
    const owner = profileId === undefined ? this.store.get?.(target)?.profileId : profileId;
    const stored = this.store.get?.(target) || null;
    const isolated = Boolean(this.ownIsolation?.applies({ ...(launch || stored || {}), profileId: owner }));
    if (isolated) this.ownIsolation.assertAvailable();
    if (isolated || this.sandbox?.applies(owner)) {
      const flag = args.indexOf("-c");
      const cwd = flag > 0 && flag < index ? args[flag + 1] : this.workspaceRoot;
      // The sandbox clears the inherited environment, so the pane's own variables are handed over explicitly.
      const env = { TERM: await this.defaultTerminal() };
      for (let position = 1; position < index; position += 1) {
        const match = args[position - 1] === "-e" ? /^([^=]+)=(.*)$/s.exec(String(args[position])) : null;
        if (match) env[match[1]] = match[2];
      }
      // Its environment starts empty: unsetting the variable there would only drop the token handed over below.
      const unset = tokenDir ? command.indexOf("CLAUDE_CODE_OAUTH_TOKEN") : -1;
      if (unset > 0 && unset < skip) command = command.toSpliced(unset - 1, 2);
      command = isolated
        ? await this.sandbox.wrapOwn(command, { cwd, profileId: owner, id: target, env, projectId: (launch || stored)?.projectId || null, stored })
        : await this.sandbox.wrap(command, { cwd, profileId: owner, id: target, env });
      // Outside the sandbox, which cannot read the sealed token.
      command = withToken(command, tokenDir);
    } else if (tokenDir) command = [...command.slice(0, skip), ...withToken(command.slice(skip), tokenDir)];
    args = [...args.slice(0, index), ...command];
    if (!isolated && stored?.isolated) this.ownIsolation?.onReleased?.(target, stored);
    const result = await this.launch(args, index, command);
    // What the running agent got, not what the setting says now: the app shows this one.
    const latest = this.store.get?.(target);
    const isolation = { isolated, isolatedCwd: isolated ? isolatedFolder(args, index, this.workspaceRoot) : null };
    if (latest && (isolated || latest.isolated)) await this.store.set(target, { ...latest, ...isolation });
    // Every respawn that sets the agent's variables also refreshes the session's, so a new window gets the same token.
    if (args[0] === "respawn-pane" && target && args.includes(`NOYAU_SESSION_ID=${target}`)) {
      await this.syncSessionEnv(target).catch((error) => console.warn(`[agents] environment of ${target} not updated: ${error.message}`));
    }
    return { ...result, isolation };
  }

  async launch(args, index, command) {
    if (!command.length || Buffer.byteLength(command.join(" ")) <= MAX_INLINE_COMMAND_BYTES) return this.run(args);
    const directory = path.join(this.launchRoot, "launch");
    await fs.mkdir(directory, { recursive: true, mode: this.agentDirMode(true) });
    const script = path.join(directory, `${crypto.randomBytes(8).toString("hex")}.sh`);
    await fs.writeFile(script, `#!/bin/sh\nrm -f "$0"\nexec ${command.map(shellQuote).join(" ")}\n`, { mode: this.agentFileMode(true) });
    try {
      return await this.run([...args.slice(0, index), "/bin/sh", script]);
    } catch (error) {
      await fs.rm(script, { force: true });
      throw error;
    }
  }

  // Codex exits with an error if the requested thread has no trace on disk, and the tmux window dies with it.
  async codexThreadResumable(threadId, entry = null) {
    if (!threadId) return false;
    try {
      const files = await fs.readdir(this.memberRoot?.("codex", entry)?.root || this.codexSessionsRoot, { recursive: true });
      return files.some((file) => file.endsWith(`${threadId}.jsonl`));
    } catch {
      return false;
    }
  }

  // The mouse wheel must never turn into arrow keys, and the history must be worth scrolling.
  async applyScrollDefaults() {
    await this.ensureServer();
    // alternate-scroll is a window option: without -w, tmux keeps sending arrow keys.
    await this.run(["set-option", "-wg", "alternate-scroll", "off"]).catch(() => {});
    await this.run(["set-option", "-g", "history-limit", "20000"]).catch(() => {});
  }

  async list() {
    let stdout = "";
    try {
      ({ stdout } = await this.cachedRead("list", () => this.run(["list-sessions", "-F", FORMATS])));
    } catch (error) {
      if (SERVER_GONE.test(error.stderr || error.message)) return [];
      // tmux missing from the service PATH: no agents rather than a crash loop; « noyau doctor » names the fix.
      if (error.code === "ENOENT") {
        if (!this.warnedMissing) console.warn(`[tmux] ${this.binary} not found: agents are unavailable until tmux is installed.`);
        this.warnedMissing = true;
        return [];
      }
      throw error;
    }

    return stdout
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [id, activity, windows, command = "", cwd = "", panePid = "", outputActivity = ""] = line.split("\t");
        if (Number(outputActivity)) (this.outputAt ??= new Map()).set(id, Number(outputActivity));
        const stored = this.store.get(id);
        return {
          id,
          ...agentIdentity(id, stored || {}, this.store),
          name: stored?.name || id,
          assistant: classifyAssistant(command, stored?.assistant),
          command,
          cwd,
          windows: Number(windows),
          panePid: Number(panePid) || null,
          activityAt: new Date(Number(activity) * 1000).toISOString(),
          createdAt: stored?.createdAt || null,
          migrationState: stored?.migrationState || null,
          migrationError: stored?.migrationError || null,
          migrationTarget: stored?.migrationTarget || null,
          migratedTo: stored?.migratedTo || null,
          migratedFrom: stored?.migratedFrom || null,
          isolated: Boolean(stored?.isolated),
          yolo: Boolean(stored?.yolo),
          runningYolo: Boolean(stored?.runningYolo),
          permissionMode: permissionModeOf(stored || {}),
          permissionPreset: stored?.permissionPreset || null,
          secretAccessUntil: Number(stored?.secretAccessUntil) > Date.now() ? stored.secretAccessUntil : null,
          permissionRestartPending: Boolean(stored?.permissionRestartPending),
          projectLogo: stored?.projectLogo !== undefined ? Boolean(stored.projectLogo) : Boolean(stored?.projectId),
          projectId: stored?.projectId || null,
          profileId: stored?.profileId || null,
          shared: Boolean(stored?.shared),
          core: Boolean(stored?.core),
          corePersonal: Boolean(stored?.corePersonal),
          favorite: Boolean(stored?.favorite),
          threadRank: stored?.threadRank ?? null,
          settledAt: stored?.settledAt || null,
          settledBy: stored?.settledBy || null,
          snoozedUntil: stored?.snoozedUntil || null,
          snoozedAt: stored?.snoozedAt || null,
          autoSettle: stored?.autoSettle || null,
          scratch: Boolean(stored?.scratch),
          description: stored?.description || null,
          switchedFrom: stored?.switchedFrom || null,
          switchedAt: stored?.switchedAt || null,
          managed: id.startsWith("noyau-"),
        };
      })
      .sort((a, b) => b.activityAt.localeCompare(a.activityAt));
  }

  async exists(id) {
    if (!validSessionId(id)) return false;
    try {
      await this.run(["has-session", "-t", `=${id}`]);
      return true;
    } catch {
      return false;
    }
  }

  async initializeRestorePlan() {
    const live = new Set((await this.list()).map(({ id }) => id));
    const legacy = Object.entries(this.store.all())
      .filter(([id, entry]) => validSessionId(id) && id.startsWith("noyau-") && typeof entry.autoRestore !== "boolean")
      .map(([id, entry]) => [id, { ...entry, autoRestore: live.has(id) }]);
    if (legacy.length) await this.store.setMany(legacy);
    return { live: live.size, migrated: legacy.length };
  }

  // After a restart, relaunching ~40 CLIs at once saturated a modest machine:
  // agents idle for long come back asleep (woken by their next message), the others one by one.
  async restorePersisted({ asleep = this.restoreAsleep, spacingMs = 1500 } = {}) {
    const live = new Set((await this.list()).map(({ id }) => id));
    const restored = [];
    const failed = [];
    let launched = 0;
    for (const id of Object.keys(this.store.all())) {
      // Read at its turn, not from the first list: an agent closed while the others relaunch must stay closed.
      let entry = this.store.all()[id];
      if (!entry?.autoRestore || live.has(id) || !validSessionId(id) || !id.startsWith("noyau-")) continue;
      try {
        if (!entry.hibernatedAt && canSleep(entry) && asleep?.(id, entry)) {
          entry = { ...entry, hibernatedAt: new Date().toISOString() };
          await this.store.set(id, entry);
        }
        if (!entry.hibernatedAt && launched++ && spacingMs) await wait(spacingMs);
        entry = this.store.all()[id];
        if (!entry?.autoRestore) continue;
        await this.restoreOne(id, entry);
        live.add(id);
        restored.push(id);
      } catch (error) {
        failed.push({ id, error: error.message });
      }
    }
    return { restored, failed };
  }

  // A failed boot restore (tmux or a mount not ready yet, a startup bug fixed by the next deploy) is retried:
  // after a crash, an agent must never stay missing just because its first relaunch failed.
  /** @param {{ delays?: number[], onResult?: (result: any) => void }} [options] */
  retryFailedRestores({ delays = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000], onResult = () => {} } = {}) {
    const [delay, ...later] = delays;
    // One series at a time: every attempt covers all missing agents.
    clearTimeout(this.restoreRetryTimer);
    if (delay === undefined) return null;
    const timer = setTimeout(async () => {
      const result = await this.restorePersisted().catch((error) => ({ restored: [], failed: [{ error: error.message }] }));
      onResult(result);
      // Cancelled while this attempt ran: nothing more is scheduled.
      if (result.failed.length && this.restoreRetryTimer === timer) this.retryFailedRestores({ delays: later, onResult });
    }, delay);
    timer.unref?.();
    this.restoreRetryTimer = timer;
    return timer;
  }

  cancelRestoreRetry() {
    clearTimeout(this.restoreRetryTimer);
    this.restoreRetryTimer = null;
  }

  // Boot, tmux server lost, core agent lost: same recovery, and whatever could not come back is tried again later.
  // retry false: a standby machine must not start later what it is about to stop.
  /** @param {{ onRetry?: (result: any) => void, retry?: boolean }} [options] */
  async restoreAndRetry({ onRetry, retry = true } = {}) {
    const result = await this.restorePersisted();
    if (result.failed.length && retry) this.retryFailedRestores({ onResult: onRetry });
    return result;
  }

  // A thread file gone from where Claude reads it ends the CLI at once ("No conversation found"): start afresh instead.
  async claudeThreadResumable(id, threadId, entry) {
    if (!threadId) return false;
    // The stored path only says something about the stored thread.
    if (!entry.transcriptPath || String(threadId) !== String(entry.agentSessionId)) return true;
    const found = await fs.stat(entry.transcriptPath).then(() => true, () => false);
    if (!found) console.warn(`[agents] ${id}: thread ${threadId} not found, restarted without it`);
    return found;
  }

  // Relaunches an agent missing from tmux on its conversation, autonomy level included.
  async restoreOne(id, entry = this.store.get(id)) {
    try {
      if (!entry) throw new Error("Session not found.");
      entry = await this.bindClaudeAccount(id, entry);
      if (!launchableAssistant(entry.assistant)) throw new Error("Invalid assistant.");
      this.assertAgentsAllowed(entry.profileId, entry.assistant);
      this.assertLaunchAllowed(entry.profileId, { cwd: entry.cwd || null, projectId: entry.projectId || null });
      if ((entry.yolo || entry.permissionMode === "full") && !this.fullAllowed(entry.profileId)) entry = { ...entry, yolo: false, permissionMode: "supervised" };
      const cwd = path.resolve(entry.cwd || this.workspaceRoot);
      const stat = await fs.stat(cwd);
      if (!stat.isDirectory()) throw new Error("Invalid working folder.");
      // Agent asleep before the shutdown: its session is recreated without the CLI; it wakes on its next message.
      if (entry.hibernatedAt && canSleep(entry)) {
        await this.run(["new-session", "-d", "-s", id, "-c", cwd, ...this.sessionEnv(id), "sh", "-c", HIBERNATE_SCREEN]);
        return true;
      }
      if (await this.isCliMissing(entry.assistant)) {
        const error = new EngineMissingError(entry.assistant);
        await this.run(["new-session", "-d", "-s", id, "-c", cwd, ...this.sessionEnv(id), ...this.failedScreen(entry.assistant, error.message)]);
        const latest = this.store.get?.(id) || entry;
        await this.store.set(id, { ...latest, ...(["claude", "codex"].includes(entry.assistant) ? { hibernatedAt: new Date().toISOString() } : {}), launchError: this.missingCliNote(entry.assistant, latest), restoreError: null });
        return true;
      }
      const level = launchPlan({ assistant: entry.assistant, model: entry.model, autonomy: entry.autonomy, restrictions: entry.restrictions, effort: entry.engineEffort });
      const memory = await this.memoryLaunch(id, { ...entry, cwd });
      const model = level.model;
      const args = ["new-session", "-d", "-s", id, "-c", cwd, ...this.sessionEnv(id), ...await this.launchEnvironment(entry.assistant, entry.claudeAccountId, entry.codexAccountId, entry.engineAccountId)];
      let generic = null;
      if (entry.assistant === "codex") {
        args.push(this.commands.codex, "--no-alt-screen");
        if (entry.yolo) args.push("--yolo");
        else args.push(...permissionArgs("codex", permissionModeOf(entry)));
        if (model) args.push("-m", String(model));
        args.push(...CODEX_LAUNCH_CONFIG, ...this.codexCompactArgs(), ...level.args, ...memory.args);
        // Same flag as create/restart: a keep-alive restart nobody watches must not stop on a hook trust prompt.
        if (entry.yolo) args.push("--dangerously-bypass-hook-trust");
        if (!this.memory || (entry.threadId && await this.codexThreadResumable(entry.threadId, entry))) args.push("resume", entry.threadId ? String(entry.threadId) : "--last");
        if (memory.initial) args.push(memory.initial);
      } else if (["claude", "claude-design"].includes(entry.assistant)) {
        args.push(this.commands.claude, ...(model ? ["--model", String(model)] : []), ...level.args);
        args.push(...await this.claudeLaunchArgs(id, { assistant: entry.assistant, accountId: entry.claudeAccountId, mode: entry.yolo ? "full" : permissionModeOf(entry), agent: entry, memoryArgs: memory.args }));
        if (await this.claudeThreadResumable(id, entry.agentSessionId, entry)) args.push("--resume", String(entry.agentSessionId));
        else if (entry.assistant === "claude-design") args.push(CLAUDE_DESIGN_PROMPT);
        else if (!this.memory) args.push("--continue");
      } else if (entry.assistant === "antigravity") {
        args.push(this.commands.antigravity, ...this.antigravityArgs);
        args.push(...memory.args);
        if (model) args.push("--model", String(model));
        if (entry.yolo) args.push("--dangerously-skip-permissions");
        else args.push(...permissionArgs("antigravity", permissionModeOf(entry)));
        if (entry.conversationId || entry.agentSessionId) args.push("--conversation", String(entry.conversationId || entry.agentSessionId));
        else if (!this.memory) args.push("--continue");
        if (memory.initial) args.push("--prompt-interactive", memory.initial);
      } else if (isGenericEngine(entry.assistant)) {
        generic = this.genericCommand(entry.assistant, entry, { id, model, yolo: Boolean(entry.yolo), resume: true, sessionId: entry.agentSessionId || null, prompt: memory.initial });
        args.push(...generic.command);
      }
      await this.spawn(args);
      this.deliverWhenReady(id, generic?.typed);
      if (entry.assistant !== "shell") void this.acceptTrustPrompt(id).catch(() => {});
      const latest = this.store.get?.(id) || entry;
      await this.store.set(id, { ...latest, launchError: null, ...(latest.autonomy ? { autonomy: { ...latest.autonomy, appliedLevel: entry.autonomy ? recordedLevel(entry.autonomy) : latest.autonomy.appliedLevel } } : {}), runningYolo: Boolean(entry.yolo), agentState: "available", agentStateUpdatedAt: latest.agentState === "available" && latest.agentStateUpdatedAt ? latest.agentStateUpdatedAt : new Date().toISOString(), restoredAt: new Date().toISOString(), modelSince: new Date().toISOString(), restoreError: null });
      if (entry.assistant !== "shell") this.watchLaunch(id, entry.assistant, { blameEngine: false });
      return true;
    } catch (error) {
      if (entry) await this.store.set(id, { ...(this.store.get?.(id) || entry), restoreError: error.message, restoreFailedAt: new Date().toISOString() });
      throw error;
    }
  }

  async create({ customCommand = null, name, description = null, assistant, model = null, engineEffort = undefined, cwd, prompt, migratedFrom, yolo = false, permissionMode = null, codexAccountId = undefined, projectLogo = null, projectId = null, profileId = null, shared = false, favorite = false, threadId = null, agentSessionId = null, transcriptPath = null, replaceId = null, agentId = null, agentAliases = [], autonomy = null, restrictions = undefined, missionParent = null, claudeAccountId = undefined, engineAccountId = undefined, newClaudeSessionId = null, preSpawn = null, forkFrom = null, isolationRequired = undefined, permissionPreset = undefined, screenControl = undefined, screenPaused = null, creatorId = null, outsideInput = undefined, keepIfCliMissing = false }) {
    if (forkFrom && (!["claude", "codex"].includes(assistant) || !/^[0-9a-f-]{8,64}$/i.test(String(forkFrom)) || threadId || agentSessionId)) throw new Error("Cannot fork: only Claude and Codex threads can be forked.");
    if (!launchableAssistant(assistant)) throw new Error("Invalid assistant.");
    this.assertAgentsAllowed(profileId ?? (replaceId ? this.store.get(replaceId)?.profileId : null), assistant);
    if ((yolo || permissionMode === "full") && !this.fullAllowed(profileId ?? (replaceId ? this.store.get(replaceId)?.profileId : null))) { yolo = false; permissionMode = "supervised"; }
    if (newClaudeSessionId && (assistant !== "claude" || agentSessionId || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(newClaudeSessionId))) throw new Error("Invalid Claude session ID.");
    const resolvedCwd = path.resolve(cwd || this.workspaceRoot);
    let stat;
    try {
      stat = await fs.stat(resolvedCwd);
    } catch (error) {
      if (error.code === "ENOENT") throw new Error("Working folder not found.");
      throw error;
    }
    if (!stat.isDirectory()) throw new Error("Invalid working folder.");

    if (replaceId && (!validSessionId(replaceId) || !replaceId.startsWith("noyau-") || !this.store.get(replaceId))) throw new Error("Session to replace not found.");
    if (replaceId) this.assertLaunchAllowed(profileId ?? this.store.get(replaceId)?.profileId, { cwd: resolvedCwd, projectId: projectId ?? this.store.get(replaceId)?.projectId ?? null });
    // A restored agent comes back even without its CLI: it keeps its conversation and can move to another engine.
    const isCliMissing = await this.isCliMissing(assistant);
    if (isCliMissing && !keepIfCliMissing) throw new EngineMissingError(assistant);
    const id = replaceId || createSessionId();
    const previous = replaceId ? this.store.get(replaceId) : null;
    const accountId = assistant === "claude" ? (claudeAccountId === undefined ? previous?.claudeAccountId || null : claudeAccountId) || (await this.bindClaudeAccount(null, { assistant, cwd, profileId: profileId ?? previous?.profileId ?? null })).claudeAccountId || null : null;
    // A switch keeps the restriction: only the dedicated route can lift it.
    const restrictionState = normalizeRestrictions(restrictions ?? previous?.restrictions ?? null);
    const autonomyState = autonomy || previous?.autonomy || null;
    const keptEffort = engineEffort !== undefined ? engineEffort : previous?.engineEffort;
    // A switch does not carry the other engine's effort along.
    const resolvedEffort = previous && keptEffort && keptEffort.engine !== engineOf(assistant) ? null : keptEffort;
    const level = assistant === "shell" && !restrictionState ? { model: null, args: [] } : launchPlan({ assistant, model, autonomy: autonomyState, restrictions: restrictionState, strict: true, effort: resolvedEffort });
    const launchModel = level.model;
    const memory = await this.memoryLaunch(id, { ...(previous || {}), agentId: agentId || previous?.agentId || id, assistant, cwd: resolvedCwd, profileId, projectId, claudeAccountId: accountId });
    const yoloCapable = !isGenericEngine(assistant) || Boolean(engineEntry(assistant).capabilities?.yolo);
    // The mode wins over the old boolean; an engine that does not know it falls back to supervised.
    const mode = assistant === "shell" ? "supervised" : effectivePermissionMode(assistant, permissionMode || (yolo ? "full" : "supervised"), { yolo: yoloCapable });
    const unrestricted = mode === "full";
    const custom = engineEntry(assistant)?.custom ? normalizeCustomCommand(customCommand || previous?.customCommand) : null;
    let generic = null;
    const args = replaceId
      ? ["respawn-pane", "-k", "-t", `=${id}:0.0`, "-c", resolvedCwd, ...this.sessionEnv(id)]
      : ["new-session", "-d", "-s", id, "-c", resolvedCwd, ...this.sessionEnv(id)];
    const codexAccount = assistant === "codex" ? (codexAccountId === undefined ? previous?.codexAccountId || null : codexAccountId) || null : null;
    const engineAccount = ["claude", "claude-design", "codex", "shell"].includes(assistant) ? null : (engineAccountId === undefined ? (previous?.assistant === assistant ? previous?.engineAccountId : null) || null : engineAccountId) || null;
    args.push(...await this.launchEnvironment(assistant, accountId, codexAccount, engineAccount));
    if (isCliMissing) {
      args.push(...this.failedScreen(assistant, new EngineMissingError(assistant).message));
    } else if (isGenericEngine(assistant)) {
      const initialPrompt = launchPrompt(memory.initial, prompt || "");
      generic = this.genericCommand(assistant, { customCommand: custom }, { id, model: launchModel, yolo: unrestricted, prompt: initialPrompt, resume: Boolean(agentSessionId), sessionId: agentSessionId });
      args.push(...generic.command);
    } else if (assistant !== "shell") {
      args.push(this.commands[assistant]);
      if (assistant === "antigravity") {
        args.push(...this.antigravityArgs);
        if (launchModel) args.push("--model", String(launchModel));
      }
      if (assistant === "codex") {
        args.push("--no-alt-screen");
        if (unrestricted) args.push("--yolo");
        else args.push(...permissionArgs("codex", mode));
        if (launchModel) args.push("-m", String(launchModel));
        args.push(...CODEX_LAUNCH_CONFIG, ...this.codexCompactArgs(), ...level.args);
        args.push(...memory.args);
        // Noyau hooks (todo tracking) are local: without this flag, every session asks to approve them again.
        if (unrestricted) args.push("--dangerously-bypass-hook-trust");
        if (threadId && await this.codexThreadResumable(threadId, { profileId, codexAccountId: codexAccount })) args.push("resume", String(threadId));
        // Fork: a new thread starting from the parent's whole history, without changing it.
        else if (forkFrom) args.push("fork", String(forkFrom));
      }
      if (["claude", "claude-design"].includes(assistant)) {
        if (assistant === "claude" && launchModel) args.push("--model", String(launchModel));
        if (assistant === "claude") args.push(...level.args);
        const agent = { ...(previous || {}), projectId: projectId || null, profileId: profileId ?? previous?.profileId ?? null, ...(permissionPreset !== undefined ? { permissionPreset } : {}), ...(typeof screenControl === "boolean" ? { screenControl } : {}), ...(outsideInput ? { outsideInput } : {}) };
        args.push(...await this.claudeLaunchArgs(id, { assistant, accountId, mode, agent, memoryArgs: memory.args }));
        if (newClaudeSessionId) args.push("--session-id", newClaudeSessionId);
        if (agentSessionId) args.push("--resume", String(agentSessionId));
        else if (forkFrom) args.push("--resume", String(forkFrom), "--fork-session");
      }
      if (assistant === "antigravity") {
        args.push(...memory.args);
        if (unrestricted) args.push("--dangerously-skip-permissions");
        else args.push(...permissionArgs("antigravity", mode));
        if (agentSessionId) args.push("--conversation", String(agentSessionId));
      }
      // Antigravity expects its prompt behind an option, not as a free argument.
      const initialPrompt = launchPrompt(memory.initial, prompt || (assistant === "claude-design" && !agentSessionId ? CLAUDE_DESIGN_PROMPT : ""));
      if (initialPrompt && assistant === "antigravity") args.push("--prompt-interactive", initialPrompt.slice(0, 50_000));
      else if (initialPrompt && ((!threadId && !agentSessionId) || memory.initial)) args.push(initialPrompt.slice(0, 50_000));
    }
    if (preSpawn) { const reason = await preSpawn(); if (reason) throw new Error(reason); }
    const owner = profileId ?? previous?.profileId ?? null;
    const required = isolationRequired ?? previous?.isolationRequired ?? false;
    const { isolation } = await this.spawn(args, { profileId: owner, launch: { projectId: projectId || null, assistant, isolationRequired: required } });
    this.deliverWhenReady(id, generic?.typed);
    if (replaceId) await this.clearHistory(id);
    await this.applyScrollDefaults();
    if (assistant !== "shell" && !isCliMissing) void this.acceptTrustPrompt(id).catch(() => {});

    const entry = {
      ...previous,
      ...agentIdentity(id, { ...(previous || {}), ...(agentId ? { agentId } : {}), agentAliases: [...(previous?.agentAliases || []), ...agentAliases], migratedFrom: migratedFrom || previous?.migratedFrom || null, profileId }, this.store),
      name: String(name || assistant).trim().slice(0, 60) || assistant,
      description: String(description || "").trim().slice(0, 1000) || null,
      assistant,
      claudeAccountId: accountId,
      codexAccountId: codexAccount,
      engineAccountId: engineAccount,
      ...(custom ? { customCommand: custom } : {}),
      accountSessionGuard: Boolean(newClaudeSessionId),
      modelSince: new Date().toISOString(),
      ...(model ? { model: String(model) } : previous ? { model: null } : {}),
      cwd: resolvedCwd,
      createdAt: previous?.createdAt || new Date().toISOString(),
      migratedFrom: migratedFrom || previous?.migratedFrom || null,
      ...(previous ? { migrationState: "complete", migrationError: null, migrationTarget: assistant, migratedTo: null, switchedFrom: previous.assistant, switchedAt: new Date().toISOString(), threadId: null, agentSessionId: null, conversationId: null, transcriptPath: null } : {}),
      ...(resolvedEffort !== undefined ? { engineEffort: resolvedEffort } : {}),
      yolo: unrestricted,
      runningYolo: unrestricted,
      permissionMode: mode,
      runningPermissionMode: mode,
      permissionRestartPending: false,
      ...(permissionPreset !== undefined ? { permissionPreset: permissionPreset || null } : {}),
      projectLogo: projectLogo !== null && projectLogo !== undefined ? Boolean(projectLogo) : Boolean(projectId),
      projectId: projectId || null,
      profileId: profileId || null,
      shared: Boolean(shared),
      favorite: Boolean(favorite),
      autoRestore: true,
      launchError: isCliMissing ? this.missingCliNote(assistant) : null,
      // The replaced agent may have been asleep: the new one is not, unless it cannot start.
      hibernatedAt: isCliMissing && ["claude", "codex"].includes(assistant) ? new Date().toISOString() : null,
      ...(isolation.isolated || previous?.isolated ? isolation : {}),
      ...(required ? { isolationRequired: true } : {}),
      ...(autonomyState ? { autonomy: { ...autonomyState, appliedLevel: recordedLevel(autonomyState) } } : {}),
      ...(restrictionState ? { restrictions: restrictionState } : {}),
      ...(missionParent ? { missionParent: String(missionParent) } : {}),
      ...(typeof screenControl === "boolean" ? { screenControl } : {}),
      ...(creatorId ? { creatorId: String(creatorId) } : {}),
      ...(outsideInput ? { outsideInput } : {}),
      agentState: prompt || (assistant === "claude-design" && !agentSessionId) ? "working" : "available",
      agentStateUpdatedAt: new Date().toISOString(),
      ...(threadId ? { threadId: String(threadId) } : {}),
      ...(agentSessionId ? { agentSessionId: String(agentSessionId) } : {}),
      ...(newClaudeSessionId ? { agentSessionId: newClaudeSessionId } : {}),
      ...(transcriptPath ? { transcriptPath: String(transcriptPath) } : {}),
    };
    // Stopped by the person: no new record of this agent, and none it creates, starts without the pause.
    const paused = pauseAtCreation(this.store, { replaceId, migratedFrom, creatorId, missionParent, screenPaused });
    if (paused) entry.screenPaused = paused;
    await this.store.set(id, entry);
    if (assistant !== "shell" && !isCliMissing) { this.watchLaunch(id, assistant); this.onLaunched?.(id); }
    return { id, ...entry, managed: true };
  }

  // A CLI that dies right after launch takes its tmux session with it: watch the first seconds and keep
  // the agent on a screen saying why, rather than letting it vanish. Ready early once its interface shows.
  watchLaunch(id, assistant, { windowMs = this.launchWindowMs ?? LAUNCH_WINDOW_MS, intervalMs = this.launchPollMs ?? 1000, blameEngine = true } = {}) {
    this.launches ??= new Map();
    this.unready ??= new Map();
    const started = Date.now();
    this.unready.set(id, started);
    const outcome = (async () => {
      let screen = "";
      while (Date.now() - started < windowMs) {
        await wait(intervalMs);
        if (!await this.exists(id)) {
          // The whole tmux server went away: every agent is restored, none of them failed.
          if (await this.isServerGone?.().catch(() => false)) return { running: true };
          const shown = ERROR_LINE.test(screen) ? firstErrorLine(screen) : "";
          const checked = shown ? null : await this.engineHealth?.check(assistant, { fresh: true }).catch(() => null);
          const error = shown || (checked && !checked.ok ? checked.error : "") || `${assistant} exited right after it started`;
          // A relaunch can fail for reasons of its own (a thread gone): the engine is blamed only when its check fails too.
          if (blameEngine || (checked && !checked.ok)) this.engineHealth?.markFailed(assistant, error);
          await this.keepFailedLaunch(id, assistant, error, screen).catch((failure) => console.warn(`[tmux] ${id}: failed launch not kept: ${failure.message}`));
          return { failed: true, error };
        }
        screen = (await this.capture(id, 60)) || screen;
        if (paneAgentState(screen)) {
          this.unready.delete(id);
          return { running: true };
        }
      }
      return { running: true };
    })();
    this.launches.set(id, outcome);
    outcome.finally(() => setTimeout(() => { if (this.launches.get(id) === outcome) this.launches.delete(id); }, 60_000).unref?.());
    return outcome;
  }

  launchOutcome(id) { return this.launches?.get(id) || Promise.resolve(null); }

  // Whether an agent gone at `at` had ever run: one that had not is kept with its error, never archived.
  failedToStart(id, at = Date.now()) {
    const launchedAt = this.unready?.get(id);
    return launchedAt !== undefined && at - launchedAt < YOUNG_LAUNCH_MS;
  }

  failedScreen(assistant, error) { return ["sh", "-c", LAUNCH_FAILED_SCREEN, "noyau", `${assistant} failed to start:`, error]; }

  async keepFailedLaunch(id, assistant, error, screen = "") {
    const entry = this.store.get(id);
    if (!entry || entry.stopRequestedAt) return;
    const lines = String(screen).split("\n").map((line) => line.trimEnd()).filter(Boolean).slice(-ERROR_TAIL_LINES);
    await this.run(["new-session", "-d", "-s", id, "-c", entry.cwd || this.workspaceRoot, ...this.sessionEnv(id), ...this.failedScreen(assistant, error)]);
    this.unready?.delete(id);
    await this.store.set(id, { ...this.store.get(id), launchError: { engine: assistant, message: error, at: new Date().toISOString(), ...(lines.length ? { lines } : {}) }, agentState: "available" });
  }

  // The screen of an agent with no CLI running is gone (killed from outside): put back, its note unchanged.
  async putBackScreen(id) {
    const entry = this.store.get(id);
    if (!entry) return;
    if (!entry.launchError) return void await this.restoreOne(id, entry);
    await this.run(["new-session", "-d", "-s", id, "-c", entry.cwd || this.workspaceRoot, ...this.sessionEnv(id), ...this.failedScreen(entry.launchError.engine, entry.launchError.message)]);
  }

  isCliMissing(assistant) { return isEngineMissing(assistant, { commands: this.commands, find: this.findCli, engineBinary: this.engineBinary }); }

  // The same note is kept while nothing changes: its date is what tells the screen to look again.
  missingCliNote(assistant, entry = null) {
    const known = entry?.launchError;
    if (known?.code === ENGINE_MISSING && known.engine === assistant) return known;
    return { engine: assistant, code: ENGINE_MISSING, message: new EngineMissingError(assistant).message, at: new Date().toISOString() };
  }

  // A sleeping agent says that its CLI is missing as soon as it is opened, and stops saying it once the CLI is there.
  // One that cannot sleep (Antigravity, generic engines) has nothing that wakes it: it is relaunched then.
  async checkCli(id) {
    const entry = this.store.get(id);
    if (!entry?.hibernatedAt && entry?.launchError?.code !== ENGINE_MISSING) return false;
    const isMissing = await this.isCliMissing(entry.assistant);
    const latest = this.store.get(id);
    if (!latest) return isMissing;
    if (isMissing) {
      const note = this.missingCliNote(latest.assistant, latest);
      if (note !== latest.launchError) await this.store.set(id, { ...latest, launchError: note });
    } else if (latest.launchError?.code === ENGINE_MISSING) {
      if (latest.hibernatedAt) await this.store.set(id, { ...latest, launchError: null });
      else await this.relaunchOnce(id);
    }
    return isMissing;
  }

  async capture(id, lines = 120) {
    if (!validSessionId(id)) return "";
    try {
      const depth = Math.max(20, Math.min(500, lines));
      return await this.stillPaneRead(`capture:${depth}|${id}`, id, () => this.queueCapture(["-t", id, "-S", `-${depth}`]));
    } catch {
      return "";
    }
  }

  // One tmux run per terminal saturated the server (60 agents re-read in a loop): reads
  // requested in the same millisecond go out as a single tmux command.
  queueCapture(target) {
    this.captureQueue ??= [];
    return new Promise((resolve, reject) => {
      this.captureQueue.push({ target, resolve, reject });
      if (this.captureQueue.length === 1) setTimeout(() => this.flushCaptures(), 2);
    });
  }

  async flushCaptures() {
    const queue = this.captureQueue.splice(0);
    for (let index = 0; index < queue.length; index += 25) this.captureChunk(queue.slice(index, index + 25));
  }

  async captureChunk(chunk) {
    const single = (item) => this.run(["capture-pane", "-p", ...item.target]).then(item.resolve, item.reject);
    if (chunk.length === 1) return single(chunk[0]);
    const separator = `@@NOYAU-CAPTURE-${process.pid}-${Date.now()}@@`;
    const args = chunk.flatMap((item, index) => [...(index ? [TMUX_SEPARATOR] : []), "capture-pane", "-p", ...item.target, TMUX_SEPARATOR, "display-message", "-p", separator]);
    try {
      const { stdout } = await this.run(args);
      const parts = stdout.split(`${separator}\n`);
      if (parts.length < chunk.length) throw new Error("incomplete batch capture");
      chunk.forEach((item, index) => item.resolve({ stdout: parts[index] }));
    } catch {
      // A terminal closed in the meantime fails the whole batch: each one is re-read on its own.
      await Promise.all(chunk.map(single));
    }
  }

  // With colors: tells a dimmed suggestion from a real draft.
  async captureStyled(id) {
    if (!validSessionId(id)) return "";
    try {
      return (await this.cachedRead(`styled|${id}`, () => this.run(["capture-pane", "-e", "-p", "-t", `=${id}:0.0`]))).stdout;
    } catch {
      return "";
    }
  }

  async captureVisible(id) {
    if (!validSessionId(id)) return "";
    try {
      return await this.stillPaneRead(`visible|${id}`, id, () => this.queueCapture(["-t", `=${id}:0.0`]));
    } catch {
      return "";
    }
  }

  // Agent interfaces swallow an Enter sent right after the text: they take it
  // for the end of a paste. The input is left to settle before submitting.
  async sendKeys(id, keys) {
    // Keys answer a screen a person is looking at.
    const refused = await this.refusal?.({ byPerson: true });
    if (refused) throw refused;
    for (const key of keys) {
      await this.run(key.literal ? ["send-keys", "-t", id, "-l", "--", key.literal] : ["send-keys", "-t", id, key.key]);
      await wait(key.literal ? 350 : 120);
    }
  }

  // Folder trust prompt at startup: the menu is read and answered yes, otherwise the agent
  // stays blocked and the handover prompt is never handled. A first launch chains
  // several screens (theme, security notes, folder, no-permission mode, Chrome): each
  // answer reopens a short watch window for the next screen.
  async acceptTrustPrompt(id, { attempts = 60, delay = 700, maxAnswers = 6 } = {}) {
    let last = null, answers = 0;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      await wait(delay);
      const answer = resolveTrustPrompt(await this.captureVisible(id));
      if (!answer) continue;
      for (const key of answer.keys) {
        await this.run(key.literal ? ["send-keys", "-t", id, "-l", "--", key.literal] : ["send-keys", "-t", id, key.key]);
        await wait(120);
      }
      last = answer.label || true;
      if (answer.label === "Claude in Chrome" || (answers += 1) >= maxAnswers) return last;
      attempt = Math.min(attempt, attempts - 15);
    }
    return last;
  }

  // Automatic sends to one agent go one after the other and wait for the end of the user's draft (inputGate) and for a
  // free composer. They wait outside the submit lock: a person's own send (force) never queues behind a held message.
  // byPerson: written by a person, who puts the agent back to work after a stop.
  // durable: the message stays on disk until the conversation holds it (sessions/message-outbox.js). Answers whether it
  // is there already; false means it is kept: it is typed again, or its author is told. An error means that it is not kept.
  // awaitArrival: for a sender that reports "arrived". A person hears back once Enter is confirmed; the arrival is
  // followed without them.
  // isAnswered: the sender no longer waits, so an error would reach nobody: the message stays, or its loss is reported.
  /** @param {string} id @param {unknown} text @param {{ durable?: boolean, awaitArrival?: boolean, isAnswered?: (() => boolean) | null, sender?: { profileId?: string | null, sessionId?: string | null } | null, force?: boolean, steer?: boolean, byPerson?: boolean, onSaved?: (() => unknown) | null }} [options] */
  async submit(id, text, { durable = false, awaitArrival = false, isAnswered = null, sender = null, onSaved = null, ...options } = {}) {
    const data = String(text || "").trim().slice(0, MAX_MESSAGE_CHARS);
    const item = durable && this.outbox && this.store?.get(id)?.assistant !== "shell" ? this.outbox.add(id, data, sender) : null;
    try {
      if (item && onSaved) { await this.outbox.saved(); await onSaved(); }
      const outcome = await this.submitAnywhere(id, data, item ? { ...options, onEnter: () => this.outbox.entered(item), onPaste: (paste) => this.outbox.pasted(item, paste), onLost: () => this.outbox.lost(item) } : options);
      this.outbox?.release(item);
      this.onDelivered?.(id);
      if (!item) return outcome;
      const arrival = this.outbox.settle(item, { isConfirmed: outcome?.confirmed !== false });
      if (awaitArrival) return { ...outcome, arrived: await arrival };
      arrival.catch(swallow("message-outbox.settle", { repeatMs: HOURLY }));
      return outcome;
    } catch (error) {
      // Kept: the outbox sends it once the CLI reads, and nobody is told that it failed.
      if (item && error.isWaiting) { this.outbox.release(item); return { confirmed: false, isWaiting: true, arrived: false, ...(error.isDraft ? { isDraft: true } : {}) }; }
      if (item && isAnswered?.()) {
        if ([COMPOSER_COVERED, NOT_TAKEN].includes(error.publicCode)) { this.outbox.release(item); return { arrived: false }; }
        await this.outbox.giveUp(item, error.message);
      } else this.outbox?.remove(item);
      throw error;
    }
  }

  async submitAnywhere(id, text, options) {
    try { return await this.submitTo(id, text, options); }
    catch (error) {
      // Refused before anything was typed. An agent archived for inactivity comes back to read its message.
      const backId = error.code === SESSION_GONE && await this.revive?.(id);
      if (!backId || backId === id) throw error;
      return this.submitTo(backId, text, options);
    }
  }

  async submitTo(id, text, { force = false, steer = false, byPerson = false, onEnter = undefined, onPaste = undefined, onLost = undefined } = {}) {
    const data = String(text || "").trim().slice(0, MAX_MESSAGE_CHARS);
    if (!data) throw new Error("Empty message.");
    if (byPerson) this.releaseHold?.(id);
    // Nothing is awaited before the queue: two sends started together keep their order whatever tmux answers first.
    if (!force) return inTurn(this.automaticQueues ||= new Map(), id, () => this.submitWhenFree(id, data, { steer, byPerson, onEnter, onPaste, onLost }));
    return this.withSubmitLock(id, async () => {
      await this.assertWritable(byPerson);
      await this.assertExists(id);
      await this.wakeIfAsleep(id);
      const composer = await this.returnToComposer(id);
      if (!composer.ok) throw composerCovered(composer.kind);
      return this.typeMessage(id, data, { steer, onEnter, onPaste, onLost });
    });
  }

  // Why nothing may write to an agent (another machine took over) is set by the server. Asked under the submit lock:
  // nothing is awaited before a send is queued.
  async assertWritable(byPerson) {
    const refused = await this.refusal?.({ byPerson });
    if (refused) throw refused;
  }

  async assertExists(id) {
    if (!await this.exists(id)) throw Object.assign(new Error("Session not found."), { code: SESSION_GONE });
  }

  // Each attempt takes the lock only to check and type; while the composer is covered, the lock stays free in between.
  async submitWhenFree(id, data, { steer = false, byPerson = false, onEnter = undefined, onPaste = undefined, onLost = undefined } = {}) {
    const deadline = Date.now() + COMPOSER_WAIT_MS;
    await this.assertExists(id);
    let isTyped = false;
    let paste = null;
    for (;;) {
      await this.inputGate?.waitFree(id);
      const isLastTry = Date.now() >= deadline;
      const outcome = await this.withSubmitLock(id, async () => {
        await this.assertWritable(byPerson);
        await this.assertExists(id);
        // Agent asleep (RAM): relaunched on its conversation before writing to it.
        await this.wakeIfAsleep(id);
        // The person may have started a draft while this message queued for the lock.
        if (!isLastTry && this.inputGate?.busy(id)) return HELD;
        // Sent meanwhile by whoever found it in the input.
        if (paste?.isSent) return paste.confirmation;
        const composer = await this.returnToComposer(id);
        // Typed once already and not seen anywhere: it may be in the input, unreadable. Only an empty input takes it again.
        if (composer.ok && isTyped && !this.holdsPaste(id, data) && !await this.isInputEmpty(id)) {
          if (isLastTry) throw notTaken();
          return HELD;
        }
        if (composer.ok) {
          return this.typeMessage(id, data, { steer, own: paste, onEnter, onPaste, onLost }).catch((error) => {
            // This call's own paste only: someone else's identical words are another message.
            if (error.isOwn) paste = error.paste;
            if (isLastTry || error.publicCode !== NOT_TAKEN) throw error;
            isTyped = true;
            return HELD;
          });
        }
        if (isLastTry) throw composerCovered(composer.kind);
        return HELD;
      });
      if (outcome !== HELD) return outcome;
      await wait(COMPOSER_POLL_MS);
    }
  }

  // Under the submit lock, on a free composer. onEnter: told once the input holds the text, just before Enter.
  async typeMessage(id, data, { steer = false, own = null, onEnter = undefined, onPaste = undefined, onLost = undefined } = {}) {
    const assistant = this.store?.get(id)?.assistant;
    // What was pasted before goes first.
    const held = await this.settlePaste(id, data);
    // Settling just sent what this same call had pasted.
    if (own?.isSent) return own.confirmation;
    if (held.state === "waiting") throw stillWaiting(held.paste);
    if (await this.holdsDraft(id, data)) throw Object.assign(stillWaiting(), { isDraft: true });
    const startedAt = Date.now();
    for (const args of batchTmuxCommands(submitTextCommands(id, assistant, data))) await this.run(args);
    await wait(data.length > 200 ? 600 : 350);
    const input = await this.checkTyped(id, data, { onEnter, onPaste, onLost });
    if (input === "waiting") throw Object.assign(stillWaiting(this.pending.get(id, data)), { isOwn: true });
    // Anything else is a menu, known or not: Enter would answer it.
    if (input !== "taken") throw notTaken();
    await onEnter?.();
    await this.run(["send-keys", "-t", id, "C-m"]);
    const keys = steer && steerKeys(assistant);
    if (keys) {
      await wait(STEER_SETTLE_MS);
      await this.run(["send-keys", "-t", id, ...keys]);
    }
    const confirmation = await this.confirmSubmit(id, data, { startedAt });
    this.holdIfStuck(id, data, confirmation, { onEnter, sinceMs: startedAt });
    return confirmation;
  }

  /**
   * What became of the text just typed. "unknown": neither the text nor an empty input shows, so no Enter is safe.
   * Engines whose input Noyau does not know are trusted, as nothing on their screen can be told apart.
   * @returns {Promise<"taken" | "empty" | "unknown">}
   */
  async readInput(id, data) {
    const isKnown = KNOWN_INPUTS.has(this.store?.get(id)?.assistant);
    for (let waited = 0; ; waited += TAKEN_POLL_MS) {
      this.invalidateReads(["capture-pane", "-t", id]);
      const styled = String(await this.captureStyled(id).catch(() => "") || "");
      if (!isKnown || inputHolds(styled, data) || endsWithText(styled, data)) return "taken";
      if (waited >= TAKEN_WAIT_MS) return inputIsEmpty(styled) ? "empty" : "unknown";
      await wait(TAKEN_POLL_MS);
    }
  }

  get pending() {
    return this.pendingPastes ||= new PendingPastes({
      screen: (id) => { this.invalidateReads(["capture-pane", "-t", id]); return this.captureStyled(id); },
      panePid: (id) => this.panePid(id),
      proof: () => this.pasteProof || {},
    });
  }

  // Enter swallowed and the text still there: nothing else is typed to this agent until it has gone.
  /** @param {string} id @param {string} text @param {{ confirmed: boolean, retries: number, blocked?: boolean }} check @param {{ onEnter?: () => unknown, sinceMs?: number }} [options] */
  holdIfStuck(id, text, { confirmed, retries, blocked }, { onEnter = undefined, sinceMs = undefined } = {}) {
    if (!KNOWN_INPUTS.has(this.store?.get(id)?.assistant) || confirmed || !retries || blocked) return;
    this.pending.note(id, { text, isEntered: true, pastedAtMs: sinceMs, onEnter });
  }

  /** Something pasted is ahead of `text`. */
  holdsPaste(id, text = undefined) { return Boolean(this.pendingPastes?.holds(id, text)); }

  /** Its CLI reads but this text does not show: the messages behind it no longer wait. */
  isPasteAside(id, text) { return Boolean(this.pendingPastes?.get(id, text)?.isAside); }

  // The person's unsent text is on screen: typing after it would send both.
  async holdsDraft(id, data) {
    if (!this.inputGate?.hasDraft?.(id) || !KNOWN_INPUTS.has(this.store?.get(id)?.assistant)) return false;
    this.invalidateReads(["capture-pane", "-t", id]);
    const styled = String(await this.captureStyled(id).catch(() => "") || "");
    return hasInput(styled) && !inputIsEmpty(styled) && !inputHolds(styled, data);
  }

  async panePid(id) {
    const { stdout } = await this.run(["list-panes", "-t", id, "-F", "#{pane_pid}"]).catch(() => ({ stdout: "" }));
    return Number(String(stdout).trim().split("\n")[0]) || 0;
  }

  /**
   * What became of the text just pasted. "waiting": the input is still empty, the text is noted and will not be pasted
   * again on that sight. "unknown": no key is safe.
   * @returns {Promise<"taken" | "waiting" | "unknown">}
   */
  async checkTyped(id, data, { onEnter = undefined, onPaste = undefined, onLost = undefined } = {}) {
    const input = await this.readInput(id, data);
    if (input !== "empty") return input;
    const screen = String(await this.captureStyled(id).catch(() => "") || "");
    const paste = this.pending.note(id, { text: data, panePid: await this.panePid(id), screen, onEnter, onLost });
    await onPaste?.({ pastedAtMs: paste.pastedAtMs, panePid: paste.panePid });
    return "waiting";
  }

  // Under the submit lock: a text pasted earlier gets its Enter, once, as soon as the input shows it. "waiting": it, or
  // `data` itself, is still ahead.
  async settlePaste(id, data = undefined) {
    let sent = null;
    for (const paste of this.pendingPastes?.list(id) || []) {
      const startedAt = Date.now();
      const state = await this.pending.resolve(id, paste);
      if (state === "lost") continue;
      if (state === "waiting") {
        if (!paste.isAside || paste.text === data) return { state, paste };
        continue;
      }
      if (state === "done") paste.confirmation = { confirmed: true, retries: 0 };
      else {
        await paste.onEnter?.();
        await this.run(["send-keys", "-t", id, "C-m"]);
        const confirmation = await this.confirmSubmit(id, paste.text, { startedAt });
        // Still in the input: it goes first, whatever comes after.
        if (!confirmation.confirmed) { paste.isEntered = true; return { state: "waiting", paste }; }
        this.pending.forget(id, paste.text);
        paste.confirmation = confirmation;
      }
      paste.isSent = true;
      if (paste.text === data || !sent) sent = paste;
    }
    return sent ? { state: "sent", paste: sent } : { state: "none" };
  }

  // The outbox types a message it kept. If that was pasted before and only waits for its Enter, it is not typed again;
  // a new message with the same words is.
  async sendKept(id, text, options = {}) {
    const data = String(text).trim();
    if (this.holdsPaste(id, data)) {
      const found = await this.withSubmitLock(id, () => this.settlePaste(id, data));
      if (found.state === "sent" && found.paste.text === data) return found.paste.confirmation;
    }
    return this.submit(id, data, { ...options, force: true }).catch((error) => {
      if (error.isWaiting) return { isWaiting: true, isDraft: Boolean(error.isDraft) };
      throw error;
    });
  }

  async isInputEmpty(id) {
    this.invalidateReads(["capture-pane", "-t", id]);
    return inputIsEmpty(await this.captureStyled(id).catch(() => ""));
  }

  // Closes the menu an engine opened over its composer, reading a fresh screen after each key (see terminal-overlay.js).
  async returnToComposer(id) {
    let isScrolled = true;
    return returnToComposer({
      assistant: this.store?.get(id)?.assistant,
      capture: () => { this.invalidateReads(["capture-pane", "-t", id]); return this.captureVisible(id); },
      press: async (key) => {
        // tmux's own scroll mode would take the key instead of the engine.
        if (isScrolled) await this.run(["send-keys", "-X", "-t", id, "cancel"]).catch(() => {});
        isScrolled = false;
        return this.run(["send-keys", "-t", id, key]);
      },
    });
  }

  // Enter swallowed (CLI still absorbing the paste): the text would stay typed without being sent.
  async confirmSubmit(id, text, { startedAt = Date.now(), ...options } = {}) {
    return confirmSubmitted({
      capture: () => this.captureVisible(id),
      // Stopped since this send began: the text is back in the input, and Enter would restart the work.
      pressEnter: async () => { if (!this.stoppedSince?.(id, startedAt)) await this.run(["send-keys", "-t", id, "C-m"]); },
      text,
      assistant: this.store?.get(id)?.assistant,
      ...options,
    });
  }

  // One wake-up per agent even when several messages arrive during the relaunch.
  async wakeIfAsleep(id) {
    if (this.starting?.has(id)) await this.starting.get(id);
    if (!this.store?.get(id)?.hibernatedAt || !this.wake) return false;
    const refused = await this.refusal?.({ byPerson: true });
    if (refused) throw refused;
    this.waking ||= new Map();
    if (!this.waking.has(id)) this.waking.set(id, (async () => {
      await this.wake(id);
      await this.waitReady(id);
      // Nothing is typed into the screen that says why the CLI did not start.
      const failed = this.store.get(id)?.launchError;
      if (failed) throw new Error(failed.message);
    })().finally(() => this.waking.delete(id)));
    await this.waking.get(id);
    return true;
  }

  // An agent just brought back: messages wait until its CLI takes them.
  markStarting(id) {
    const ready = this.waitReady(id).catch(() => false).finally(() => this.starting.delete(id));
    (this.starting ||= new Map()).set(id, ready);
    return ready;
  }

  // Two screens opening the same agent start it once; a relaunch that fails leaves its note in place.
  async relaunchOnce(id) {
    if (!this.wake || await this.refusal?.({ byPerson: true })) return;
    this.waking ||= new Map();
    if (!this.waking.has(id)) this.waking.set(id, Promise.resolve(this.wake(id)).finally(() => this.waking.delete(id)));
    await this.waking.get(id);
  }

  // Puts an idle agent to sleep: the CLI is stopped (its RAM freed), the conversation stays on disk.
  // `any`: every agent stops, also one whose engine cannot resume its conversation (another machine took over).
  // isStillIdle: asked at the last moment, once nothing more is waited for.
  async hibernate(id, { any = false, isStillIdle = () => true } = {}) {
    let metadata = this.store.get(id);
    if (!metadata || metadata.hibernatedAt || (any ? metadata.assistant === "shell" : !canSleep(metadata))) return false;
    // Codex does not say which conversation it opened, and once stopped it can no longer be asked.
    if (metadata.assistant === "codex" && !metadata.threadId && this.findCodexThread) {
      const threadId = await this.findCodexThread(id).catch(() => null);
      // `any`: this machine stops its agents whatever becomes of them.
      if (!threadId && metadata.workedAt && !any) return false;
      if (threadId) await this.store.set(id, { ...this.store.get(id), threadId });
      metadata = this.store.get(id);
    }
    if (this.memory) await this.memory.capture(id, metadata).catch(() => {});
    if (!isStillIdle()) return false;
    // Written before the CLI stops: whatever is sent from now on wakes the agent instead of going to a dying screen.
    const falling = (async () => {
      try {
        await this.store.set(id, { ...this.store.get(id), hibernatedAt: new Date().toISOString() });
        await this.run(["respawn-pane", "-k", "-t", `=${id}:0.0`, "sh", "-c", HIBERNATE_SCREEN]);
      } catch (error) {
        await this.store.set(id, { ...this.store.get(id), hibernatedAt: null });
        throw error;
      }
    })();
    (this.fallingAsleep ||= new Map()).set(id, falling);
    try { await falling; } finally { this.fallingAsleep.delete(id); }
    return true;
  }

  // Waits for the relaunched CLI to show its input area (at most 60 s).
  async waitReady(id, { timeoutMs = 60_000 } = {}) {
    const started = Date.now();
    await wait(2500);
    while (Date.now() - started < timeoutMs) {
      if (this.store?.get(id)?.launchError) return false;
      const screen = await this.captureVisible(id).catch(() => "");
      // The options of a menu ("❯ 1. Not now") carry the glyph of the composer.
      const isAsked = Boolean(parsePanePrompt(screen) || resolveTrustPrompt(screen));
      if (isAsked && Date.now() - started > QUESTION_WAIT_MS) return false;
      if (!isAsked && /^\s*[❯›>]\s/m.test(screen) && !/esc to interrupt|Resuming|Loading/i.test(screen)) return true;
      await wait(isAsked ? 300 : 800);
    }
    return false;
  }

  async withSubmitLock(id, operation) {
    return inTurn(this.submitQueues ||= new Map(), id, operation);
  }

  // model: the agent's own by default, so that no caller can put it back on the engine's default model by leaving it out.
  async restartAgent(options) {
    const { id, assistant } = options;
    const hadFailed = Boolean(this.store.get?.(id)?.launchError);
    await this.respawnAgent(options);
    if (assistant === "shell") return;
    // Started again after a failed launch: the old error is gone, and a new one must show just the same.
    if (hadFailed) await this.store.set(id, { ...this.store.get(id), launchError: null });
    this.watchLaunch(id, assistant, { blameEngine: hadFailed });
  }

  async respawnAgent({ id, assistant, model = undefined, cwd, threadId, yolo = false, resume = true }) {
    if (!validSessionId(id) || !launchableAssistant(assistant)) throw new Error("Invalid agent for restart.");
    this.assertAgentsAllowed(this.store.get?.(id)?.profileId, this.store.get?.(id)?.assistant);
    this.assertLaunchAllowed(this.store.get?.(id)?.profileId, { cwd: cwd || this.store.get?.(id)?.cwd || null, projectId: this.store.get?.(id)?.projectId || null });
    if (yolo && !this.fullAllowed(this.store.get?.(id)?.profileId)) yolo = false;
    const workingDirectory = path.resolve(cwd || this.workspaceRoot);
    // A terminal has no conversation to resume: the shell is simply relaunched.
    if (assistant === "shell") { await this.spawn(["respawn-pane", "-k", "-t", `=${id}:0.0`, "-c", workingDirectory, ...this.sessionEnv(id)]); await this.clearHistory(id); return undefined; }
    // Checked before anything changes: an agent that cannot start stays asleep, its conversation untouched.
    if (await this.isCliMissing(assistant)) {
      const entry = this.store.get?.(id);
      if (entry?.hibernatedAt) await this.store.set(id, { ...entry, launchError: this.missingCliNote(assistant, entry) });
      throw new EngineMissingError(assistant);
    }
    // Its CLI is being stopped at this moment: the new one starts after, or it would be stopped too.
    await this.fallingAsleep?.get(id)?.catch(() => {});
    const before = { ...this.store.get?.(id), assistant, cwd: workingDirectory };
    if (model === undefined) model = before.model ?? null;
    if (before.hibernatedAt) await this.store.set(id, { ...this.store.get(id), hibernatedAt: null });
    // Account folder change: the old Claude still writes its thread while dying, so it is stopped before copying.
    if (assistant === "claude" && before.transcriptPath && before.claudeAccountId && this.claudeConfigForAccount && !before.transcriptPath.startsWith(`${this.claudeRootFor(before.profileId, before.claudeAccountId)}${path.sep}`)) {
      await this.run(["respawn-pane", "-k", "-t", `=${id}:0.0`, "-c", workingDirectory, "sleep", "120"]).catch(() => {});
      await wait(800);
    }
    const metadata = await this.bindClaudeAccount(id, before);
    const level = launchPlan({ assistant, model, autonomy: metadata.autonomy, restrictions: metadata.restrictions, effort: metadata.engineEffort });
    const launchModel = level.model;
    // yolo true = full access; otherwise the saved mode (supervised for old sessions).
    const mode = yolo ? "full" : permissionModeOf({ ...metadata, yolo: false, permissionMode: metadata.permissionMode === "full" ? null : metadata.permissionMode });
    if (this.memory) await this.memory.capture(id, metadata);
    const memory = await this.memoryLaunch(id, metadata);
    if (isGenericEngine(assistant)) {
      const generic = this.genericCommand(assistant, metadata, { id, model: launchModel, yolo, resume, sessionId: threadId || metadata.agentSessionId || null, prompt: memory.initial });
      await this.spawn(["respawn-pane", "-k", "-t", `=${id}:0.0`, "-c", workingDirectory, ...this.sessionEnv(id), ...(metadata.engineAccountId ? await this.launchEnvironment(assistant, null, null, metadata.engineAccountId) : []), ...generic.command]);
      await this.clearHistory(id);
      this.deliverWhenReady(id, generic.typed);
      void this.acceptTrustPrompt(id).catch(() => {});
      return undefined;
    }
    if (assistant === "antigravity") {
      const args = ["respawn-pane", "-k", "-t", `=${id}:0.0`, "-c", workingDirectory, ...this.sessionEnv(id), ...(metadata.engineAccountId ? await this.launchEnvironment(assistant, null, null, metadata.engineAccountId) : []), this.commands.antigravity, ...this.antigravityArgs];
      args.push(...memory.args);
      if (launchModel) args.push("--model", String(launchModel));
      if (yolo) args.push("--dangerously-skip-permissions");
      else args.push(...permissionArgs("antigravity", mode));
      if (resume) {
        if (threadId || metadata.conversationId) args.push("--conversation", String(threadId || metadata.conversationId));
        else if (!this.memory) args.push("--continue");
      }
      if (memory.initial) args.push("--prompt-interactive", memory.initial);
      await this.spawn(args);
      await this.clearHistory(id);
      void this.acceptTrustPrompt(id).catch(() => {});
      return undefined;
    }
    const args = ["respawn-pane", "-k", "-t", `=${id}:0.0`, "-c", workingDirectory, ...this.sessionEnv(id), ...await this.launchEnvironment(assistant, metadata.claudeAccountId, metadata.codexAccountId), this.commands[assistant]];
    if (assistant === "codex") {
      args.push("--no-alt-screen");
      if (yolo) args.push("--yolo");
      else args.push(...permissionArgs("codex", mode));
      if (launchModel) args.push("-m", String(launchModel));
      args.push(...CODEX_LAUNCH_CONFIG, ...this.codexCompactArgs(), ...level.args);
      args.push(...memory.args);
      if (yolo) args.push("--dangerously-bypass-hook-trust");
      if (resume && (!this.memory || (threadId && await this.codexThreadResumable(threadId, metadata)))) {
        args.push("resume");
        args.push(threadId && await this.codexThreadResumable(threadId, metadata) ? String(threadId) : "--last");
      }
      if (memory.initial) args.push(memory.initial);
    } else {
      if (launchModel && assistant === "claude") args.push("--model", String(launchModel));
      if (assistant === "claude") args.push(...level.args);
      args.push(...await this.claudeLaunchArgs(id, { assistant, accountId: metadata.claudeAccountId, mode, agent: metadata, memoryArgs: memory.args }));
      if (resume) {
        if (await this.claudeThreadResumable(id, threadId, metadata)) args.push("--resume", String(threadId));
        else if (assistant === "claude-design") args.push(CLAUDE_DESIGN_PROMPT);
        else if (!this.memory) args.push("--continue");
      } else if (assistant === "claude-design") {
        args.push(CLAUDE_DESIGN_PROMPT);
      }
    }
    await this.spawn(args);
    // respawn-pane keeps the pane's history: without this, scrolling goes back into the old conversation.
    await this.clearHistory(id);
    void this.acceptTrustPrompt(id).catch(() => {});
    const latest = this.store.get?.(id);
    const launched = recordedLevel(metadata.autonomy);
    const isLevelNew = latest?.autonomy && metadata.autonomy && latest.autonomy.appliedLevel !== launched;
    // Turns written by the process just replaced no longer speak for the model.
    if (latest) await this.store.set(id, { ...latest, modelSince: new Date().toISOString(), ...(isLevelNew ? { autonomy: { ...latest.autonomy, appliedLevel: launched } } : {}) });
  }

  async clearHistory(id) {
    if (!validSessionId(id)) return;
    try {
      await this.run(["clear-history", "-H", "-t", `=${id}:0.0`]);
    } catch {
      try {
        await this.run(["clear-history", "-t", `=${id}:0.0`]);
      } catch {}
    }
  }

  async kill(id) {
    if (!validSessionId(id) || !id.startsWith("noyau-")) throw new Error("Only Noyau sessions can be stopped.");
    const current = this.store.get(id);
    if (current) await this.store.set(id, { ...current, autoRestore: false, stopRequestedAt: new Date().toISOString() });
    try {
      await this.run(["kill-session", "-t", `=${id}`]);
    } catch (error) {
      if (!/can't find session|no server running|failed to connect|error connecting/i.test(error.stderr || error.message)) {
        // Still running: it must come back after a reboot like any other agent.
        if (current) await this.store.set(id, { ...this.store.get(id), autoRestore: current.autoRestore, stopRequestedAt: current.stopRequestedAt ?? null });
        throw error;
      }
    }
    await this.store.remove(id);
    this.onStopped?.(id);
  }
}
