// SPDX-License-Identifier: AGPL-3.0-only
// Modules optionnels de l'interface (.data/features.json, NOYAU_DISABLED_MODULES / NOYAU_ENABLED_MODULES ou Reglages).
export const APP_MODULES = ["projects", "todos", "notes", "calendar", "groceries", "budget"];
// Une nouvelle installation n'affiche que l'essentiel ; le reste s'active dans Reglages > Modules.
export const DEFAULT_OFF = ["calendar", "groceries", "budget"];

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

// Installation existante sans choix enregistré : on fige tout ce qu'elle affichait déjà (tout actif), sauf coupure explicite par variable.
export function migratedModules(stored, existingInstall, disabledEnv = process.env.NOYAU_DISABLED_MODULES || "") {
  if (stored) return null;
  if (!existingInstall) return resolveModules(null);
  const disabled = list(disabledEnv);
  return Object.fromEntries(APP_MODULES.map((id) => [id, !disabled.has(id)]));
}

// Projets, Tâches, Notes : un admin peut les réserver aux administrateurs (« admins ») ; par défaut tout le monde (« members »).
export const ROLE_MODULES = ["projects", "todos", "notes"];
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
