// SPDX-License-Identifier: AGPL-3.0-only
// Pure catalog logic for the plugin manager: type chips, trust level, search, filters and sort.

// Type chips come from manifest.contributes counts, in display order.
const TYPE_KEYS = [
  ["view", ["views", "panels"]],
  ["widget", ["widgets"]],
  ["command", ["commands", "slashCommands"]],
  ["tool", ["tools"]],
  ["agent", ["agents"]],
  ["background", ["schedules"]],
  ["offline", ["offline"]],
  ["theme", ["themes"]],
];
export const PLUGIN_TYPES = TYPE_KEYS.map(([type]) => type);

export function pluginTypes(contributes) {
  if (!contributes) return [];
  return TYPE_KEYS.filter(([, keys]) => keys.some((key) => Number(contributes[key]) > 0)).map(([type]) => type);
}

// "builtin" ships with Noyau, "signed" came from the Ed25519-signed registry, anything else is unverified.
export function trustOf(plugin) {
  if (plugin.kind === "bundled") return "builtin";
  if (plugin.signed || plugin.source?.kind === "registry") return "signed";
  return "unverified";
}

// Installed plugins enriched with the registry release that would update them.
export function withUpdates(installed, registry) {
  const releases = new Map((registry || []).map((entry) => [entry.id, entry]));
  return installed.map((plugin) => {
    const release = releases.get(plugin.id);
    return plugin.kind !== "bundled" && release?.update && release.compatible && release.installed === plugin.version ? { ...plugin, update: release.version, versions: release.versions } : { ...plugin, versions: release?.versions || [] };
  });
}

// What the install dialog needs to replace this installed plugin by its waiting version.
export const updateEntry = (plugin) => ({ ...plugin, installed: plugin.version, version: plugin.update });

const searchable = (plugin) => [plugin.name, plugin.id, plugin.description, ...(plugin.categories || [])].join(" ").toLowerCase();

export function filterPlugins(plugins, { query = "", type = "all" } = {}) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return plugins.filter((plugin) => (type === "all" || plugin.types.includes(type) || (plugin.categories || []).includes(type)) && words.every((word) => searchable(plugin).includes(word)));
}

const time = (value) => (value ? Date.parse(value) || 0 : 0);
const SORTS = {
  name: (a, b) => a.name.localeCompare(b.name),
  recent: (a, b) => time(b.updatedAt || b.publishedAt) - time(a.updatedAt || a.publishedAt) || a.name.localeCompare(b.name),
  enabled: (a, b) => Number(Boolean(b.enabled)) - Number(Boolean(a.enabled)) || a.name.localeCompare(b.name),
};
export const sortPlugins = (plugins, sort = "name") => [...plugins].sort(SORTS[sort] || SORTS.name);

// Filter pills offered: only the types (or registry categories) that at least one plugin has.
export function availableFilters(plugins, key = "types") {
  const seen = new Set(plugins.flatMap((plugin) => plugin[key] || []));
  return key === "types" ? PLUGIN_TYPES.filter((type) => seen.has(type)) : [...seen].sort();
}
