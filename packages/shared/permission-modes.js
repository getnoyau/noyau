// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Four permission modes, from the most cautious to the freest. "full" is still carried by the legacy yolo flag.
export const PERMISSION_MODES = ["supervised", "accept-edits", "auto", "full"];

const NATIVE = {
  claude: { supervised: ["--permission-mode", "manual"], "accept-edits": ["--permission-mode", "acceptEdits"], auto: ["--permission-mode", "auto"] },
  // Read-only: every write and every command goes through a request.
  codex: { supervised: ["-s", "read-only", "-a", "on-request"], "accept-edits": ["-s", "workspace-write", "-a", "on-request"], auto: ["--approve-for-me"] },
  antigravity: { supervised: [], "accept-edits": ["--mode", "accept-edits"], auto: ["--mode", "auto"] },
};
NATIVE["claude-design"] = NATIVE.claude;

export function validPermissionMode(mode) {
  return PERMISSION_MODES.includes(mode) ? mode : null;
}

// Sessions predating the modes only have yolo: true = full access, false = supervised.
export function permissionModeOf(entry = {}) {
  return validPermissionMode(entry?.permissionMode) || (entry?.yolo ? "full" : "supervised");
}

// Modes an engine can apply; other engines only have supervised and, if they accept it, full access.
export function supportedPermissionModes(assistant, { yolo = true } = {}) {
  if (NATIVE[assistant]) return [...PERMISSION_MODES];
  return yolo ? ["supervised", "full"] : ["supervised"];
}

// Mode actually applied: a mode unknown to the engine falls back to supervised, never to a more permissive one.
export function effectivePermissionMode(assistant, mode, options) {
  const wanted = validPermissionMode(mode) || "supervised";
  return supportedPermissionModes(assistant, options).includes(wanted) ? wanted : "supervised";
}

// Launch arguments of modes other than "full" (which goes through the existing yolo flags).
export function permissionArgs(assistant, mode) {
  if (mode === "full") return [];
  return [...(NATIVE[assistant]?.[mode] || [])];
}

export const defaultsToAuto = (assistant) => assistant === "claude" || assistant === "claude-design";

// Mode of a new session: explicit choice, otherwise legacy yolo boolean, otherwise project default, otherwise full access.
/** @param {{ permissionMode?: string, yolo?: boolean, projectDefault?: string, assistant?: string, fallback?: string }} [input] */
export function resolvePermissionMode({ permissionMode, yolo, projectDefault, assistant, fallback = "full" } = {}) {
  return validPermissionMode(permissionMode)
    || (typeof yolo === "boolean" ? (yolo ? "full" : "supervised") : null)
    || validPermissionMode(projectDefault)
    || (defaultsToAuto(assistant) ? "auto" : fallback);
}
