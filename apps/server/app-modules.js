// SPDX-License-Identifier: AGPL-3.0-only
// Optional UI modules (.data/features.json, NOYAU_DISABLED_MODULES / NOYAU_ENABLED_MODULES or Settings).
const APP_MODULES = ["projects", "todos", "notes", "calendar", "groceries", "budget"];
// A new installation shows only the essentials; the rest is enabled in Settings > Modules.
const DEFAULT_OFF = ["calendar", "groceries", "budget"];

const list = (value) => new Set(String(value || "").split(",").map((item) => item.trim()).filter(Boolean));

export function defaultModules(disabledEnv = process.env.NOYAU_DISABLED_MODULES || "", enabledEnv = process.env.NOYAU_ENABLED_MODULES || "") {
  const disabled = list(disabledEnv), enabled = list(enabledEnv);
  return Object.fromEntries(APP_MODULES.map((id) => [id, enabled.has(id) || (!disabled.has(id) && !DEFAULT_OFF.includes(id))]));
}

export function resolveModules(stored, defaults = defaultModules()) {
  return Object.fromEntries(APP_MODULES.map((id) => [id, typeof stored?.[id] === "boolean" ? stored[id] : defaults[id]]));
}

export function sanitizeModules(input, current) {
  const next = { ...current };
  for (const id of APP_MODULES) if (typeof input?.[id] === "boolean") next[id] = input[id];
  return next;
}

// Existing installation with no saved choice: freeze everything it already showed (all enabled), unless explicitly disabled by variable.
export function migratedModules(stored, existingInstall, disabledEnv = process.env.NOYAU_DISABLED_MODULES || "") {
  if (stored) return null;
  if (!existingInstall) return resolveModules(null);
  const disabled = list(disabledEnv);
  return Object.fromEntries(APP_MODULES.map((id) => [id, !disabled.has(id)]));
}

// Projects, Tasks, Notes: an admin can restrict them to administrators ("admins"); by default everyone ("members").
const ROLE_MODULES = ["projects", "todos", "notes"];
export function sanitizeModuleRoles(input, current = {}) {
  const next = { ...current };
  for (const id of ROLE_MODULES) if (["admins", "members"].includes(input?.[id])) next[id] = input[id];
  for (const id of Object.keys(next)) if (!ROLE_MODULES.includes(id) || next[id] === "members") delete next[id];
  return next;
}
export function applyModuleRoles(modules, roles = {}, admin = false) {
  if (admin) return modules;
  const next = { ...modules };
  for (const id of ROLE_MODULES) if (roles?.[id] === "admins") next[id] = false;
  return next;
}
