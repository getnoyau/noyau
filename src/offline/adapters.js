// SPDX-License-Identifier: AGPL-3.0-only
// Adaptateurs du moteur hors ligne : comment une requête devient une opération, comment l'état local
// l'intègre, comment elle est rejouée et ce qui devient conflit. Jamais de perte : en cas de doute,
// la version locale est gardée (copie de note, conflit à régler) et le serveur n'est pas écrasé.
import { equalValue, isLocalId, newLocalId, threeWay } from "./sync-engine.js";
import { mergeSet, mergeText } from "./text-merge.js";

const json = (body) => (typeof body === "string" ? (() => { try { return JSON.parse(body); } catch { return {}; } })() : body || {});
const retryable = (status) => status === 401 || status === 408 || status === 425 || status === 429 || status >= 500;
const dayOf = (value) => String(value || "").slice(0, 10);
const DATE = /^\d{4}-\d{2}-\d{2}/;

// ---------- Requêtes brutes (dossiers, colonnes, commentaires, abonnements) ----------

async function replayRaw(op, ctx) {
  const response = await ctx.request(op.path, { method: op.method, body: op.body });
  if (response.ok) { ctx.invalidate?.(op.collection); return "done"; }
  if (retryable(response.status)) return "retry";
  return { conflict: { kind: "rejected", status: response.status, message: response.body?.error || "" } };
}

// ---------- Tâches ----------

const TODO_FIELDS = ["text", "status", "priority", "completed", "dueDate", "shared", "assignee", "projectId", "folderId", "comments"];
const pickTodo = (todo, fields = TODO_FIELDS) => Object.fromEntries(fields.filter((field) => todo && field in todo).map((field) => [field, todo[field]]));
const doneFlags = (changes, at) => {
  const next = { ...changes };
  if (changes.status !== undefined) { next.completed = changes.status === "done"; next.completedAt = changes.status === "done" ? at : null; }
  else if (changes.completed !== undefined) { next.status = changes.completed ? "done" : "todo"; next.completedAt = changes.completed ? at : null; }
  // The server drops the « looks done » proposal once the task is done.
  if (next.completed) next.proposal = null;
  return next;
};

export function applyTodoOps(view, ops = []) {
  const base = view && !Array.isArray(view) ? view : { todos: Array.isArray(view) ? view : [] };
  let todos = (base.todos || []).slice();
  for (const op of ops) {
    if (op.collection !== "todos") continue;
    if (op.type === "create") {
      const data = doneFlags(op.data || {}, op.at);
      todos = [{ id: op.target, status: "todo", completed: false, completedAt: null, priority: "medium", createdAt: op.at, comments: [], unread: 0, ...data, folderId: data.folderId || "root", pendingSync: true }, ...todos];
    } else if (op.type === "update") {
      todos = todos.map((todo) => (todo.id === op.target ? { ...todo, ...doneFlags(op.data || {}, op.at), pendingSync: true } : todo));
    } else if (op.type === "delete") {
      todos = todos.filter((todo) => todo.id !== op.target);
    } else if (op.type === "move") {
      const index = todos.findIndex((todo) => todo.id === op.target);
      if (index < 0) continue;
      const [item] = todos.splice(index, 1);
      if (op.data?.beforeId !== undefined) {
        const before = op.data.beforeId ? todos.findIndex((todo) => todo.id === op.data.beforeId) : -1;
        todos.splice(before < 0 ? todos.length : before, 0, item);
      } else {
        const same = (todo) => todo.folderId === item.folderId && todo.status === item.status;
        let target = index;
        if (op.data?.direction === "up") { for (let i = index - 1; i >= 0; i -= 1) if (same(todos[i])) { target = i; break; } }
        else for (let i = index; i < todos.length; i += 1) if (same(todos[i])) { target = i + 1; break; }
        todos.splice(target, 0, item);
      }
    }
  }
  return { ...base, todos };
}

