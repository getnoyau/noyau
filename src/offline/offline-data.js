// SPDX-License-Identifier: AGPL-3.0-only
// Résumés de l'accueil hors ligne, calculés uniquement à partir de ce qui est déjà enregistré sur l'appareil.
// Pas de i18n ici : les libellés sont formés dans offline-home.jsx.

const dayOf = (value) => String(value || "").slice(0, 10);

// Notes récentes : titre et court extrait seulement, jamais le corps complet.
export function notesSnapshot(value, limit = 5) {
  if (!Array.isArray(value?.notes)) return null;
  return value.notes
    .filter((note) => note && !note.trashedAt)
    .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")))
    .slice(0, limit)
    .map(({ id, title, snippet, updatedAt }) => ({ id, title: String(title || ""), snippet: String(snippet || "").slice(0, 90), updatedAt }));
}

export function todosSummary(value, today) {
  if (!Array.isArray(value?.todos)) return null;
  const open = value.todos.filter((todo) => todo && todo.status !== "done" && !todo.deletedAt);
  return { open: open.length, today: open.filter((todo) => todo.dueDate && dayOf(todo.dueDate) <= today).length };
}

// Copy kept by the former built-in Courses page: its unsent edits stay listed until legacy-groceries.js sends them.
export const groceriesStorageKey = (storageId) => `noyau:groceries:${storageId || "local"}`;

const QUEUE_KINDS = [
  [/^\/api\/todos/, "todo"],
];
const OP_KINDS = { todos: "todo", notes: "note", plugins: "plugin" };

// File d'attente : mutations différées (tâches, notes, plugins) et opérations Courses pas encore envoyées.
export function pendingChanges(queue = [], groceryOps = []) {
  const items = [];
  for (const item of Array.isArray(queue) ? queue : []) {
    // Opération du moteur hors ligne (collection + type) ou ancienne mutation HTTP (chemin + méthode).
    if (item?.collection) { items.push({ id: item.id, kind: OP_KINDS[item.collection] || "other", action: item.type === "raw" ? String(item.method || "POST").toUpperCase() : item.type === "record" ? "action" : item.type === "subscription" ? "update" : item.type, at: item.at || null, title: item.title || "" }); continue; }
    const kind = QUEUE_KINDS.find(([pattern]) => pattern.test(String(item?.path || "")))?.[1] || "other";
    items.push({ id: item.id || `${item.path}-${item.timestamp}`, kind, action: String(item.method || "POST").toUpperCase(), at: item.timestamp || null });
  }
  for (const operation of Array.isArray(groceryOps) ? groceryOps : []) items.push({ id: operation?.id || `grocery-${items.length}`, kind: "groceries", action: String(operation?.type || ""), at: null });
  return items.sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));
}

export function latestSync(times = []) {
  const values = times.map((value) => (typeof value === "number" ? value : Date.parse(value || ""))).filter(Number.isFinite);
  return values.length ? Math.max(...values) : null;
}
