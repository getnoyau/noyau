// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Agent guardrails a project owner chooses: a permission preset, secret protection, and rules checked before an agent finishes.
import { validPermissionMode } from "./permission-modes.js";

// safe: the engine asks; auto: no prompts but blocked actions stay blocked; free: no prompts, nothing blocked (containers only).
export const PERMISSION_PRESETS = ["safe", "auto", "free"];
export const SECRET_MODES = ["ask", "allow"];
export const PRESET_PERMISSION_MODE = { safe: "supervised", auto: "full", free: "full" };
export const MAX_FINISH_COMMANDS = 10;
const MAX_FINISH_COMMAND_CHARS = 300;

export function validPreset(value) {
  return PERMISSION_PRESETS.includes(value) ? value : null;
}

// Projects saved before presets carry only a default mode: full access (or none, which meant full) is "auto".
export function projectPreset(project) {
  const saved = validPreset(project?.permissionPreset);
  if (saved) return saved;
  const mode = validPermissionMode(project?.defaultPermissionMode);
  return !mode || mode === "full" ? "auto" : "safe";
}

// The agent's own override wins; an agent outside any project keeps the blocked-action list ("auto").
export function agentPreset(agent, project) {
  return validPreset(agent?.permissionPreset) || (project ? projectPreset(project) : "auto");
}

// Claude's own auto mode needs a preset someone chose: projects from before presets keep their launch flags
// (--dangerously-skip-permissions, with Noyau's deny rules) until a preset is saved, so a running fleet is not stopped.
export function nativeAutoMode(agent, project) {
  const chosen = validPreset(agent?.permissionPreset) || validPreset(project?.permissionPreset);
  return Boolean(chosen) && chosen !== "free";
}

// Projects without the setting are new ones (existing projects were migrated to "allow"); no project = nothing to ask.
export function projectSecretMode(project) {
  if (!project) return "allow";
  return SECRET_MODES.includes(project.agentSecrets) ? project.agentSecrets : "ask";
}

// Project rules for Claude's auto mode, one sentence each. They add to Claude's own rules, never replace them.
export const AUTO_MODE_LISTS = ["environment", "allow", "softDeny", "hardDeny"];
export const MAX_AUTO_MODE_RULES = 30;
const MAX_AUTO_MODE_RULE_CHARS = 500;
// Claude's marker for its built-in rules: Noyau writes it itself.
const AUTO_MODE_DEFAULTS = "$defaults";

export function autoModeRules(input) {
  const value = input && typeof input === "object" ? input : {};
  return Object.fromEntries(AUTO_MODE_LISTS.map((list) => [list, (Array.isArray(value[list]) ? value[list] : [])
    .map((rule) => String(rule ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, MAX_AUTO_MODE_RULE_CHARS))
    .filter((rule) => rule && rule !== AUTO_MODE_DEFAULTS)
    .slice(0, MAX_AUTO_MODE_RULES)]));
}

// Always sent: without any environment line, Claude Code 2.1 offers "Teach auto mode about your environment?" after its
// first answer, and that dialog takes the next message Noyau types into the terminal.
export const NOYAU_AUTO_MODE_ENVIRONMENT = "Claude Code runs here as an agent of Noyau, in a tmux session on its owner's machine; the owner gives its instructions through Noyau.";

/** The `autoMode` block of Claude's settings: Noyau's environment line, then the project's own rules. */
export function claudeAutoModeSettings(input) {
  const rules = autoModeRules(input);
  rules.environment = [NOYAU_AUTO_MODE_ENVIRONMENT, ...rules.environment].slice(0, MAX_AUTO_MODE_RULES + 1);
  const names = { environment: "environment", allow: "allow", softDeny: "soft_deny", hardDeny: "hard_deny" };
  return Object.fromEntries(AUTO_MODE_LISTS.filter((list) => rules[list].length).map((list) => [names[list], [AUTO_MODE_DEFAULTS, ...rules[list]]]));
}

export function finishRules(input) {
  const value = input && typeof input === "object" ? input : {};
  const commands = (Array.isArray(value.commands) ? value.commands : [])
    .map((command) => String(command ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, MAX_FINISH_COMMAND_CHARS))
    .filter(Boolean)
    .slice(0, MAX_FINISH_COMMANDS);
  return { tests: value.tests === true, build: value.build === true, version: value.version === true, commands };
}

export function hasFinishRules(rules) {
  const clean = finishRules(rules);
  return clean.tests || clean.build || clean.version || clean.commands.length > 0;
}