// Requête de l'interface → opération typée (sinon brute, rejouée telle quelle).
export function todoOperation(path, method, body, { view, serverView } = {}) {
  const data = json(body);
  const find = (list, id) => (list?.todos || []).find((todo) => todo.id === id);
  if (path === "/api/todos" && method === "POST") return { collection: "todos", type: "create", target: newLocalId(), data, title: data.text || "" };
  let match = /^\/api\/todos\/([^/?]+)$/.exec(path);
  const reserved = ["raw", "triage", "seen", "settings", "folders", "columns", "suggest-emoji"];
  if (match && !reserved.includes(decodeURIComponent(match[1]))) {
    const id = decodeURIComponent(match[1]);
    const current = find(view, id);
    if (method === "PATCH") {
      const changes = pickTodo(data);
      if (data.claim !== undefined || data.takenBy !== undefined) return null;
      // Base = valeur serveur connue avant la première modification locale (pas la vue déjà modifiée).
      const server = find(serverView, id);
      return { collection: "todos", type: "update", target: id, data: changes, base: server ? pickTodo(server, Object.keys(changes)) : {}, title: current?.text || server?.text || "" };
    }
    if (method === "DELETE") { const server = find(serverView, id); return { collection: "todos", type: "delete", target: id, base: server ? pickTodo(server) : null, title: current?.text || "" }; }
  }
  match = /^\/api\/todos\/([^/?]+)\/move$/.exec(path);
  if (match && method === "POST") { const id = decodeURIComponent(match[1]); return { collection: "todos", type: "move", target: id, data, title: find(view, id)?.text || "" }; }
  return null;
}

async function todoList(ctx) {
  return ctx.cached("todos", async () => {
    const response = await ctx.request("/api/todos", { method: "GET" });
    if (!response.ok) throw Object.assign(new Error(response.body?.error || `HTTP ${response.status}`), { status: response.status, retry: retryable(response.status) });
    return response.body;
  });
}

