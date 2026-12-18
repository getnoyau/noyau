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

// Projects without the setting are new ones (existing projects were migrated to "allow"); no project = nothing to ask.
export function projectSecretMode(project) {
  if (!project) return "allow";
  return SECRET_MODES.includes(project.agentSecrets) ? project.agentSecrets : "ask";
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
