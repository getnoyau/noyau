// SPDX-License-Identifier: AGPL-3.0-only
// Couche hors ligne branchée dans api() : lit et écrit en local quand Noyau ne répond pas, puis synchronise.
// Notes, tâches, calendrier et plugins déclarés hors ligne passent ici ; le reste va au réseau sans détour.
import { NetworkError, createSyncEngine, memoryStorage } from "./sync-engine.js";
import {
  applyPluginRecordOps, applyTodoOps, calendarAdapter, calendarOperation, calendarView, localNoteList, localNotes, noteOperation, notesAdapter, overlayNoteList,
  pluginCollectionName, pluginsAdapter, rawAdapter, storeNote, storeNoteBundle, storeNoteList, todoOperation, todosAdapter,
} from "./adapters.js";

// ---------- Stockage IndexedDB (repli mémoire : navigation privée, tests) ----------

export function indexedDbStorage(name = "noyau-offline") {
  if (typeof indexedDB === "undefined") return memoryStorage();
  let opening = null;
  const open = () => opening || (opening = new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("kv");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));
  const run = async (mode, work) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("kv", mode);
      const store = tx.objectStore("kv");
      let result;
      work(store, (value) => { result = value; });
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  };
  const fallback = memoryStorage();
  let broken = false;
  const guard = (task, alt) => (broken ? alt() : task().catch(() => { broken = true; return alt(); }));
  return {
    get: (key) => guard(() => run("readonly", (store, done) => { const request = store.get(key); request.onsuccess = () => done(request.result); }), () => fallback.get(key)),
    set: (key, value) => guard(() => run("readwrite", (store) => { store.put(value, key); }), () => fallback.set(key, value)),
    del: (key) => guard(() => run("readwrite", (store) => { store.delete(key); }), () => fallback.del(key)),
    entries: (prefix) => guard(() => run("readonly", (store, done) => {
      const out = [];
      const request = store.openCursor(IDBKeyRange.bound(prefix, `${prefix}￿`));
      request.onsuccess = () => { const cursor = request.result; if (!cursor) { done(out); return; } out.push([cursor.key, cursor.value]); cursor.continue(); };
    }), () => fallback.entries(prefix)),
  };
}

// ---------- Routes couvertes ----------

const NOTE_ONLINE_ONLY = /^\/api\/notes\/(?:notebooks|[^/]+\/restore)(?:\/|$)/;
const pathOf = (path) => String(path || "").split("?")[0];
const queryOf = (path) => String(path || "").split("?")[1] || "";
export const isNetworkError = (error) => Boolean(error) && (error.network || error.name === "TypeError" || error.name === "NetworkError" || /failed to fetch|network|load failed|networkerror/i.test(String(error.message || "")) || (!error.status && error.name !== "AbortError"));

function offlineError(message, status = 409) { return Object.assign(new Error(message), { status, offline: true }); }

