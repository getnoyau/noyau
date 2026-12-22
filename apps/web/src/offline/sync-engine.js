// SPDX-License-Identifier: AGPL-3.0-only
// Generic offline engine: server snapshots, ordered operation queue, kept conflicts.
// Browser-independent (storage and transport injected) so it can be tested under Node.
// Rule: an operation only leaves the queue once confirmed by the server or turned into a kept conflict.

import { newChangeId } from "../../../../packages/shared/change-id.js";

// A creation sent twice may exist twice; never more.
export const MAX_CREATION_SENDS = 2;
const SNAP = "snap", OPS = "ops", CONFLICTS = "conflicts", META = "meta";

export function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    async get(key) { return data.has(key) ? structuredClone(data.get(key)) : undefined; },
    async set(key, value) { data.set(key, structuredClone(value)); },
    async del(key) { data.delete(key); },
    async entries(prefix) { return [...data].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => [key, structuredClone(value)]); },
  };
}

export const isLocalId = (value) => typeof value === "string" && value.startsWith("local-");
export const newLocalId = () => `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export class NetworkError extends Error {
  constructor(message = "network") { super(message); this.name = "NetworkError"; this.network = true; }
}

// adapters : { [collection]: { replay(op, ctx), coalesce?(previous, next), passes?(previous, next), resolve?(conflict, choice, ctx), isAnswering?(op, ctx), maxSends?(op) } }
// A page in place of the answer (error.isAnswerReplaced) may hide a change that was made. Before it is sent again,
// isAnswering() must read the server; after maxSends() such answers, the user decides.
// request(path, { method, body }) → { ok, status, body }; throws NetworkError if the server is unreachable.
export function createSyncEngine({ storage = memoryStorage(), adapters = {}, request, now = () => Date.now(), uuid = newChangeId } = {}) {
  let scope = "";
  let snapshots = new Map();
  let ops = [];
  let conflicts = [];
  let meta = { ids: {}, lastSyncAt: null, lastError: "" };
  let reachable = true;
  let syncing = null;
  let readyPromise = null;
  let writes = Promise.resolve();
  const listeners = new Set();

  const key = (kind, name = "") => `${scope}|${kind}${name ? `|${name}` : ""}`;
  const emit = (detail = {}) => { for (const listener of listeners) { try { listener(status(), detail); } catch { /* faulty listener */ } } };
  // Serialized writes: on-disk order follows in-memory order, even if a write is slow.
  const persist = (task) => { writes = writes.then(task).catch(() => {}); return writes; };
  const saveOps = () => { const value = ops.slice(); return persist(() => storage.set(key(OPS), value)); };
  const saveConflicts = () => { const value = conflicts.slice(); return persist(() => storage.set(key(CONFLICTS), value)); };
  const saveMeta = () => { const value = { ...meta }; return persist(() => storage.set(key(META), value)); };

  async function load(nextScope) {
    scope = nextScope;
    snapshots = new Map(); ops = []; conflicts = []; meta = { ids: {}, lastSyncAt: null, lastError: "" };
    try {
      const prefix = `${scope}|${SNAP}|`;
      for (const [entry, value] of await storage.entries(prefix)) snapshots.set(entry.slice(prefix.length), value);
      ops = (await storage.get(key(OPS))) || [];
      conflicts = (await storage.get(key(CONFLICTS))) || [];
      meta = { ...meta, ...((await storage.get(key(META))) || {}) };
    } catch { /* storage unavailable: the session stays in memory */ }
    emit({ loaded: true });
  }

  function ready(nextScope = scope) {
    if (!readyPromise || nextScope !== scope) readyPromise = load(nextScope);
    return readyPromise;
  }

  function status() {
    const online = typeof navigator === "undefined" ? reachable : reachable && navigator.onLine !== false;
    const unresolved = conflicts.filter((conflict) => !conflict.resolvedAt);
    return { scope, online, pending: ops.length, conflicts: unresolved.length, unconfirmed: unresolved.filter((conflict) => conflict.kind === "unconfirmed").length, syncing: Boolean(syncing), lastSyncAt: meta.lastSyncAt, lastError: meta.lastError || "", state: unresolved.length ? "conflict" : !online ? "offline" : syncing ? "syncing" : ops.length ? "pending" : "synced" };
  }

  function realId(id) {
    let current = id;
    for (let depth = 0; depth < 5 && meta.ids[current]; depth += 1) current = meta.ids[current];
    return current;
  }
  function rewrite(text) {
    if (typeof text !== "string" || !text.includes("local-")) return text;
    return text.replace(/local-[a-z0-9]+-[a-z0-9]+/g, (match) => realId(match));
  }

  function setReachable(value) {
    const next = Boolean(value);
    if (next === reachable) return;
    reachable = next;
    emit({ reachable });
  }

  function snapshot(name) { return snapshots.get(name); }
  function setSnapshot(name, value) {
    if (value === undefined) { snapshots.delete(name); persist(() => storage.del(key(SNAP, name))); }
    else { snapshots.set(name, value); persist(() => storage.set(key(SNAP, name), value)); }
  }
  function snapshotNames(prefix = "") { return [...snapshots.keys()].filter((name) => name.startsWith(prefix)); }

  function pending(collection) { return collection ? ops.filter((op) => op.collection === collection) : ops.slice(); }
  function hasPending(collection) { return ops.some((op) => op.collection === collection); }

  function enqueue(input) {
    const op = { id: uuid(), at: new Date(now()).toISOString(), ...input };
    const adapter = adapters[op.collection];
    // Continuous typing (note typed offline): a single operation per target until it has been sent.
    // An adapter may let it reach past operations that do not depend on it.
    let queued = op;
    for (let index = ops.length - 1; index >= 0 && adapter?.coalesce; index -= 1) {
      const earlier = ops[index];
      if (syncing && earlier.inFlight) break;
      // The server may hold this creation already, and would ignore it with what is merged into it here.
      if (earlier.isSent && earlier.target === op.target) break;
      const merged = earlier.collection === op.collection ? adapter.coalesce(earlier, op) : null;
      if (merged) { queued = ops[index] = { ...merged, id: earlier.id, at: earlier.at }; break; }
      if (!adapter.passes?.(earlier, op)) break;
    }
    if (queued === op) ops.push(op);
    saveOps();
    emit({ enqueued: op.collection });
    return queued;
  }

  // My own change reached the server: what I queued after it starts from these values, not from the older ones.
  function rebase(collection, target, values) {
    for (const [index, op] of ops.entries()) {
      if (op.collection !== collection || op.inFlight || !op.base || realId(op.target) !== target) continue;
      ops[index] = { ...op, base: Object.fromEntries(Object.entries(op.base).map(([field, value]) => [field, field in values ? values[field] : value])) };
    }
    saveOps();
  }

  function addConflict(input) {
    const conflict = { id: uuid(), at: new Date(now()).toISOString(), ...input };
    conflicts.push(conflict);
    saveConflicts();
    emit({ conflicted: input.collection });
    return conflict;
  }

  async function runSync() {
    const touched = new Set();
    let progressed = false;
    const fresh = new Map();
    const ctx = {
      request: async (path, options = {}) => {
        const response = await request(rewrite(path), { ...options, body: options.body === undefined ? undefined : rewrite(typeof options.body === "string" ? options.body : JSON.stringify(options.body)) });
        setReachable(true);
        return response;
      },
      realId, rewrite, now,
      mapId: (local, real) => { if (local && real && local !== real) { meta.ids[local] = real; saveMeta(); } },
      // Server read shared during a pass (e.g. todo list), invalidated by adapters after a write.
      cached: async (name, load) => { if (!fresh.has(name)) fresh.set(name, await load()); return fresh.get(name); },
      invalidate: (name) => fresh.delete(name),
      snapshot, setSnapshot, rebase,
    };
    while (ops.length) {
      const op = ops[0];
      const adapter = adapters[op.collection];
      if (!adapter) { addConflict({ collection: op.collection, kind: "rejected", title: op.title || "", local: op, message: "unknown-collection" }); ops.shift(); saveOps(); continue; }
      op.inFlight = true;
      let outcome;
      let isSending = false;
      try {
        if (op.replacedAnswers && adapter.isAnswering && !(await adapter.isAnswering(op, ctx))) { op.inFlight = false; break; }
        isSending = true;
        // On disk before it leaves: the page may close before the answer.
        if (adapter.isCreation?.(op) && !op.isSent) { op.isSent = true; saveOps(); }
        outcome = await adapter.replay(op, ctx);
      }
      catch (error) {
        op.inFlight = false;
        if (error?.isAnswerReplaced && isSending) {
          op.replacedAnswers = (op.replacedAnswers || 0) + 1;
          saveOps();
          const maxSends = error.isCreation ? MAX_CREATION_SENDS : adapter.maxSends?.(op) ?? Infinity;
          if (op.replacedAnswers >= maxSends) outcome = { conflict: { kind: "unconfirmed" } };
        }
        if (!outcome) {
          if (error?.network) { setReachable(false); break; }
          if (error?.retry) { meta.lastError = String(error.message || ""); break; }
          outcome = { conflict: { kind: "rejected", message: String(error?.message || error) } };
        }
      }
      op.inFlight = false;
      // isSent stays: a gateway's 502 or 504 does not prove that the server refused.
      if (outcome === "retry") break;
      if (outcome?.conflict) addConflict({ collection: op.collection, target: op.target, title: op.title || "", local: op, ...outcome.conflict });
      // The operation may have been merged while sending: only remove the one that was sent.
      const index = ops.findIndex((item) => item.id === op.id);
      if (index >= 0) ops.splice(index, 1);
      touched.add(op.collection);
      progressed = true;
      saveOps();
    }
    if (!ops.length) { meta.lastSyncAt = new Date(now()).toISOString(); meta.lastError = ""; }
    saveMeta();
    return { touched: [...touched], progressed, remaining: ops.length };
  }

  async function sync() {
    if (syncing) return syncing;
    if (!ops.length) return { touched: [], progressed: false, remaining: 0 };
    syncing = runSync();
    emit({ syncing: true });
    try { const result = await syncing; return result; }
    finally {
      syncing = null;
      emit({ synced: true });
    }
  }

  async function resolve(conflictId, choice) {
    const conflict = conflicts.find((item) => item.id === conflictId);
    if (!conflict || conflict.resolvedAt) return false;
    const adapter = adapters[conflict.collection];
    const ctx = { request: async (path, options = {}) => request(rewrite(path), { ...options, body: options.body === undefined ? undefined : rewrite(typeof options.body === "string" ? options.body : JSON.stringify(options.body)) }), realId, rewrite, now, mapId: (local, real) => { meta.ids[local] = real; saveMeta(); }, cached: async (_name, loadValue) => loadValue(), invalidate() {}, snapshot, setSnapshot };
    // mine: my version overwrites; theirs: the server's stays; both: both are kept (copy).
    if (choice === "mine" && adapter?.resolve) await adapter.resolve(conflict, choice, ctx);
    else if (choice === "both" && adapter?.keepBoth) await adapter.keepBoth(conflict, choice, ctx);
    else if (choice === "theirs" && adapter?.discard) await adapter.discard(conflict, choice, ctx);
    conflict.resolvedAt = new Date(now()).toISOString();
    conflict.choice = choice;
    // A resolved conflict stays 7 days (trace), then disappears.
    const limit = now() - 7 * 86_400_000;
    conflicts = conflicts.filter((item) => !item.resolvedAt || Date.parse(item.resolvedAt) > limit);
    saveConflicts();
    emit({ resolved: conflictId, collection: conflict.collection });
    return true;
  }

  return {
    ready, status, snapshot, setSnapshot, snapshotNames, pending, hasPending, enqueue, rebase, sync, resolve, realId, rewrite, setReachable,
    get scope() { return scope; },
    get reachable() { return reachable; },
    conflicts: (all = false) => conflicts.filter((item) => all || !item.resolvedAt),
    addConflict,
    ids: () => ({ ...meta.ids }),
    replaceOps(next) { ops = next; saveOps(); emit({}); },
    flush: () => writes,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    notify: emit,
  };
}

export const equalValue = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// Field-by-field three-way merge: what the server did not touch goes through, the rest becomes a conflict.
export function threeWay(base = {}, server = {}, mine = {}) {
  const apply = {}, clash = {};
  for (const [field, value] of Object.entries(mine)) {
    if (equalValue(server[field], value)) continue;
    if (!(field in base) || equalValue(server[field], base[field])) apply[field] = value;
    else clash[field] = { mine: value, server: server[field], base: base[field] };
  }
  return { apply, clash };
}
