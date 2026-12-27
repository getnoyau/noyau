// SPDX-License-Identifier: AGPL-3.0-only
// The --settings file a Claude agent starts with: its own settings plus the Noyau hooks (notifications, todo tracking)
// that tie its conversation to Noyau. Without them the thread stays empty and the agent never shows "available" again.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CLAUDE_ACCOUNT_PROVIDER_ENV } from "./claude-account-env.js";
import { writeFileAtomic } from "./json-file.js";
import { shellQuote } from "./tmux-commands.js";

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));
const NOTIFY_SCRIPT = "notify-hook.js";
const TRACK_SCRIPT = "todo-track-hook.js";

// Event -> hook script Noyau needs on it.
const NOYAU_HOOKS = [
  ["SessionStart", NOTIFY_SCRIPT],
  ["Stop", NOTIFY_SCRIPT],
  ["Notification", NOTIFY_SCRIPT],
  ["UserPromptSubmit", TRACK_SCRIPT],
];

/** Hooks an agent in auto mode needs: Noyau tells its owner when Claude's classifier refuses an action. */
export function autoModeHooks() {
  return { PermissionDenied: [{ hooks: [{ type: "command", command: hookCommand(NOTIFY_SCRIPT) }] }] };
}

function hookCommand(script) {
  const command = `node ${shellQuote(path.join(SERVER_DIR, script))}`;
  return script === NOTIFY_SCRIPT ? `${command} claude` : command;
}

