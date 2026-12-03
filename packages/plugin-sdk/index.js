// SPDX-License-Identifier: AGPL-3.0-only
// @noyau/plugin-sdk : écrire et tester un plugin Noyau (docs/plugins-guide.md).
export * as blocks from "./blocks.js";
export { storedCollection } from "./offline.js";

const TABLES = ["tools", "routes", "actions", "views", "widgets", "hooks"];

// Vérifie la forme du plugin et la renvoie telle quelle : c'est l'export par défaut du point d'entrée « server ».
export function definePlugin(definition) {
  if (!definition || typeof definition !== "object") throw new TypeError("definePlugin attend un objet.");
  for (const key of Object.keys(definition)) if (!TABLES.includes(key) && key !== "setup" && key !== "offline") throw new TypeError(`definePlugin : clé inconnue « ${key} ».`);
  for (const table of TABLES) {
    for (const [name, handler] of Object.entries(definition[table] || {})) {
      const run = table === "tools" && handler && typeof handler === "object" ? handler.run : handler;
      if (typeof run !== "function") throw new TypeError(`definePlugin : ${table}.${name} doit être une fonction.`);
    }
  }
  for (const [name, collection] of Object.entries(definition.offline || {})) {
    if (!collection || typeof collection.pull !== "function") throw new TypeError(`definePlugin : offline.${name}.pull doit être une fonction.`);
    if (collection.push !== undefined && typeof collection.push !== "function") throw new TypeError(`definePlugin : offline.${name}.push doit être une fonction.`);
  }
  return definition;
}

// Même règle que l'hôte de Noyau : « GET /items/:id » ; sans verbe, GET.
export function matchRoute(routes, method, path) {
  for (const [key, handler] of Object.entries(routes || {})) {
    const [verb, pattern] = key.includes(" ") ? key.split(/\s+/, 2) : ["GET", key];
    if (verb.toUpperCase() !== method && verb !== "*") continue;
    const names = [];
    const regex = new RegExp(`^${pattern.replace(/\/+$/, "").replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/:([a-zA-Z_]\w*)/g, (_, name) => { names.push(name); return "([^/]+)"; })}/?$`);
    const found = regex.exec(path || "/");
    if (found) return { handler, params: Object.fromEntries(names.map((name, index) => [name, decodeURIComponent(found[index + 1])])) };
  }
  return null;
}

// Banc d'essai sans Noyau : stockage en mémoire par compte, réseau et API Noyau simulés, permissions vérifiées comme sur le serveur.
export function testPlugin(definition, { settings = {}, secrets = {}, permissions = [], fetch: fakeFetch = null, noyau = {}, profileId = "test", admin = false } = {}) {
  const stores = new Map();
  const shared = new Map();
  const store = (profile) => { if (!stores.has(profile)) stores.set(profile, new Map()); return stores.get(profile); };
  const need = (permission) => { if (!permissions.includes(permission)) throw Object.assign(new Error(`Permission ${permission} non accordée.`), { code: "permission-denied" }); };
  const NOYAU = { "notes.list": "notes:read", "notes.create": "notes:write", "todos.list": "todos:read", "projects.list": "projects:read", "threads.list": "threads:read", notify: "notifications" };
  const context = (profile) => {
    const call = (name) => async (args = {}) => { need(NOYAU[name]); const fake = name.split(".").reduce((value, key) => value?.[key], noyau); return typeof fake === "function" ? fake(args) : fake ?? null; };
    return {
      profile: { id: profile, admin }, plugin: { id: "test", version: "0.0.0" }, settings: { ...settings },
      storage: {
        get: async (key) => (store(profile).has(key) ? structuredClone(store(profile).get(key)) : null),
        set: async (key, value) => { store(profile).set(key, structuredClone(value)); return null; },
        delete: async (key) => { store(profile).delete(key); return null; },
        list: async () => [...store(profile).keys()],
      },
      sharedStorage: {
        get: async (key) => { need("storage:shared"); return shared.has(key) ? structuredClone(shared.get(key)) : null; },
        set: async (key, value) => { need("storage:shared"); shared.set(key, structuredClone(value)); return null; },
        delete: async (key) => { need("storage:shared"); shared.delete(key); return null; },
        list: async () => { need("storage:shared"); return [...shared.keys()]; },
      },
      secrets: { get: async (name) => secrets[name] ?? null },
      async fetch(url, init = {}) {
        const host = new URL(url).hostname;
        const hosts = permissions.filter((item) => item.startsWith("network:")).map((item) => item.slice(8));
        if (!hosts.some((pattern) => pattern === "*" || pattern === host || (pattern.startsWith("*.") && host.endsWith(pattern.slice(1))))) throw Object.assign(new Error(`Réseau refusé : ${host}.`), { code: "network-denied" });
        if (!fakeFetch) throw new Error("testPlugin : passez { fetch } pour simuler le réseau.");
        return fakeFetch(url, init);
      },
      noyau: { notes: { list: call("notes.list"), create: call("notes.create") }, todos: { list: call("todos.list") }, projects: { list: call("projects.list") }, threads: { list: call("threads.list") }, notify: call("notify") },
      log: () => {},
    };
  };
  const handler = (table, name) => {
    const found = definition[table]?.[name];
    if (!found) throw new Error(`${table}.${name} inconnu.`);
    return typeof found === "function" ? found : found.run;
  };
  return {
    tool: (name, args = {}, { as = profileId } = {}) => handler("tools", name)(args, context(as)),
    action: (name, payload = {}, { as = profileId } = {}) => handler("actions", name)(payload, context(as)),
    view: (name, payload = {}, { as = profileId } = {}) => handler("views", name)(payload, context(as)),
    widget: (name, payload = {}, { as = profileId } = {}) => handler("widgets", name)(payload, context(as)),
    hook: (name, payload = {}, { as = profileId } = {}) => handler("hooks", name)(payload, context(as)),
    // Collection hors ligne : pull(name) et push(name, ops) comme les appelle Noyau au retour du réseau.
    async pull(name, query = {}, { as = profileId } = {}) { const collection = definition.offline?.[name]; if (!collection) throw new Error(`offline.${name} inconnu.`); return (await collection.pull(query, context(as))) || []; },
    async push(name, ops = [], { as = profileId } = {}) { const collection = definition.offline?.[name]; if (!collection?.push) throw new Error(`offline.${name}.push inconnu.`); const results = []; for (const op of ops) results.push({ id: op.id, ...((await collection.push(op, context(as))) || { status: "ok" }) }); return results; },
    async route(method, path, { query = {}, body, as = profileId } = {}) {
      const found = matchRoute(definition.routes, method.toUpperCase(), path);
      if (!found) return { status: 404, body: { error: "Route inconnue." } };
      const result = await found.handler({ method, path, params: found.params, query, body }, context(as));
      return result && typeof result === "object" && "status" in result && "body" in result ? result : { status: 200, body: result ?? null };
    },
    storage: (profile = profileId) => Object.fromEntries(store(profile)),
    sharedStorage: () => Object.fromEntries(shared),
  };
}
