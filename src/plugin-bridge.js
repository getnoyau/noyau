// SPDX-License-Identifier: AGPL-3.0-only
// Checks behind the postMessage bridge of plugin frame pages (plugin-views.jsx). Kept free of React so tests can load it.
const plain = (text, ...values) => text.replace(/\{(\d+)\}/g, (match, index) => values[index] ?? "");

// Core views a frame page may open (noyau:navigate); a plugin may also open its own views.
export const NAVIGABLE = ["dashboard", "projects", "todos", "notes", "settings"];

export const CORE_CALLS = {
  "todos.list": "todos:read",
  "todos.create": "todos:write",
  "todos.update": "todos:write",
  "projects.list": "projects:read",
};

const TODO_FIELDS = ["text", "status", "dueDate", "completed", "priority", "folderId", "projectId", "assignee"];
const pick = (input, keys) => Object.fromEntries(keys.filter((key) => input?.[key] !== undefined).map((key) => [key, input[key]]));
const granted = (plugin, permission) => (plugin?.permissions || []).includes(permission);

// noyau:core : core data read and written on the plugin's behalf, checked against granted permissions; goes through
// api(), so the device copy answers while offline and writes are queued.
export async function coreBridge(plugin, data, api, tr = plain) {
  const op = String(data?.op || "");
  const permission = CORE_CALLS[op];
  if (!permission) throw new Error(tr("Appel Noyau inconnu."));
  if (!granted(plugin, permission)) throw new Error(tr("Permission {0} non accordée.", permission));
  const args = data.args && typeof data.args === "object" ? data.args : {};
  if (op === "todos.list") {
    const view = await api("/api/todos");
    return { todos: view?.todos || [], folders: view?.folders || [], offline: Boolean(view?.offline) };
  }
  if (op === "todos.create") {
    const reply = await api("/api/todos", { method: "POST", body: JSON.stringify(pick(args, TODO_FIELDS)) });
    return { todo: reply?.todo || null, queued: Boolean(reply?.offlineQueued) };
  }
  if (op === "todos.update") {
    const id = String(args.id || "");
    if (!id) throw new Error(tr("Identifiant manquant."));
    const reply = await api(`/api/todos/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(pick(args, TODO_FIELDS.filter((key) => key !== "folderId" && key !== "projectId"))) });
    return { todo: reply?.todo || null, queued: Boolean(reply?.offlineQueued) };
  }
  const reply = await api("/api/projects");
  const projects = Array.isArray(reply) ? reply : reply?.projects || [];
  return { projects: projects.map(({ id, name, color, icon }) => ({ id, name, color: color || null, icon: icon || null })) };
}

// noyau:request : the plugin's own routes only (/api/plugins/<id>/routes/…), on behalf of the signed-in account.
export function pluginRequestPath(pluginId, data, tr = plain) {
  const path = String(data?.path || "/");
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\") || path.split(/[/?#]/).some((part) => part === ".." || /%2e%2e|%2f/i.test(part)) || path.length > 500) throw new Error(tr("Chemin invalide."));
  const method = String(data?.method || "GET").toUpperCase();
  if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) throw new Error(tr("Méthode invalide."));
  return { path: `/api/plugins/${encodeURIComponent(pluginId)}/routes${path}`, method };
}

export function downloadName(value, fallback) {
  const name = String(value || "").replace(/[^A-Za-z0-9._ -]/g, "").replace(/^[.\s]+/, "").trim().slice(0, 80);
  return name || `${fallback}.txt`;
}

export function navigationTarget(pluginId, data, tr = plain) {
  const view = String(data?.view || "");
  const own = /^plugin:([a-z0-9-]+)\/[a-z0-9-]+$/.exec(view)?.[1] === pluginId;
  if (!NAVIGABLE.includes(view) && !own) throw new Error(tr("Écran inconnu."));
  return view;
}

// noyau:share : any plugin granted « sharing » may open the core share dialog; it only gets back the setting chosen.
export function shareRequest(plugin, data, tr = plain) {
  if (!granted(plugin, "sharing")) throw new Error(tr("Permission {0} non accordée.", "sharing"));
  const sharing = data?.sharing && typeof data.sharing === "object" && !Array.isArray(data.sharing) ? data.sharing : { mode: "private" };
  return { title: String(data?.title || plugin.name || plugin.id).slice(0, 120), kindLabel: String(data?.kindLabel || plugin.name || plugin.id).slice(0, 60), sharing };
}
