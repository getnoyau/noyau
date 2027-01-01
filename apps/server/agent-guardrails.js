// SPDX-License-Identifier: AGPL-3.0-only
// What a Claude agent's settings enforce from its project's guardrails: deny rules, a PreToolUse guard and a Stop check.
// Deny rules hold even with --dangerously-skip-permissions; the PreToolUse guard also covers shell commands and says
// how to ask for access; the Stop check refuses to finish while a project rule fails (exit code 2).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { agentPreset, autoModeRules, nativeAutoMode, finishRules, hasFinishRules, projectSecretMode } from "../../packages/shared/agent-guardrails.js";
import { destructiveCommand } from "./command-guard.js";
import { heavyTestRefusal } from "./heavy-test-guard.js";
import { shellQuote } from "./tmux-commands.js";

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));
export const GUARDRAIL_HOOK_SCRIPT = "guardrail-hook.js";
// Claude cancels any hook after ten minutes and loses its verdict: the check ends first (budget), then the hook.
export const STOP_CHECK_BUDGET_MS = 540_000;
const STOP_HOOK_TIMEOUT_SECONDS = 580;
export const SECRET_ACCESS_COMMAND = `node ${shellQuote(path.resolve(SERVER_DIR, "../../scripts/noyau-secrets.mjs"))} request "why you need it"`;

