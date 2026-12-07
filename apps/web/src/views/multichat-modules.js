// SPDX-License-Identifier: AGPL-3.0-only
// Modules a Multichat slot can hold besides an agent, kept free of React for unit tests.
// module: the optional workspace module (Settings > Modules) that must be on; technical: developer profile only.
export const MULTICHAT_MODULES = [
  { kind: "notes", icon: "note", label: "common.notes", module: "notes" },
  { kind: "calendar", icon: "calendar", label: "multichat.moduleCalendar", module: "todos" },
  { kind: "board", icon: "board", label: "common.tasks", module: "todos" },
  { kind: "files", icon: "folder", label: "multichat.moduleFiles", module: "projects" },
  { kind: "browser", icon: "globe", label: "multichat.moduleBrowser" },
  { kind: "terminal", icon: "terminal", label: "multichat.moduleTerminal", technical: true },
];

// Plugin pages (kind "builtin" stays with the host) offered as one module each.
export function pluginModules(plugins = []) {
  return plugins.flatMap((plugin) => (plugin.views || [])
    .filter((view) => view.kind !== "builtin")
    .map((view) => ({ kind: "plugin", view: `plugin:${plugin.id}/${view.id}`, icon: "grid", title: view.title || plugin.name })));
}

export function availableModules({ modules = {}, technical = true, plugins = [] } = {}) {
  const builtin = MULTICHAT_MODULES.filter((item) => (!item.module || modules[item.module] !== false) && (!item.technical || technical));
  return [...builtin, ...pluginModules(plugins)];
}

// Slot item placed when a module is picked: only its kind and, for a plugin, the page.
export const moduleItem = (entry) => (entry.kind === "plugin" ? { kind: "plugin", view: entry.view } : { kind: entry.kind });