export const todosAdapter = {
  coalesce(previous, next) {
    if (previous.target !== next.target) return null;
    if (previous.type === "update" && next.type === "update") return { ...previous, data: { ...previous.data, ...next.data }, base: { ...next.base, ...previous.base }, title: next.title || previous.title };
    if (previous.type === "create" && next.type === "update") return { ...previous, data: { ...previous.data, ...next.data }, title: next.data.text || previous.title };
    return null;
  },
  async replay(op, ctx) {
    if (op.type === "raw") return replayRaw(op, ctx);
    if (op.type === "create") {
      const data = { ...op.data };
      for (const key of ["folderId", "projectId"]) if (data[key]) data[key] = ctx.realId(data[key]);
      const response = await ctx.request("/api/todos", { method: "POST", body: JSON.stringify(data) });
      if (response.ok) { ctx.mapId(op.target, response.body?.todo?.id); ctx.invalidate("todos"); return "done"; }
      if (retryable(response.status)) return "retry";
      return { conflict: { kind: "rejected", status: response.status, message: response.body?.error || "" } };
    }
    const id = ctx.realId(op.target);
    if (isLocalId(id)) return { conflict: { kind: "rejected", message: "creation-failed" } };
    const list = await todoList(ctx);
    const server = (list.todos || []).find((todo) => todo.id === id);
    if (op.type === "move") {
      if (!server) return "done";
      const body = { ...op.data, ...(op.data?.beforeId ? { beforeId: ctx.realId(op.data.beforeId) } : {}) };
      const response = await ctx.request(`/api/todos/${encodeURIComponent(id)}/move`, { method: "POST", body: JSON.stringify(body) });
      if (retryable(response.status)) return "retry";
      ctx.invalidate("todos");
      return "done";
    }
    if (op.type === "delete") {
      if (!server) return "done";
      const changed = op.base && Object.keys(op.base).some((field) => field !== "comments" && !equalValue(op.base[field], server[field]));
      if (changed) return { conflict: { kind: "remote-edit", server: pickTodo(server), message: "edited-elsewhere" } };
      const response = await ctx.request(`/api/todos/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (response.ok || response.status === 404) { ctx.invalidate("todos"); return "done"; }
      return retryable(response.status) ? "retry" : { conflict: { kind: "rejected", status: response.status, message: response.body?.error || "" } };
    }
    // update
    if (!server) return { conflict: { kind: "deleted-remote", server: null } };
    const { apply, clash } = threeWay(op.base || {}, server, op.data || {});
    if (Object.keys(apply).length) {
      const response = await ctx.request(`/api/todos/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(apply) });
      if (response.status === 404) return { conflict: { kind: "deleted-remote", server: null } };
      if (!response.ok) return retryable(response.status) ? "retry" : { conflict: { kind: "rejected", status: response.status, message: response.body?.error || "" } };
      ctx.invalidate("todos");
    }
    if (Object.keys(clash).length) return { conflict: { kind: "edit", fields: clash, server: { ...pickTodo(server), folderId: server.folderId ?? null, projectId: server.projectId ?? null } } };
    return "done";
  },
  async resolve(conflict, _choice, ctx) {
    const op = conflict.local;
    if (op.type === "raw") { const response = await ctx.request(op.path, { method: op.method, body: op.body }); if (!response.ok) throw new Error(response.body?.error || `HTTP ${response.status}`); return; }
    const id = ctx.realId(op.target);
    let response;
    if (conflict.kind === "edit") response = await ctx.request(`/api/todos/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(Object.fromEntries(Object.entries(conflict.fields || {}).map(([field, value]) => [field, value.mine]))) });
    else if (conflict.kind === "remote-edit") response = await ctx.request(`/api/todos/${encodeURIComponent(id)}`, { method: "DELETE" });
    else response = await ctx.request("/api/todos", { method: "POST", body: JSON.stringify({ text: op.title || op.data?.text || "", ...(op.base || {}), ...(op.data || {}) }) });
    if (!response.ok && response.status !== 404) throw new Error(response.body?.error || `HTTP ${response.status}`);
  },
  // Les deux : la tâche du serveur reste telle quelle, ma version devient une tâche à côté.
  async keepBoth(conflict, _choice, ctx) {
    const op = conflict.local;
    if (conflict.kind !== "edit") return;
    const mine = Object.fromEntries(Object.entries(conflict.fields || {}).map(([field, value]) => [field, value.mine]));
    const server = conflict.server || {};
    const text = mine.text ?? server.text ?? op.title ?? "";
    const response = await ctx.request("/api/todos", { method: "POST", body: JSON.stringify({ text, folderId: server.folderId ?? null, projectId: server.projectId ?? null, priority: mine.priority ?? server.priority ?? "medium" }) });
    if (!response.ok) throw new Error(response.body?.error || `HTTP ${response.status}`);
    const created = response.body?.todo?.id;
    const rest = Object.fromEntries(Object.entries(mine).filter(([field]) => !["text", "priority"].includes(field)));
    if (created && Object.keys(rest).length) await ctx.request(`/api/todos/${encodeURIComponent(created)}`, { method: "PATCH", body: JSON.stringify(rest) });
  },
};

// Choix proposés à l'écran pour un conflit : jamais de choix qui efface sans qu'on l'ait demandé.
export function conflictChoices(conflict) {
  const kind = conflict?.kind;
  if (kind === "rejected") return ["mine", "theirs"];
  if (conflict?.collection === "todos") return kind === "edit" ? ["mine", "theirs", "both"] : ["mine", "theirs"];
  if (conflict?.collection === "notes") return kind === "note-copy" ? ["mine", "theirs", "both"] : conflict.copyId ? ["both", "theirs"] : ["theirs"];
  if (conflict?.collection === "calendar" && kind === "deleted-remote") return ["theirs"];
  return ["mine", "theirs"];
}

// ---------- Calendrier (évènements dérivés des tâches + abonnements iCal en lecture) ----------

// Abonnements du calendrier : une modification garde la version de base de ses champs, pour une fusion par champ.
const SUB_FIELDS = ["name", "color", "enabled"];
export function calendarOperation(path, method, body, snapshot) {
  const match = /^\/api\/calendar\/subscriptions\/([^/?]+)$/.exec(path);
  if (!match || method !== "PATCH") return null;
  const id = decodeURIComponent(match[1]);
  const data = json(body);
  const known = (snapshot?.subscriptions || []).find((item) => item.id === id);
  const fields = Object.keys(data);
  if (!known || !fields.length || fields.some((field) => !SUB_FIELDS.includes(field))) return null;
  return { collection: "calendar", type: "subscription", target: id, data, base: Object.fromEntries(fields.map((field) => [field, known[field]])), title: known.name || "" };
}

export const calendarAdapter = {
  coalesce(previous, next) {
    if (previous.type !== "subscription" || next.type !== "subscription" || previous.target !== next.target) return null;
    return { ...previous, data: { ...previous.data, ...next.data }, base: { ...next.base, ...previous.base } };
  },
  async replay(op, ctx) {
    if (op.type !== "subscription") return replayRaw(op, ctx);
    const list = await ctx.request("/api/calendar/subscriptions", { method: "GET" });
    if (!list.ok) return retryable(list.status) ? "retry" : { conflict: { kind: "rejected", status: list.status, message: list.body?.error || "" } };
    const server = (list.body?.subscriptions || []).find((item) => item.id === op.target);
    if (!server) return { conflict: { kind: "deleted-remote", server: null } };
    const { apply, clash } = threeWay(op.base || {}, server, op.data || {});
    if (Object.keys(apply).length) {
      const response = await ctx.request(`/api/calendar/subscriptions/${encodeURIComponent(op.target)}`, { method: "PATCH", body: JSON.stringify(apply) });
      if (response.status === 404) return { conflict: { kind: "deleted-remote", server: null } };
      if (!response.ok) return retryable(response.status) ? "retry" : { conflict: { kind: "rejected", status: response.status, message: response.body?.error || "" } };
    }
    ctx.invalidate?.("calendar");
    if (Object.keys(clash).length) return { conflict: { kind: "edit", fields: clash, server: pickTodo(server, SUB_FIELDS) } };
    return "done";
  },
  async resolve(conflict, _choice, ctx) {
    const op = conflict.local;
    if (op.type !== "subscription") return rawAdapter.resolve(conflict, _choice, ctx);
    if (conflict.kind === "deleted-remote") return;
    const response = await ctx.request(`/api/calendar/subscriptions/${encodeURIComponent(op.target)}`, { method: "PATCH", body: JSON.stringify(Object.fromEntries(Object.entries(conflict.fields || {}).map(([field, value]) => [field, value.mine]))) });
    if (!response.ok) throw new Error(response.body?.error || `HTTP ${response.status}`);
  },
};

export function calendarView(snapshot, todosView) {
  const todos = (todosView?.todos || []).filter((todo) => todo.dueDate && DATE.test(todo.dueDate)).map((todo) => ({
    uid: todo.id, title: todo.text, start: todo.dueDate, end: todo.dueDate, allDay: true, type: "todo",
    status: todo.status || (todo.completed ? "done" : "todo"), folderId: todo.folderId, commentsCount: todo.comments?.length || 0, unread: todo.unread || 0,
  }));
  return { events: snapshot?.events || [], subscriptions: snapshot?.subscriptions || [], todos, offline: true };
}

// ---------- Notes ----------

const NOTE_FIELDS = ["title", "body", "tags", "folder", "notebookId", "pinned"];
export const cleanTags = (value) => (Array.isArray(value) ? value : String(value || "").split(",")).map((tag) => String(tag).trim().replace(/^#/, "")).filter(Boolean).slice(0, 30);
const noteSnippet = (body) => String(body || "").replace(/```[\s\S]*?```/g, " ").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^\s*(#{1,6}|>|[-*+]\s+\[[ xX]\]|[-*+]|\d+\.)\s+/gm, "").replace(/[*_`~|]+/g, "").replace(/\s+/g, " ").trim().slice(0, 180);
const firstLine = (body) => String(body || "").split("\n").map((line) => line.replace(/^\s*(#{1,6}\s+|[-*+]\s+(\[[ xX]\]\s+)?|>\s*)/, "").trim()).find(Boolean)?.slice(0, 120) || "";
const titleOf = (title, body) => String(title || "").trim() || firstLine(body);

function noteChanges(data) {
  const changes = {};
  for (const field of NOTE_FIELDS) if (data[field] !== undefined) changes[field] = field === "tags" ? cleanTags(data[field]) : data[field];
  return changes;
}

// Toutes les notes connues de l'appareil, modifications locales comprises.
export function localNotes(engine, ops = engine.pending("notes")) {
  const notes = new Map();
  for (const name of engine.snapshotNames("note:")) { const note = engine.snapshot(name); if (note?.id) notes.set(note.id, note); }
  for (const op of ops) {
    if (op.type === "create") {
      const data = noteChanges(op.data || {});
      notes.set(op.target, { id: op.target, title: "", body: "", tags: [], folder: "", notebookId: null, pinned: false, access: "owner", createdAt: Date.parse(op.at), updatedAt: Date.parse(op.at), trashedAt: null, backlinks: [], links: {}, ...data, title: titleOf(data.title, data.body), localOnly: true, pendingSync: true, localEditedAt: Date.parse(op.at) });
    }
    else if (op.type === "update" && notes.has(op.target)) { const note = notes.get(op.target); const next = { ...note, ...noteChanges(op.data || {}), pendingSync: true, localEditedAt: Date.parse(op.at) }; if (op.data?.title !== undefined || op.data?.body !== undefined) next.title = titleOf(op.data?.title ?? note.title, next.body); notes.set(op.target, next); }
    else if (op.type === "trash" && notes.has(op.target)) notes.set(op.target, { ...notes.get(op.target), trashedAt: Date.parse(op.at), pendingSync: true });
  }
  return notes;
}

const fold = (value) => String(value || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function localNoteList(engine, query = "") {
  const params = new URLSearchParams(query);
  const meta = engine.snapshot("notes:meta") || {};
  const all = [...localNotes(engine).values()];
  const trash = params.get("trash") === "1";
  const live = all.filter((note) => Boolean(note.trashedAt) === trash);
  const terms = fold(params.get("q") || "").split(/\s+/).filter(Boolean);
  const notebook = params.get("notebook"), tag = params.get("tag"), folder = params.get("folder");
  const scoped = live.filter((note) => {
    if (notebook && note.notebookId !== notebook) return false;
    if (tag && !(note.tags || []).some((item) => fold(item) === fold(tag))) return false;
    if (folder && note.folder !== folder && !String(note.folder || "").startsWith(`${folder}/`)) return false;
    if (params.get("pinned") === "1" && !note.pinned) return false;
    if (terms.length) { const text = fold(`${note.title} ${note.body || note.snippet || ""} ${(note.tags || []).join(" ")}`); if (!terms.every((term) => text.includes(term))) return false; }
    return true;
  });
  scoped.sort((a, b) => (trash ? 0 : Number(b.pinned) - Number(a.pinned)) || (b.localEditedAt || b.updatedAt || 0) - (a.localEditedAt || a.updatedAt || 0));
  const tagCounts = new Map(); const folders = new Set();
  for (const note of live.filter((item) => !notebook || item.notebookId === notebook)) {
    for (const item of note.tags || []) tagCounts.set(item, (tagCounts.get(item) || 0) + 1);
    if (note.folder) { const parts = note.folder.split("/"); for (let i = 1; i <= parts.length; i += 1) folders.add(parts.slice(0, i).join("/")); }
  }
  return {
    notes: scoped.map(({ body, backlinks, ...note }) => ({ ...note, snippet: note.snippet && body === undefined ? note.snippet : noteSnippet(body) })),
    total: scoped.length,
    tags: [...tagCounts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    folders: [...folders].sort(),
    trashCount: all.filter((note) => note.trashedAt).length,
    notebooks: meta.notebooks || [],
    profileId: meta.profileId,
    offline: true,
  };
}

// Superpose les modifications locales en attente sur une réponse serveur (liste ou note).
export function overlayNoteList(engine, body, query = "") {
  if (!engine.hasPending("notes") || !Array.isArray(body?.notes)) return body;
  const local = localNoteList(engine, query);
  const touched = new Set(engine.pending("notes").map((op) => op.target));
  const byId = new Map(local.notes.map((note) => [note.id, note]));
  const notes = body.notes.filter((note) => !touched.has(note.id) || byId.has(note.id)).map((note) => (touched.has(note.id) ? { ...note, ...byId.get(note.id) } : note));
  for (const note of local.notes) if (note.localOnly && !notes.some((item) => item.id === note.id)) notes.unshift(note);
  return { ...body, notes, total: notes.length };
}

export function noteOperation(path, method, body, engine) {
  const data = json(body);
  if (path === "/api/notes" && method === "POST") return { collection: "notes", type: "create", target: newLocalId(), data: noteChanges(data), title: data.title || "" };
  const match = /^\/api\/notes\/([^/?]+)$/.exec(path);
  if (!match || ["notebooks", "offline"].includes(match[1])) return undefined;
  const id = decodeURIComponent(match[1]);
  const known = localNotes(engine).get(id);
  if (method === "PATCH") {
    if (data.sharing !== undefined) return undefined;
    const server = engine.snapshot(`note:${id}`);
    if (!known || (!server && !known.localOnly) || (server?.partial && data.body !== undefined)) return undefined;
    const changes = noteChanges(data);
    return { collection: "notes", type: "update", target: id, data: changes, base: server ? { updatedAt: server.updatedAt, ...Object.fromEntries(Object.keys(changes).map((field) => [field, server[field]])) } : null, title: changes.title ?? known.title ?? "" };
  }
  if (method === "DELETE" && !path.includes("purge")) return known ? { collection: "notes", type: "trash", target: id, title: known.title || "" } : undefined;
  return undefined;
}

export function storeNote(engine, note) {
  if (!note?.id || isLocalId(note.id)) return;
  engine.setSnapshot(`note:${note.id}`, { ...note, partial: false });
}

// Lot complet des notes lisibles (corps compris), pour les lire hors ligne.
export function storeNoteBundle(engine, bundle, at = Date.now()) {
  if (!Array.isArray(bundle?.notes)) return;
  for (const note of bundle.notes) storeNote(engine, note);
  if (Array.isArray(bundle.ids)) { const keep = new Set(bundle.ids); for (const name of engine.snapshotNames("note:")) if (!keep.has(name.slice(5))) engine.setSnapshot(name, undefined); }
  const meta = engine.snapshot("notes:meta") || {};
  engine.setSnapshot("notes:meta", { ...meta, notebooks: bundle.notebooks || meta.notebooks || [], profileId: bundle.profileId || meta.profileId, bundleAt: at, since: bundle.until || meta.since || 0 });
}

// Une liste serveur rafraîchit les métadonnées ; une note dont le corps manque est marquée partielle.
export function storeNoteList(engine, body) {
  if (!Array.isArray(body?.notes)) return;
  const meta = engine.snapshot("notes:meta") || {};
  engine.setSnapshot("notes:meta", { ...meta, notebooks: body.notebooks || meta.notebooks || [], profileId: body.profileId || meta.profileId });
  for (const note of body.notes) {
    const known = engine.snapshot(`note:${note.id}`);
    const { snippet, matchFile, ...fields } = note;
    if (!known) engine.setSnapshot(`note:${note.id}`, { ...note, partial: true });
    // Plus récente sur le serveur : le corps gardé est périmé, la note sera relue en entier.
    else if ((note.updatedAt || 0) > (known.updatedAt || 0)) engine.setSnapshot(`note:${note.id}`, { ...known, ...fields, body: known.body, partial: true });
    else if (!equalValue({ pinned: known.pinned, trashedAt: known.trashedAt, remindAt: known.remindAt }, { pinned: note.pinned, trashedAt: note.trashedAt, remindAt: note.remindAt })) engine.setSnapshot(`note:${note.id}`, { ...known, pinned: note.pinned, trashedAt: note.trashedAt, remindAt: note.remindAt });
  }
}

// Fusion d'une modification de note avec la version actuelle : champ par champ, texte du corps par passages
// (mergeText), étiquettes par ensemble. body.mine / body.server : corps fusionné, passages disputés pris de chaque côté.
export function mergeNote(op, current, prefer = "server") {
  const base = { ...(op.base || {}) }; delete base.updatedAt;
  const { apply, clash } = threeWay(base, current, op.data || {});
  let body = { clean: true, conflicts: [] };
  if (clash.body) {
    const server = mergeText(clash.body.base, clash.body.server, clash.body.mine, { prefer: "server" });
    const mine = server.clean ? server : mergeText(clash.body.base, clash.body.server, clash.body.mine, { prefer: "mine" });
    body = { clean: server.clean, conflicts: server.conflicts, server: server.text, mine: mine.text };
    delete clash.body;
    if (server.text !== current.body) apply.body = server.text;
  }
  if (clash.tags) { const tags = mergeSet(cleanTags(clash.tags.base), cleanTags(clash.tags.server), cleanTags(clash.tags.mine)); delete clash.tags; if (!equalValue(tags, cleanTags(current.tags))) apply.tags = tags; }
  if (prefer === "mine" && body.conflicts.length) apply.body = body.mine;
  return { apply, clash, body };
}

export function notesAdapter({ copyTitle = (title) => `${title || "Sans titre"} (version hors ligne)` } = {}) {
  async function keepCopy(op, current, ctx) {
    const note = { ...(current || {}), ...(op.data || {}) };
    const body = { title: copyTitle(note.title || op.title), body: note.body || "", tags: note.tags || [], folder: note.folder || "", ...(current?.notebookId ? { notebookId: current.notebookId } : {}) };
    let response = await ctx.request("/api/notes", { method: "POST", body: JSON.stringify(body) });
    // Carnet devenu inaccessible : la copie va dans le carnet personnel plutôt que d'être perdue.
    if (!response.ok && !retryable(response.status) && body.notebookId) { delete body.notebookId; response = await ctx.request("/api/notes", { method: "POST", body: JSON.stringify(body) }); }
    if (!response.ok) return retryable(response.status) ? null : false;
    storeNote(ctx, response.body?.note);
    return response.body?.note?.id || true;
  }
  const engineLike = (ctx) => ({ setSnapshot: ctx.setSnapshot, snapshot: ctx.snapshot });
  return {
    coalesce(previous, next) {
      if (previous.target !== next.target) return null;
      if (previous.type === "update" && next.type === "update") return { ...previous, data: { ...previous.data, ...next.data }, base: previous.base ? { ...Object.fromEntries(Object.keys(next.data).map((field) => [field, next.base?.[field]])), ...previous.base } : next.base, title: next.title || previous.title };
      if (previous.type === "create" && next.type === "update") return { ...previous, data: { ...previous.data, ...next.data }, title: next.data.title ?? previous.title };
      return null;
    },
    async replay(op, ctx) {
      const store = engineLike(ctx);
      if (op.type === "create") {
        const response = await ctx.request("/api/notes", { method: "POST", body: JSON.stringify(op.data || {}) });
        if (response.ok) { ctx.mapId(op.target, response.body?.note?.id); storeNote(store, response.body?.note); return "done"; }
        if (retryable(response.status)) return "retry";
        const copy = op.data?.notebookId ? await keepCopy({ ...op, data: { ...op.data, notebookId: undefined } }, null, ctx) : false;
        return { conflict: { kind: copy ? "deleted-remote" : "rejected", copyId: typeof copy === "string" ? copy : null, status: response.status, message: response.body?.error || "" } };
      }
      const id = ctx.realId(op.target);
      if (isLocalId(id)) return { conflict: { kind: "rejected", message: "creation-failed" } };
      if (op.type === "trash") {
        const response = await ctx.request(`/api/notes/${encodeURIComponent(id)}`, { method: "DELETE" });
        if (response.ok || response.status === 404) { const known = ctx.snapshot(`note:${id}`); if (known) ctx.setSnapshot(`note:${id}`, { ...known, trashedAt: Date.now() }); return "done"; }
        return retryable(response.status) ? "retry" : { conflict: { kind: "rejected", status: response.status, message: response.body?.error || "" } };
      }
      const send = (data, baseUpdatedAt) => ctx.request(`/api/notes/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ ...data, ...(baseUpdatedAt !== undefined ? { baseUpdatedAt } : {}) }) });
      let response = await send(op.data || {}, op.base?.updatedAt);
      // syncedFrom : l'éditeur encore ouvert sur l'ancienne version n'est pas pris pour un conflit avec soi-même.
      if (response.ok) { storeNote(store, response.body?.note && { ...response.body.note, syncedFrom: op.base?.updatedAt }); return "done"; }
      if (retryable(response.status)) return "retry";
      if (response.status === 409 && response.body?.current) {
        const current = response.body.current;
        const { apply, clash, body } = mergeNote(op, current);
        if (!Object.keys(clash).length && body.clean) {
          if (!Object.keys(apply).length) { storeNote(store, current); return "done"; }
          response = await send(apply, current.updatedAt);
          if (response.ok) { storeNote(store, response.body?.note && { ...response.body.note, syncedFrom: op.base?.updatedAt }); return "done"; }
          return response.status === 409 || retryable(response.status) ? "retry" : { conflict: { kind: "rejected", status: response.status, message: response.body?.error || "" } };
        }
        // Vrai conflit : l'originale reçoit mes passages non disputés (la version du serveur gagne sur le passage
        // disputé), une copie garde ma version complète du passage. Rien n'est écrasé ni perdu.
        const mineBody = body.conflicts.length ? body.mine : undefined;
        if (Object.keys(apply).length) {
          response = await send(apply, current.updatedAt);
          if (response.status === 409 || retryable(response.status)) return "retry";
        }
        const settled = response.ok && response.body?.note ? response.body.note : current;
        const copy = await keepCopy({ ...op, data: { ...op.data, ...apply, ...(mineBody !== undefined ? { body: mineBody } : {}) } }, settled, ctx);
        if (copy === null) return "retry";
        storeNote(store, settled);
        const fields = Object.fromEntries(Object.entries(clash).map(([field, value]) => [field, { mine: value.mine, server: value.server }]));
        if (body.conflicts.length) fields.body = { mine: noteSnippet(body.conflicts[0].mine) || "—", server: noteSnippet(body.conflicts[0].server) || "—" };
        return { conflict: { kind: copy ? "note-copy" : "rejected", copyId: typeof copy === "string" ? copy : null, fields, passages: body.conflicts.length, server: { title: settled.title, updatedAt: settled.updatedAt, updatedBy: settled.updatedBy } } };
      }
      if (response.status === 404 || response.status === 403) {
        const copy = await keepCopy(op, ctx.snapshot(`note:${id}`), ctx);
        if (copy === null) return "retry";
        return { conflict: { kind: copy ? "deleted-remote" : "rejected", copyId: typeof copy === "string" ? copy : null, status: response.status } };
      }
      return { conflict: { kind: "rejected", status: response.status, message: response.body?.error || "" } };
    },
    // « Garder ma version » : la version locale remplace l'originale, la copie part à la corbeille.
    async resolve(conflict, _choice, ctx) {
      const op = conflict.local;
      const id = ctx.realId(op.target);
      if (conflict.kind === "note-copy") {
        const current = await ctx.request(`/api/notes/${encodeURIComponent(id)}`, { method: "GET" });
        if (!current.ok) throw new Error(current.body?.error || `HTTP ${current.status}`);
        // Ma version sur les passages disputés, en gardant ce que le serveur a changé ailleurs depuis.
        const merged = mergeNote(op, current.body.note, "mine");
        const changes = { ...merged.apply, ...Object.fromEntries(Object.entries(merged.clash).map(([field, value]) => [field, value.mine])), ...(merged.body.conflicts.length ? { body: merged.body.mine } : {}) };
        const response = await ctx.request(`/api/notes/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ ...changes, baseUpdatedAt: current.body.note.updatedAt }) });
        if (!response.ok) throw new Error(response.body?.error || `HTTP ${response.status}`);
        storeNote(engineLike(ctx), response.body?.note);
        if (conflict.copyId) await ctx.request(`/api/notes/${encodeURIComponent(conflict.copyId)}`, { method: "DELETE" });
        return;
      }
      if (conflict.kind === "rejected") {
        const copy = await keepCopy(op, null, ctx);
        if (!copy) throw new Error("rejected");
      }
    },
    // « Garder l'autre » : la copie locale va à la corbeille (récupérable 30 jours), rien n'est purgé.
    async discard(conflict, _choice, ctx) {
      if (conflict.copyId) await ctx.request(`/api/notes/${encodeURIComponent(conflict.copyId)}`, { method: "DELETE" });
    },
    // Les deux : la copie créée pendant la synchro reste, l'original garde la version du serveur.
    async keepBoth() {},
  };
}

// ---------- Plugins ----------
// Actions déclarées hors ligne : mises en file et rejouées dans l'ordre.
// Collections : enregistrements locaux poussés vers /api/plugins/<id>/offline/<collection>.

export const pluginCollectionName = (pluginId, collection) => `plugin:${pluginId}:${collection}`;

export function applyPluginRecordOps(snapshot, ops, pluginId, collection) {
  const records = { ...(snapshot?.records || {}) };
  for (const op of ops) {
    if (op.collection !== "plugins" || op.type !== "record" || op.pluginId !== pluginId || op.name !== collection) continue;
    if (op.change === "delete") delete records[op.target];
    else records[op.target] = { ...(records[op.target] || {}), ...(op.data || {}), id: op.target, pendingSync: true };
  }
  return records;
}

export const pluginsAdapter = {
  coalesce(previous, next) {
    if (previous.type !== "record" || next.type !== "record" || previous.pluginId !== next.pluginId || previous.name !== next.name || previous.target !== next.target) return null;
    if (next.change === "delete") return { ...next, base: previous.base };
    return { ...previous, change: previous.change === "delete" ? "put" : previous.change, data: { ...previous.data, ...next.data } };
  },
  async replay(op, ctx) {
    if (op.type === "action") {
      const response = await ctx.request(`/api/plugins/${encodeURIComponent(op.pluginId)}/actions/${encodeURIComponent(op.action)}`, { method: "POST", body: JSON.stringify({ payload: op.payload ?? null, offline: { id: op.id, at: op.at } }) });
      if (response.ok) return "done";
      if (retryable(response.status)) return "retry";
      return { conflict: { kind: "rejected", status: response.status, message: response.body?.error || "" } };
    }
    const name = pluginCollectionName(op.pluginId, op.name);
    const response = await ctx.request(`/api/plugins/${encodeURIComponent(op.pluginId)}/offline/${encodeURIComponent(op.name)}`, { method: "POST", body: JSON.stringify({ ops: [{ id: op.id, type: op.change, recordId: op.target, data: op.data ?? null, baseRev: op.base ?? null, at: op.at }] }) });
    if (!response.ok) return retryable(response.status) ? "retry" : { conflict: { kind: "rejected", status: response.status, message: response.body?.error || "" } };
    const result = (response.body?.results || []).find((item) => item.id === op.id) || { status: "ok" };
    const snapshot = ctx.snapshot(name) || { records: {} };
    const records = { ...snapshot.records };
    if (result.record) records[result.record.id || op.target] = result.record;
    else if (op.change === "delete" && result.status === "ok") delete records[op.target];
    ctx.setSnapshot(name, { ...snapshot, records });
    if (result.status === "conflict") return { conflict: { kind: "plugin-record", pluginId: op.pluginId, name: op.name, server: result.record || null, message: result.error || "" } };
    if (result.status === "invalid") return { conflict: { kind: "rejected", pluginId: op.pluginId, message: result.error || "" } };
    return "done";
  },
  async resolve(conflict, _choice, ctx) {
    const op = conflict.local;
    if (op.type === "action") { const response = await ctx.request(`/api/plugins/${encodeURIComponent(op.pluginId)}/actions/${encodeURIComponent(op.action)}`, { method: "POST", body: JSON.stringify({ payload: op.payload ?? null }) }); if (!response.ok) throw new Error(response.body?.error || `HTTP ${response.status}`); return; }
    const response = await ctx.request(`/api/plugins/${encodeURIComponent(op.pluginId)}/offline/${encodeURIComponent(op.name)}`, { method: "POST", body: JSON.stringify({ ops: [{ id: op.id, type: op.change, recordId: op.target, data: op.data ?? null, baseRev: conflict.server?.rev ?? null, force: true, at: op.at }] }) });
    if (!response.ok) throw new Error(response.body?.error || `HTTP ${response.status}`);
  },
};

export const rawAdapter = { replay: replayRaw, async resolve(conflict, _choice, ctx) { const op = conflict.local; const response = await ctx.request(op.path, { method: op.method, body: op.body }); if (!response.ok) throw new Error(response.body?.error || `HTTP ${response.status}`); } };

export { dayOf };