export const SECRET_DENY_RULES = [
  "Read(**/.env)",
  "Read(**/.env.*)",
  "Read(**/.data/**)",
  "Read(~/.ssh/**)",
  "Read(**/release-keys/**)",
  "Edit(**/.data/**)",
  "Edit(~/.ssh/**)",
  "Edit(**/release-keys/**)",
  "Bash(cv-secret get:*)",
];
// The browsers of the projects hold their sign-ins: no agent reads them, whatever its preset. A guard against mistakes,
// not against a hostile program of the same user.
// `**/` only reaches under the agent's own folder: the absolute form (`//`) holds wherever it works.
export const browserDenyRules = (folder) => ["Read", "Edit"].flatMap((tool) => [`${tool}(/${folder}/**)`, `${tool}(**/project-browsers/**)`]);
const BROWSER_PATTERN = /(^|[\s'"=:(<]|\/)project-browsers(\/|(?=$|[\s'";|&)>]))/;
// The plainest forms only, in case the hook cannot run: command-guard.js covers the rest without refusing harmless variants.
export const DANGER_DENY_RULES = [
  "Bash(rm -rf /:*)",
  "Bash(rm -rf ~:*)",
  "Bash(tmux kill-server:*)",
  "Bash(git reset --hard:*)",
  "Bash(git checkout -- :*)",
  "Bash(git stash drop:*)",
  "Bash(git stash clear:*)",
];

// Example files carry no secret: reading .env.example stays allowed for shell commands.
const SECRET_PATTERNS = [
  /(^|[\s'"=/:(<])\.env(\.(?!example\b|sample\b|template\b|dist\b)[\w.-]+)?(?=$|[\s'";|&)>])/,
  /(^|[\s'"=:(<]|\/)\.data(\/|(?=$|[\s'";|&)>]))/,
  /(^|[\s'"=:(<])~?\/?([\w.-]+\/)*\.ssh(\/|(?=$|[\s'";|&)>]))/,
  /(^|[\s'"=/:(<])release-keys(\/|(?=$|[\s'";|&)>]))/,
  /\bcv-secret\s+get\b/,
  /\bvault\s+inject\b/,
];
const PATH_FIELDS = ["file_path", "path", "notebook_path", "pattern"];

/** Guardrails of one agent: what its Claude settings must enforce. */
export function agentGuardrails({ agent = {}, project = null, testMachine = "", browsersDir = "", now = Date.now() } = {}) {
  const preset = agentPreset(agent, project);
  const isSecretAccessGranted = Number(agent?.secretAccessUntil) > now;
  const secrets = preset !== "free" && projectSecretMode(project) === "ask" && !isSecretAccessGranted;
  const danger = preset !== "free";
  const rules = preset === "free" ? finishRules(null) : finishRules(project?.finishRules);
  return { preset, secrets, danger, rules, autoMode: autoModeRules(project?.autoMode), nativeAuto: nativeAutoMode(agent, project), ...(testMachine ? { testMachine } : {}), ...(browsersDir ? { browsers: browsersDir } : {}) };
}

/**
 * Claude settings fragment: permissions.deny plus the PreToolUse and Stop hooks, or null when nothing applies.
 * @param {any} guardrails
 * @param {{ stateFile?: string, serverDir?: string, hasOwnStopHook?: boolean }} [options]
 */
export function claudeGuardrailSettings(guardrails, { stateFile, serverDir = SERVER_DIR, hasOwnStopHook = false } = {}) {
  if (!guardrails) return null;
  const deny = [...(guardrails.secrets ? SECRET_DENY_RULES : []), ...(guardrails.danger ? DANGER_DENY_RULES : []), ...(guardrails.browsers ? browserDenyRules(guardrails.browsers) : [])];
  const hooks = {};
  const script = shellQuote(path.join(serverDir, GUARDRAIL_HOOK_SCRIPT));
  const { testMachine, browsers } = guardrails;
  if (guardrails.secrets || guardrails.danger || testMachine || browsers) {
    const config = encodeConfig({ secrets: guardrails.secrets, danger: guardrails.danger, ...(testMachine ? { testMachine } : {}), ...(browsers ? { browsers: true } : {}) });
    hooks.PreToolUse = [{ matcher: "Bash|Read|Edit|Write|MultiEdit|Grep|Glob|NotebookEdit", hooks: [{ type: "command", command: `node ${script} pre ${config}` }] }];
  }
  // The repository's own Stop hook already checks the work: a second one would run the tests twice.
  if (hasFinishRules(guardrails.rules) && stateFile && !hasOwnStopHook) {
    const config = encodeConfig({ rules: guardrails.rules, stateFile });
    hooks.Stop = [{ hooks: [{ type: "command", command: `node ${script} stop ${config}`, timeout: STOP_HOOK_TIMEOUT_SECONDS }] }];
  }
  if (!deny.length && !Object.keys(hooks).length) return null;
  return { deny, hooks };
}

const MAX_REPOSITORY_DEPTH = 40;

/** True when the git repository holding dir has its own Claude Stop hook (.claude/settings.json or settings.local.json). */
export function repositoryStopHook(dir) {
  if (typeof dir !== "string" || !dir) return false;
  let current = path.resolve(dir);
  for (let depth = 0; depth < MAX_REPOSITORY_DEPTH; depth += 1) {
    if (fs.existsSync(path.join(current, ".git"))) {
      return ["settings.json", "settings.local.json"].some((name) => {
        try {
          const stop = JSON.parse(fs.readFileSync(path.join(current, ".claude", name), "utf8"))?.hooks?.Stop;
          return Array.isArray(stop) && stop.some((group) => Array.isArray(group?.hooks) && group.hooks.length > 0);
        } catch {
          return false;
        }
      });
    }
    const parent = path.dirname(current);
    if (parent === current) return false;
    current = parent;
  }
  return false;
}

/** Why a tool call is refused, or null. toolInput is the hook's tool_input. */
export function blockedToolCall(toolName, toolInput = {}, { secrets = false, danger = false, testMachine = "", browsers = false } = {}) {
  const command = toolName === "Bash" ? String(toolInput?.command || "") : "";
  // Grep's pattern is the searched text, not a path.
  const fields = toolName === "Bash" ? [] : toolName === "Grep" ? ["path"] : PATH_FIELDS;
  const paths = fields.map((field) => toolInput?.[field]).filter((value) => typeof value === "string");
  if (browsers && (command ? [command] : paths.map((value) => ` ${value}`)).some((target) => BROWSER_PATTERN.test(target))) {
    return "This folder holds the browsers of the projects, with their sign-ins: no agent reads or changes it.";
  }
  if (secrets) {
    const targets = command ? [command] : paths.map((value) => ` ${value}`);
    if (targets.some((target) => SECRET_PATTERNS.some((pattern) => pattern.test(target)))) {
      return `This project protects secrets (.env files, .data, ~/.ssh, release keys, the vault). Ask the project owner for access: ${SECRET_ACCESS_COMMAND}. Noyau tells you when it is granted.`;
    }
  }
  if (danger && command) {
    const reason = destructiveCommand(command);
    if (reason) return `${reason} The project's guardrails refuse it.`;
  }
  return command ? heavyTestRefusal(command, testMachine) : null;
}

/** Projects that existed before secret protection keep agents' access (owner's choice); new projects default to "ask". */
export function migrateAgentSecrets(projects = {}, { migrated = false } = {}) {
  if (migrated) return [];
  return Object.entries(projects)
    .filter(([, project]) => project && typeof project === "object" && !project.agentSecrets)
    .map(([id, project]) => [id, { ...project, agentSecrets: "allow" }]);
}

export function encodeConfig(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

export function decodeConfig(text) {
  try { return JSON.parse(Buffer.from(String(text || ""), "base64url").toString("utf8")) || {}; } catch { return {}; }
}