// Claude runs the status line on every refresh: bash + curl, throttled, instead of a Node start each time.
function defaultStatusLine() {
  return { type: "command", command: `/bin/bash ${shellQuote(path.join(SERVER_DIR, "claude-statusline.sh"))}` };
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

// Settings Noyau may add hooks to: an object, hooks not disabled, "hooks" itself an object when present.
function acceptsHooks(settings) {
  if (!isPlainObject(settings) || settings.disableAllHooks) return false;
  return !settings.hooks || isPlainObject(settings.hooks);
}

function readSharedSettings() {
  return fs.readFile(path.join(os.homedir(), ".claude", "settings.json"), "utf8").then(JSON.parse, () => ({}));
}

function hookCommandsOf(groups) {
  const commands = [];
  for (const group of Array.isArray(groups) ? groups : []) {
    for (const hook of group?.hooks || []) commands.push(String(hook?.command || ""));
  }
  return commands;
}

// Atomic write: Claude never reads a half-written settings file.
async function writeSettings(file, settings, { dirMode, fileMode }) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: dirMode });
  const tmpFile = `${file}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tmpFile, JSON.stringify(settings), { mode: fileMode });
    await fs.rename(tmpFile, file);
  } catch (error) {
    await fs.rm(tmpFile, { force: true }).catch(() => {});
    throw error;
  }
}

// Guardrails (deny rules, PreToolUse and Stop hooks) added on top of the agent's own settings; hooks only when allowed.
function withGuardrails(settings, hooks, guardrails, { canHook = true } = {}) {
  const base = canHook ? { ...settings, hooks } : settings;
  if (!guardrails) return base;
  const permissions = isPlainObject(settings.permissions) ? settings.permissions : {};
  const deny = [...new Set([...(Array.isArray(permissions.deny) ? permissions.deny : []), ...guardrails.deny])];
  const withDeny = { ...base, ...(deny.length ? { permissions: { ...permissions, deny } } : {}), ...(guardrails.autoMode ? { autoMode: guardrails.autoMode } : {}) };
  if (!canHook) return withDeny;
  const merged = { ...hooks };
  for (const [event, groups] of Object.entries(guardrails.hooks || {})) merged[event] = [...(Array.isArray(merged[event]) ? merged[event] : []), ...groups];
  return { ...withDeny, hooks: merged };
}

// A named account does not inherit ~/.claude/settings.json: its hook groups are copied in, unless already there.
function mergeSharedHooks(hooks, shared) {
  for (const [event, groups] of Object.entries(shared?.hooks || {})) {
    if (!Array.isArray(groups) || (hooks[event] && !Array.isArray(hooks[event]))) continue;
    const known = new Set(hookCommandsOf(hooks[event]));
    const added = groups.filter((group) => !(group.hooks || []).every((hook) => known.has(hook.command)));
    if (added.length) hooks[event] = [...(hooks[event] || []), ...added];
  }
}

// True for an agent whose launch settings report no quota (started before the status line was added to them).
export async function lacksQuotaReport(runtimeFile) {
  const settings = await fs.readFile(runtimeFile, "utf8").then(JSON.parse).catch(() => null);
  return Boolean(settings) && !String(settings.statusLine?.command || "").includes("claude-statusline");
}

/**
 * Settings for an agent on a named Claude account. Any doubt about its hooks or provider cancels the launch:
 * an account switch must never start an agent that Noyau cannot follow, or that talks to another provider.
 */
export async function accountSettingsArgs({ file, runtimeFile, dirMode, fileMode, guardrails = null }) {
  let settings = {};
  try {
    settings = JSON.parse(await fs.readFile(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw new Error("Could not read the agent settings. Account switch canceled.");
  }
  if (!acceptsHooks(settings)) throw new Error("Agent hooks are unavailable. Account switch canceled.");
  const forcesProvider = settings.apiKeyHelper || CLAUDE_ACCOUNT_PROVIDER_ENV.some((key) => Object.hasOwn(settings.env || {}, key));
  if (forcesProvider) throw new Error("This agent requires another provider. Account switch canceled.");

  const hooks = { ...(settings.hooks || {}) };
  // Without the shared SessionStart hook and status line, Noyau binds the thread only after the first turn.
  const shared = await readSharedSettings();
  mergeSharedHooks(hooks, shared);
  // The status line reports the account's quota: a machine without ~/.claude/settings.json needs it too.
  if (!settings.statusLine) settings = { ...settings, statusLine: shared?.statusLine || defaultStatusLine() };
  for (const [event, script] of NOYAU_HOOKS) {
    if (hooks[event] && !Array.isArray(hooks[event])) throw new Error("Could not read the agent hooks. Account switch canceled.");
    const command = hookCommand(script);
    const existing = hooks[event] || [];
    const isPresent = existing.some((group) => group.hooks?.some((hook) => hook.command === command || String(hook.command || "").includes(script)));
    if (!isPresent) hooks[event] = [...existing, { hooks: [{ type: "command", command }] }];
  }
  await writeSettings(runtimeFile, withGuardrails(settings, hooks, guardrails), { dirMode, fileMode });
  return ["--settings", runtimeFile];
}

/**
 * Default account: ~/.claude/settings.json already applies, but a fresh install has no Noyau hook in it.
 * Only what is missing is added; settings Noyau cannot safely extend are passed on untouched.
 */
export async function defaultSettingsArgs({ file, runtimeFile, dirMode, fileMode, guardrails = null }) {
  const ownFileArgs = () => fs.access(file).then(() => ["--settings", file], () => []);
  const own = await fs.readFile(file, "utf8").then(JSON.parse, (error) => (error.code === "ENOENT" ? {} : null));
  const shared = acceptsHooks(own) ? await readSharedSettings() : null;
  // Hooks are off for this agent: deny rules still apply, they are permissions.
  if (!acceptsHooks(own) || shared?.disableAllHooks) {
    if ((!guardrails?.deny?.length && !guardrails?.autoMode) || !isPlainObject(own)) return ownFileArgs();
    await writeSettings(runtimeFile, withGuardrails(own, own.hooks, guardrails, { canHook: false }), { dirMode, fileMode });
    return ["--settings", runtimeFile];
  }

  const hooks = { ...(own.hooks || {}) };
  let isChanged = false;
  for (const [event, script] of NOYAU_HOOKS) {
    if (hooks[event] && !Array.isArray(hooks[event])) continue;
    const existing = [...hookCommandsOf(hooks[event]), ...hookCommandsOf(shared?.hooks?.[event])];
    if (existing.some((command) => command.includes(script))) continue;
    hooks[event] = [...(hooks[event] || []), { hooks: [{ type: "command", command: hookCommand(script) }] }];
    isChanged = true;
  }
  const statusLine = own.statusLine || shared?.statusLine ? null : defaultStatusLine();
  if (!isChanged && !statusLine && !guardrails) return ownFileArgs();
  await writeSettings(runtimeFile, withGuardrails({ ...own, ...(statusLine ? { statusLine } : {}) }, hooks, guardrails), { dirMode, fileMode });
  return ["--settings", runtimeFile];
}

const NOYAU_SCRIPT_PATH = /(?:[^\s'"]*\/)?(notify-hook\.js|todo-track-hook\.js|claude-statusline\.(?:js|sh))/g;

// Noyau scripts referenced from ~/.claude/settings.json by an absolute path break when the install moves
// (server/ -> apps/server/): every prompt then fails with "Cannot find module". Points them back to this server.
export async function repairSharedHookPaths({ file = path.join(os.homedir(), ".claude", "settings.json"), serverDir = SERVER_DIR, exists = (target) => fs.access(target).then(() => true, () => false) } = {}) {
  const text = await fs.readFile(file, "utf8").catch(() => null);
  if (!text) return 0;
  let settings;
  try { settings = JSON.parse(text); } catch { return 0; }
  let fixed = 0;
  const repair = async (command) => {
    let result = String(command);
    for (const [match, script] of [...result.matchAll(NOYAU_SCRIPT_PATH)]) {
      if (!match.includes("/") || await exists(match)) continue;
      const target = path.join(serverDir, script);
      if (!await exists(target)) continue;
      result = result.replace(match, target);
      fixed += 1;
    }
    return result;
  };
  for (const groups of Object.values(isPlainObject(settings.hooks) ? settings.hooks : {})) {
    for (const group of Array.isArray(groups) ? groups : []) {
      for (const hook of Array.isArray(group?.hooks) ? group.hooks : []) {
        if (typeof hook?.command === "string") hook.command = await repair(hook.command);
      }
    }
  }
  if (typeof settings.statusLine?.command === "string") settings.statusLine.command = await repair(settings.statusLine.command);
  if (fixed) await writeFileAtomic(file, `${JSON.stringify(settings, null, 2)}\n`);
  return fixed;
}