export function createOfflineClient({ transport, scope, tr = (text, ...values) => text.replace(/\{(\d+)\}/g, (match, index) => values[index] ?? ""), storage = indexedDbStorage(), forcedOffline = () => false, legacyQueue = null, legacyTodos = null, legacyCalendar = null, now = () => Date.now() } = {}) {
  const engine = createSyncEngine({
    storage, now,
    request: async (path, options = {}) => {
      let response;
      try { response = await transport(path, options); } catch (error) { throw new NetworkError(error?.message); }
      return response;
    },
    adapters: { todos: todosAdapter, notes: notesAdapter({ copyTitle: (title) => tr("{0} (version hors ligne)", title || tr("Sans titre")) }), calendar: calendarAdapter, plugins: pluginsAdapter },
  });
  let plugins = new Map();
  let timer = null;
  let bundleAt = 0;
  let readyScope = "";

  async function ready() {
    const current = scope();
    if (readyScope === current) return engine.ready(current);
    readyScope = current;
    await engine.ready(current);
    migrateLegacy();
    // Démarrage sans réseau : les collections déclarées par les plugins viennent de la dernière liste connue.
    setPlugins(engine.snapshot("plugins:contributions")?.plugins || []);
    return undefined;
  }

  // Ancienne file localStorage (tâches, abonnements) et cache des tâches : repris une fois, sans rien perdre.
  function migrateLegacy() {
    if (!engine.snapshot("todos") && legacyTodos) { const view = legacyTodos(); if (view) engine.setSnapshot("todos", Array.isArray(view) ? { todos: view } : view); }
    if (!engine.snapshot("calendar") && legacyCalendar) { const view = legacyCalendar(); if (view?.events) engine.setSnapshot("calendar", view); }
    if (!legacyQueue) return;
    const items = legacyQueue.read();
    if (!items.length) return;
    for (const item of items) {
      const collection = String(item.path).startsWith("/api/calendar") ? "calendar" : "todos";
      const typed = collection === "todos" && item.method === "POST" && item.path === "/api/todos" && item.localId ? { collection, type: "create", target: item.localId, data: JSON.parse(item.body || "{}"), title: JSON.parse(item.body || "{}").text || "" } : null;
      engine.enqueue(typed || { collection, type: "raw", path: item.path, method: item.method || "POST", body: item.body, title: "" });
    }
    legacyQueue.clear();
  }

  const offlineNow = () => forcedOffline() || (typeof navigator !== "undefined" && navigator.onLine === false);
  const todosView = () => applyTodoOps(engine.snapshot("todos") || { todos: [] }, engine.pending("todos"));

  function schedule(delay = 400) {
    clearTimeout(timer);
    timer = setTimeout(() => { void sync(); }, delay);
  }

  async function sync() {
    if (offlineNow()) return { remaining: engine.pending().length };
    await ready();
    const result = await engine.sync();
    if (result.progressed && typeof window !== "undefined") window.dispatchEvent(new CustomEvent("noyau:offline-synced", { detail: { collections: result.touched, ids: engine.ids() } }));
    if (result.remaining && engine.reachable) schedule(15_000);
    return result;
  }

  function pluginRoute(path, method) {
    const match = /^\/api\/plugins\/([a-z0-9-]+)\/(views|actions)\/([a-zA-Z0-9_-]+)$/.exec(pathOf(path));
    if (!match) return null;
    const spec = plugins.get(match[1])?.offline;
    if (!spec) return null;
    if (match[2] === "views" && method === "GET" && spec.views?.includes(match[3])) return { kind: "plugin-view", pluginId: match[1], view: match[3] };
    if (match[2] === "actions" && method === "POST" && spec.actions?.includes(match[3])) return { kind: "plugin-action", pluginId: match[1], action: match[3] };
    return null;
  }

  function route(path, method) {
    const bare = pathOf(path);
    if (bare === "/api/todos" && method === "GET") return { kind: "todos-read" };
    if (bare.startsWith("/api/todos") && method !== "GET" && !bare.startsWith("/api/todos/raw") && !bare.startsWith("/api/todos/triage") && !bare.startsWith("/api/todos/suggest-emoji")) return { kind: "todos-write" };
    if (bare === "/api/calendar/events" && method === "GET") return { kind: "calendar-read" };
    if (bare.startsWith("/api/calendar/subscriptions") && method !== "GET") return { kind: "calendar-write" };
    if (bare === "/api/notes" && method === "GET") return { kind: "notes-list" };
    if (/^\/api\/notes\/[^/]+$/.test(bare) && method === "GET" && !["notebooks", "offline"].includes(bare.slice(11))) return { kind: "note-read", id: decodeURIComponent(bare.slice(11)) };
    if (bare.startsWith("/api/notes") && method !== "GET") return { kind: "notes-write" };
    if (bare === "/api/plugins/contributions" && method === "GET") return { kind: "contributions" };
    return pluginRoute(path, method);
  }

  // Réponse locale d'une écriture mise en file, dans la forme qu'attend l'écran appelant.
  function localWrite(kind, path, method, body) {
    if (kind === "todos-write") {
      const op = todoOperation(pathOf(path), method, body, { view: todosView(), serverView: engine.snapshot("todos") });
      const queued = engine.enqueue(op || { collection: "todos", type: "raw", path, method, body, title: "" });
      const view = todosView();
      return { ...view, ...(queued.type !== "raw" ? { todo: view.todos.find((todo) => todo.id === queued.target) || null } : {}), offlineQueued: true, success: true };
    }
    if (kind === "calendar-write") { engine.enqueue(calendarOperation(pathOf(path), method, body, engine.snapshot("calendar")) || { collection: "calendar", type: "raw", path, method, body, title: "" }); return { offlineQueued: true, success: true }; }
    if (kind === "notes-write") {
      if (NOTE_ONLINE_ONLY.test(pathOf(path)) || path.includes("purge=")) throw offlineError(tr("Disponible une fois reconnecté à Noyau."));
      const op = noteOperation(pathOf(path), method, body, engine);
      if (!op) throw offlineError(tr("Cette note n'est pas enregistrée sur cet appareil : modification impossible hors ligne."));
      const queued = engine.enqueue(op);
      if (queued.type === "trash") return { trashed: true, offlineQueued: true };
      const note = localNotes(engine).get(queued.target);
      return { note: note ? { ...note } : null, offlineQueued: true };
    }
    return null;
  }

  function localRead(kind, path, info) {
    if (kind === "todos-read") { if (!engine.snapshot("todos") && !engine.hasPending("todos")) return null; return { ...todosView(), offline: true, storage: tr("Copie sur cet appareil") }; }
    if (kind === "calendar-read") { if (!engine.snapshot("calendar") && !engine.snapshot("todos")) return null; return calendarView(engine.snapshot("calendar"), todosView()); }
    if (kind === "notes-list") { if (!engine.snapshot("notes:meta") && !engine.hasPending("notes")) return null; return localNoteList(engine, queryOf(path)); }
    if (kind === "note-read") {
      const note = localNotes(engine).get(engine.realId(info.id));
      if (!note || note.partial) throw offlineError(tr("Cette note n'est pas encore enregistrée sur cet appareil. Ouvrez-la une fois connecté."), 404);
      return { note: { ...note, backlinks: note.backlinks || [] } };
    }
    if (kind === "contributions") return engine.snapshot("plugins:contributions") || null;
    if (kind === "plugin-view") { const cached = engine.snapshot(`plugin-view:${info.pluginId}:${info.view}:${queryOf(path)}`) || engine.snapshot(`plugin-view:${info.pluginId}:${info.view}:`); return cached ? { ...cached, offline: true } : null; }
    return null;
  }

  // Réponse serveur fraîche : gardée pour plus tard, avec les modifications locales encore en attente par-dessus.
  function remember(kind, path, info, body) {
    if (kind === "todos-read" && body && Array.isArray(body.todos)) { engine.setSnapshot("todos", body); return engine.hasPending("todos") ? applyTodoOps(body, engine.pending("todos")) : body; }
    if (kind === "calendar-read" && body) {
      engine.setSnapshot("calendar", { events: body.events || [], subscriptions: (body.subscriptions || []).map(({ id, name, color, enabled }) => ({ id, name, color, enabled })) });
      return engine.hasPending("todos") ? { ...body, todos: calendarView(null, todosView()).todos } : body;
    }
    if (kind === "notes-list") { storeNoteList(engine, body); prefetchNotes(); return overlayNoteList(engine, body, queryOf(path)); }
    if (kind === "note-read" && body?.note) {
      storeNote(engine, body.note);
      const local = engine.hasPending("notes") && localNotes(engine).get(body.note.id);
      return local?.pendingSync ? { ...body, note: { ...body.note, ...local } } : body;
    }
    if (kind === "contributions" && body) { engine.setSnapshot("plugins:contributions", body); setPlugins(body.plugins); }
    if (kind === "plugin-view" && body) engine.setSnapshot(`plugin-view:${info.pluginId}:${info.view}:${queryOf(path)}`, body);
    return body;
  }

  // Corps complet des notes, pour les lire et les modifier hors ligne. Une passe toutes les 5 minutes au plus.
  async function prefetchNotes(force = false) {
    if (!force && now() - bundleAt < 5 * 60_000) return;
    bundleAt = now();
    try {
      const since = engine.snapshot("notes:meta")?.since || 0;
      const response = await transport(`/api/notes/offline${since ? `?since=${since}` : ""}`, { method: "GET" });
      if (response.ok) storeNoteBundle(engine, response.body, now());
    } catch { /* prochaine fois */ }
  }

  async function call(path, options = {}, online) {
    const method = String(options.method || "GET").toUpperCase();
    const info = route(path, method);
    if (!info) return online();
    await ready();
    const kind = info.kind;
    const resolvedPath = engine.rewrite(path);
    let resolvedOptions = options.body && typeof options.body === "string" ? { ...options, body: engine.rewrite(options.body) } : options;
    if (kind === "notes-write" && method === "PATCH") resolvedOptions = freshBase(resolvedPath, resolvedOptions);
    const read = method === "GET";
    if (read) {
      if (offlineNow()) { const local = localRead(kind, resolvedPath, info); if (local) return local; throw offlineError(tr("Pas encore enregistré sur cet appareil. Ouvrez cet écran une fois connecté."), 503); }
      try {
        const body = await online(resolvedPath, resolvedOptions);
        engine.setReachable(true);
        if (engine.pending().length) schedule();
        return remember(kind, resolvedPath, info, body);
      } catch (error) {
        if (!isNetworkError(error) && !(error.status >= 500)) throw error;
        engine.setReachable(false);
        const local = localRead(kind, resolvedPath, info);
        if (local) return local;
        throw error;
      }
    }
    const collection = kind === "plugin-action" ? "plugins" : kind.split("-")[0];
    const queueFirst = offlineNow() || !engine.reachable || engine.hasPending(collection === "calendar" ? "calendar" : collection);
    const queue = () => {
      if (kind === "plugin-action") { engine.enqueue({ collection: "plugins", type: "action", pluginId: info.pluginId, action: info.action, payload: JSON.parse(resolvedOptions.body || "{}").payload ?? null, title: info.action }); return { result: null, offlineQueued: true }; }
      const result = localWrite(kind, resolvedPath, method, resolvedOptions.body);
      if (!offlineNow()) schedule(engine.reachable ? 300 : 15_000);
      return result;
    };
    if (queueFirst && !(kind === "notes-write" && NOTE_ONLINE_ONLY.test(pathOf(path)) && !offlineNow())) return queue();
    try {
      const body = await online(resolvedPath, resolvedOptions);
      engine.setReachable(true);
      if (kind === "notes-write" && body?.note) storeNote(engine, body.note);
      return body;
    } catch (error) {
      if (!isNetworkError(error) && !(error.status >= 500)) throw error;
      engine.setReachable(false);
      return queue();
    }
  }

  // Éditeur resté ouvert pendant la synchro : sa version de base est celle que la synchro vient de remplacer.
  function freshBase(path, options) {
    const known = engine.snapshot(`note:${decodeURIComponent(pathOf(path).slice(11))}`);
    if (!known?.syncedFrom) return options;
    let body;
    try { body = JSON.parse(options.body || "{}"); } catch { return options; }
    if (body.baseUpdatedAt !== known.syncedFrom) return options;
    return { ...options, body: JSON.stringify({ ...body, baseUpdatedAt: known.updatedAt }) };
  }

  function setPlugins(list = []) { plugins = new Map((list || []).map((plugin) => [plugin.id, plugin])); }

  // Collections hors ligne d'un plugin : lecture locale, écritures en file, conflits gardés.
  function pluginCollection(pluginId, name) {
    const spec = plugins.get(pluginId)?.offline;
    if (!spec?.collections?.some((item) => item.name === name)) throw new Error(tr("Collection hors ligne non déclarée par ce plugin."));
    const snapshotName = pluginCollectionName(pluginId, name);
    const records = () => applyPluginRecordOps(engine.snapshot(snapshotName), engine.pending("plugins"), pluginId, name);
    return {
      async list() { await ready(); return Object.values(records()); },
      async get(id) { await ready(); return records()[id] || null; },
      async put(id, data) { await ready(); const base = engine.snapshot(snapshotName)?.records?.[id]?.rev ?? null; engine.enqueue({ collection: "plugins", type: "record", change: "put", pluginId, name, target: String(id), data, base, title: name }); schedule(); return records()[id]; },
      async remove(id) { await ready(); const base = engine.snapshot(snapshotName)?.records?.[id]?.rev ?? null; engine.enqueue({ collection: "plugins", type: "record", change: "delete", pluginId, name, target: String(id), base, title: name }); schedule(); return true; },
      async pull() {
        await ready();
        const response = await transport(`/api/plugins/${encodeURIComponent(pluginId)}/offline/${encodeURIComponent(name)}`, { method: "GET" });
        if (!response.ok) throw new Error(response.body?.error || `HTTP ${response.status}`);
        engine.setSnapshot(snapshotName, { records: Object.fromEntries((response.body?.records || []).filter((record) => record?.id).map((record) => [String(record.id), record])), pulledAt: now() });
        return Object.values(records());
      },
    };
  }

  function start() {
    if (typeof window === "undefined") return () => {};
    const kick = () => { engine.setReachable(true); schedule(200); };
    const visible = () => { if (document.visibilityState === "visible" && engine.pending().length) schedule(200); };
    const offline = () => engine.notify({ offline: true });
    window.addEventListener("online", kick);
    window.addEventListener("offline", offline);
    window.addEventListener("noyau:network-return", kick);
    document.addEventListener("visibilitychange", visible);
    const interval = setInterval(() => { if (engine.pending().length) void sync(); }, 20_000);
    void ready().then(() => { if (engine.pending().length) schedule(1000); });
    return () => { window.removeEventListener("online", kick); window.removeEventListener("offline", offline); window.removeEventListener("noyau:network-return", kick); document.removeEventListener("visibilitychange", visible); clearInterval(interval); };
  }

  return {
    engine, call, sync, ready, start, setPlugins, pluginCollection, prefetchNotes,
    status: () => ({ ...engine.status(), online: engine.status().online && !offlineNow(), state: offlineNow() && !engine.conflicts().length ? "offline" : engine.status().state }),
    todosView, notesList: (query) => localNoteList(engine, query),
    resolve: async (id, choice) => { await ready(); const done = await engine.resolve(id, choice); if (done && typeof window !== "undefined") window.dispatchEvent(new CustomEvent("noyau:offline-synced", { detail: { collections: [engine.conflicts(true).find((item) => item.id === id)?.collection].filter(Boolean) } })); return done; },
  };
}
