// SPDX-License-Identifier: AGPL-3.0-only
// Offline layer wired into api(): reads and writes locally when Noyau does not answer, then syncs.
// Notes, todos and plugins declared offline go through here; everything else goes straight to the network.
import { NetworkError, createSyncEngine, memoryStorage } from "./sync-engine.js";
import { trEnglish } from "../i18n.js";
import { CHANGE_ID_HEADER, newChangeId, runsOnce } from "../../../../packages/shared/change-id.js";
import {
  applyPluginRecordOps, applyTodoOps, localNoteList, localNotes, noteOperation, notesAdapter, overlayNoteList,
  pluginCollectionName, pluginsAdapter, settledTodoFields, storeNote, storeNoteBundle, storeNoteList, todoOperation, todosAdapter,
} from "./adapters.js";

// ---------- IndexedDB storage (in-memory fallback: private browsing, tests) ----------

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

// ---------- Covered routes ----------

const NOTE_ONLINE_ONLY = /^\/api\/notes\/(?:notebooks|[^/]+\/restore)(?:\/|$)/;
const pathOf = (path) => String(path || "").split("?")[0];
const queryOf = (path) => String(path || "").split("?")[1] || "";
export const isNetworkError = (error) => Boolean(error) && (error.network || error.name === "TypeError" || error.name === "NetworkError" || /failed to fetch|network|load failed|networkerror/i.test(String(error.message || "")) || (!error.status && error.name !== "AbortError"));

// The user's words for what waits: "add_subscription" of Calendar reads "Calendar: Add subscription", unless a command of the plugin names it.
export function pluginActionTitle(plugin, action) {
  const words = String(action).replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim().toLowerCase();
  const command = (plugin?.commands || []).find((item) => item.id === action || item.id === words.replaceAll(" ", "-"));
  if (command?.title) return command.title;
  const label = words.charAt(0).toUpperCase() + words.slice(1);
  return plugin?.name ? `${plugin.name}: ${label}` : label;
}

// A folder, a column or a comment: its own text.
function rawTitle(body) {
  try { const data = JSON.parse(body || "{}"); return String(data.name || data.text || "").slice(0, 120); } catch { return ""; }
}

function offlineError(message, status = 409) { return Object.assign(new Error(message), { status, offline: true }); }

