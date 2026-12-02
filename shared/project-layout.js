// SPDX-License-Identifier: AGPL-3.0-only
// Disposition d'un projet propre à chaque profil: ordre des onglets, dont des modules ajoutés comme onglets à part entière.
export const PROJECT_TABS = ["overview", "agents", "modules", "planning", "budget", "files", "vault", "chat"];
// Sections facultatives : visibles si le projet s'en sert, sauf choix explicite du profil (ajoutée ou masquée).
export const OPTIONAL_TABS = ["modules", "planning", "budget"];
const MAX_MODULE_TABS = 30;
const PREFIX = "module:";

export const moduleTab = (moduleId) => `${PREFIX}${moduleId}`;
export const tabModuleId = (tab) => (typeof tab === "string" && tab.startsWith(PREFIX) ? tab.slice(PREFIX.length) : null);

export function normalizeProjectLayout(input) {
  const order = [];
  let modules = 0;
  const push = (raw) => {
    const id = String(raw || "").slice(0, 170);
    if (order.includes(id)) return;
    if (PROJECT_TABS.includes(id)) order.push(id);
    else if (tabModuleId(id) && modules < MAX_MODULE_TABS) { modules += 1; order.push(id); }
  };
  for (const id of Array.isArray(input?.order) ? input.order : []) push(id);
  // Ancien format (modules épinglés dans une fenêtre): chaque module devient un onglet juste après elle.
  for (const [tab, ids] of Object.entries(input?.pins || {})) {
    if (!Array.isArray(ids)) continue;
    for (const id of ids.slice().reverse()) {
      const entry = moduleTab(id);
      if (order.includes(entry) || modules >= MAX_MODULE_TABS || !id) continue;
      const at = order.indexOf(tab);
      order.splice(at < 0 ? order.length : at + 1, 0, entry);
      modules += 1;
    }
  }
  for (const id of PROJECT_TABS) if (!order.includes(id)) order.push(id);
  const sections = {};
  for (const id of OPTIONAL_TABS) if (typeof input?.sections?.[id] === "boolean") sections[id] = input.sections[id];
  return { order, sections };
}

export function tabShown(layout, tab, used = false) {
  if (!OPTIONAL_TABS.includes(tab)) return true;
  const choice = layout?.sections?.[tab];
  return typeof choice === "boolean" ? choice : Boolean(used);
}

export function setTabShown(layout, tab, on) {
  return normalizeProjectLayout({ ...layout, sections: { ...(layout?.sections || {}), [tab]: Boolean(on) } });
}

export function hasModuleTab(layout, moduleId) {
  return Boolean(layout?.order?.includes(moduleTab(moduleId)));
}

export function toggleModuleTab(layout, moduleId, on) {
  const next = normalizeProjectLayout(layout);
  const entry = moduleTab(moduleId);
  const order = next.order.filter((id) => id !== entry);
  if (on) order.push(entry);
  return normalizeProjectLayout({ ...next, order });
}

export function moveItem(list, item, delta) {
  const index = list.indexOf(item);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= list.length) return list;
  const copy = [...list];
  copy.splice(index, 1);
  copy.splice(target, 0, item);
  return copy;
}

// Applies a new order of the visible tabs to the stored order: hidden entries (deleted modules) keep their slots.
export function reorderVisible(full, visibleOrder) {
  const visible = new Set(visibleOrder);
  const queue = [...visibleOrder];
  return full.map((tab) => (visible.has(tab) ? queue.shift() : tab));
}