export function createOfflineClient({ transport, scope, tr = trEnglish, storage = indexedDbStorage(), forcedOffline = () => false, legacyQueue = null, legacyTodos = null, now = () => Date.now() } = {}) {
  const engine = createSyncEngine({
    storage, now,
    request: async (path, options = {}) => {
      let response;
      try { response = await transport(path, options); } catch (error) { throw Object.assign(new NetworkError(error?.message), { isAnswerReplaced: Boolean(error?.isAnswerReplaced) }); }
      if (response.ok && pathOf(path).startsWith("/api/todos")) keepTodos(response.body);
      return response;
    },
    adapters: { todos: todosAdapter, notes: notesAdapter({ copyTitle: (title) => tr("offline.offlineVersion", title || tr("common.untitled")) }), plugins: pluginsAdapter },
  });
  let plugins = new Map();
  let timer = null;
  let bundleAt = 0;
  let readyScope = "";
  let todosVersion = 0;

  async function ready() {
    const current = scope();
    if (readyScope === current) return engine.ready(current);
    readyScope = current;
    await engine.ready(current);
    migrateLegacy();
    // Starting without network: plugin-declared collections come from the last known list.
    setPlugins(engine.snapshot("plugins:contributions")?.plugins || []);
    return undefined;
  }

  // Old localStorage queue (todos, subscriptions) and todo cache: migrated once, losing nothing.
  function migrateLegacy() {
    if (!engine.snapshot("todos") && legacyTodos) { const view = legacyTodos(); if (view) engine.setSnapshot("todos", Array.isArray(view) ? { todos: view } : view); }
    if (!legacyQueue) return;
    const items = legacyQueue.read();
    if (!items.length) return;
    for (const item of items) {
      const collection = "todos";
      const typed = collection === "todos" && item.method === "POST" && item.path === "/api/todos" && item.localId ? { collection, type: "create", target: item.localId, data: JSON.parse(item.body || "{}"), title: JSON.parse(item.body || "{}").text || "" } : null;
      engine.enqueue(typed || { collection, type: "raw", path: item.path, method: item.method || "POST", body: item.body, title: "" });
    }
    legacyQueue.clear();
  }

  const offlineNow = () => forcedOffline() || (typeof navigator !== "undefined" && navigator.onLine === false);
  const todosView = () => applyTodoOps(engine.snapshot("todos") || { todos: [] }, engine.pending("todos"));

  // Every task write answers with the whole list: keep it, or a later queued write rebuilds the screen from an older one.
  function keepTodos(body) {
    if (!Array.isArray(body?.todos)) return;
    const { todo, ...view } = body;
    todosVersion += 1;
    engine.setSnapshot("todos", { ...engine.snapshot("todos"), ...view });
  }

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
    const bare = pathOf(path);
    // Frame page and declared GET routes of a plugin: last reply kept on the device (contributes.offline.views / routes).
    const frame = /^\/api\/plugins\/([a-z0-9-]+)\/frame\/([a-z0-9-]+)\/document$/.exec(bare);
    if (frame && method === "GET") return plugins.get(frame[1])?.offline?.views?.includes(frame[2]) ? { kind: "plugin-frame", pluginId: frame[1], view: frame[2] } : null;
    const own = /^\/api\/plugins\/([a-z0-9-]+)\/routes(\/[^?]*)$/.exec(bare);
    if (own && method === "GET") return plugins.get(own[1])?.offline?.routes?.includes(own[2]) ? { kind: "plugin-route", pluginId: own[1], route: own[2] } : null;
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
    if (bare === "/api/notes" && method === "GET") return { kind: "notes-list" };
    if (/^\/api\/notes\/[^/]+$/.test(bare) && method === "GET" && !["notebooks", "offline"].includes(bare.slice(11))) return { kind: "note-read", id: decodeURIComponent(bare.slice(11)) };
    if (bare.startsWith("/api/notes") && method !== "GET") return { kind: "notes-write" };
    if (bare === "/api/plugins/contributions" && method === "GET") return { kind: "contributions" };
    return pluginRoute(path, method);
  }

  // Local response for a queued write, in the shape the calling screen expects.
  function localWrite(kind, path, method, body, sent) {
    if (kind === "todos-write") {
      const op = todoOperation(pathOf(path), method, body, { view: todosView(), serverView: engine.snapshot("todos") });
      const queued = engine.enqueue({ ...(op || { collection: "todos", type: "raw", path, method, body, title: rawTitle(body) }), ...sent });
      const view = todosView();
      return { ...view, ...(queued.type !== "raw" ? { todo: view.todos.find((todo) => todo.id === queued.target) || null } : {}), offlineQueued: true, success: true };
    }
    if (kind === "notes-write") {
      if (NOTE_ONLINE_ONLY.test(pathOf(path)) || path.includes("purge=")) throw offlineError(tr("offline.availableOnceReconnectedNoyau"));
      const op = noteOperation(pathOf(path), method, body, engine);
      if (!op) throw offlineError(tr("offline.noteIsntSavedDeviceSo"));
      const queued = engine.enqueue({ ...op, ...sent });
      if (queued.type === "trash") return { trashed: true, offlineQueued: true };
      const note = localNotes(engine).get(queued.target);
      return { note: note ? { ...note } : null, offlineQueued: true };
    }
    return null;
  }

  function localRead(kind, path, info) {
    if (kind === "todos-read") { if (!engine.snapshot("todos") && !engine.hasPending("todos")) return null; return { ...todosView(), offline: true, storage: tr("offline.copyDevice") }; }
    if (kind === "notes-list") { if (!engine.snapshot("notes:meta") && !engine.hasPending("notes")) return null; return localNoteList(engine, queryOf(path)); }
    if (kind === "note-read") {
      const note = localNotes(engine).get(engine.realId(info.id));
      if (!note || note.partial) throw offlineError(tr("offline.noteIsntSavedDeviceYet"), 404);
      return { note: { ...note, backlinks: note.backlinks || [] } };
    }
    if (kind === "contributions") return engine.snapshot("plugins:contributions") || null;
    if (kind === "plugin-view") { const cached = engine.snapshot(`plugin-view:${info.pluginId}:${info.view}:${queryOf(path)}`) || engine.snapshot(`plugin-view:${info.pluginId}:${info.view}:`); return cached ? { ...cached, offline: true } : null; }
    if (kind === "plugin-frame") return engine.snapshot(`plugin-frame:${info.pluginId}:${info.view}`) || null;
    if (kind === "plugin-route") { const cached = engine.snapshot(`plugin-route:${info.pluginId}:${info.route}:${queryOf(path)}`) ?? engine.snapshot(`plugin-route:${info.pluginId}:${info.route}:`); return cached === undefined || cached === null ? null : cached; }
    return null;
  }

  // Fresh server response: kept for later, with still-pending local changes applied on top.
  function remember(kind, path, info, body, startedAt) {
    if (kind === "todos-read" && Array.isArray(body?.todos)) {
      // A write answered while this read was on its way: its list is the newer one.
      if (startedAt !== todosVersion) return todosView();
      engine.setSnapshot("todos", body);
      return engine.hasPending("todos") ? todosView() : body;
    }
    if (kind === "todos-write" && Array.isArray(body?.todos)) {
      keepTodos(body);
      return engine.hasPending("todos") ? { ...body, ...todosView() } : body;
    }
    if (kind === "notes-list") { storeNoteList(engine, body); prefetchNotes(); return overlayNoteList(engine, body, queryOf(path)); }
    if (kind === "note-read" && body?.note) {
      storeNote(engine, body.note);
      const local = engine.hasPending("notes") && localNotes(engine).get(body.note.id);
      return local?.pendingSync ? { ...body, note: { ...body.note, ...local } } : body;
    }
    if (kind === "contributions" && body) { engine.setSnapshot("plugins:contributions", body); setPlugins(body.plugins); }
    if (kind === "plugin-view" && body) engine.setSnapshot(`plugin-view:${info.pluginId}:${info.view}:${queryOf(path)}`, body);
    if (kind === "plugin-frame" && typeof body?.html === "string") engine.setSnapshot(`plugin-frame:${info.pluginId}:${info.view}`, body);
    if (kind === "plugin-route" && body !== undefined && body !== null) engine.setSnapshot(`plugin-route:${info.pluginId}:${info.route}:${queryOf(path)}`, body);
    return body;
  }

  // Full note bodies, to read and edit them offline. One pass every 5 minutes at most.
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
    const changeId = runsOnce(method, resolvedPath) ? newChangeId() : null;
    let resolvedOptions = options.body && typeof options.body === "string" ? { ...options, body: engine.rewrite(options.body) } : options;
    if (kind === "notes-write" && method === "PATCH") resolvedOptions = freshBase(resolvedPath, resolvedOptions);
    const read = method === "GET";
    if (read) {
      if (offlineNow()) { const local = localRead(kind, resolvedPath, info); if (local) return local; throw offlineError(tr("offline.notSavedDeviceYetOpen"), 503); }
      const startedAt = todosVersion;
      try {
        const body = await online(resolvedPath, resolvedOptions);
        engine.setReachable(true);
        if (engine.pending().length) schedule();
        return remember(kind, resolvedPath, info, body, startedAt);
      } catch (error) {
        if (!isNetworkError(error) && !(error.status >= 500)) throw error;
        engine.setReachable(false);
        const local = localRead(kind, resolvedPath, info);
        if (local) return local;
        throw error;
      }
    }
    const collection = kind === "plugin-action" ? "plugins" : kind.split("-")[0];
    const queueFirst = offlineNow() || !engine.reachable || engine.hasPending(collection);
    const pluginAction = () => ({ collection: "plugins", type: "action", pluginId: info.pluginId, action: info.action, payload: JSON.parse(resolvedOptions.body || "{}").payload ?? null, title: pluginActionTitle(plugins.get(info.pluginId), info.action) });
    const queue = (sent = {}) => {
      if (kind === "plugin-action") { engine.enqueue({ ...pluginAction(), ...sent }); return { result: null, offlineQueued: true }; }
      const result = localWrite(kind, resolvedPath, method, resolvedOptions.body, sent);
      if (!offlineNow()) schedule(engine.reachable ? 300 : 15_000);
      return result;
    };
    if (changeId) resolvedOptions = { ...resolvedOptions, headers: { ...resolvedOptions.headers, [CHANGE_ID_HEADER]: changeId } };
    if (queueFirst && !(kind === "notes-write" && NOTE_ONLINE_ONLY.test(pathOf(path)) && !offlineNow())) return queue();
    try {
      const body = await online(resolvedPath, resolvedOptions);
      engine.setReachable(true);
      if (kind === "notes-write" && body?.note) storeNote(engine, body.note);
      if (kind === "todos-write" && method === "PATCH" && body?.todo?.id) engine.rebase("todos", body.todo.id, settledTodoFields(JSON.parse(resolvedOptions.body || "{}"), null, body.todo));
      return kind === "todos-write" ? remember(kind, resolvedPath, info, body) : body;
    } catch (error) {
      if (!isNetworkError(error) && !(error.status >= 500)) throw error;
      engine.setReachable(false);
      // As when replayed from the queue: it may have run, so it is the user who sends it again.
      const isAnswerReplaced = Boolean(error.cause?.isAnswerReplaced);
      if (kind === "plugin-action" && isAnswerReplaced) {
        const local = { id: changeId, ...pluginAction() };
        engine.addConflict({ collection: "plugins", kind: "unconfirmed", title: local.title, local });
        throw offlineError(tr("offline.changeNotConfirmed"));
      }
      // The same id as the sending that failed: the server may have handled it.
      return queue({ ...(changeId ? { id: changeId, isSent: true } : {}), ...(isAnswerReplaced ? { replacedAnswers: 1 } : {}) });
    }
  }

  // Editor left open during the sync: its base version is the one the sync just replaced.
  function freshBase(path, options) {
    const known = engine.snapshot(`note:${decodeURIComponent(pathOf(path).slice(11))}`);
    if (!known?.syncedFrom) return options;
    let body;
    try { body = JSON.parse(options.body || "{}"); } catch { return options; }
    if (body.baseUpdatedAt !== known.syncedFrom) return options;
    return { ...options, body: JSON.stringify({ ...body, baseUpdatedAt: known.updatedAt }) };
  }

  function setPlugins(list = []) { plugins = new Map((list || []).map((plugin) => [plugin.id, plugin])); }

  // A plugin's offline collections: local reads, queued writes, conflicts kept.
  function pluginCollection(pluginId, name) {
    const spec = plugins.get(pluginId)?.offline;
    if (!spec?.collections?.some((item) => item.name === name)) throw new Error(tr("offline.offlineCollectionNotDeclaredPlugin"));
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
