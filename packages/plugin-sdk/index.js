// SPDX-License-Identifier: AGPL-3.0-only
// @noyau/plugin-sdk : écrire et tester un plugin Noyau (docs/plugins-guide.md).
export * as blocks from "./blocks.js";
export { storedCollection } from "./offline.js";

const TABLES = ["tools", "routes", "actions", "views", "widgets", "hooks", "schedules"];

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
// thumbnail: fake for ctx.media.thumbnail (url, options) => { dataUrl, … }; device: ctx.device of routes called with { device: true }.
// video, web, capture, ai: fakes for ctx.media.video(url), ctx.web.read(url), ctx.web.capture(url, options), ctx.ai.complete(options).
// returns: the manifest's contributes.returns; a GET on one of them needs a state from ctx.returns.state() of that account, as on the server.
export function testPlugin(definition, { settings = {}, secrets = {}, permissions = [], fetch: fakeFetch = null, noyau = {}, profileId = "test", admin = false, thumbnail = null, video = null, web = null, capture = null, ai = null, device = { id: "device-test", label: "Appareil" }, returns = [], now = () => Date.now() } = {}) {
  const returnStates = new Map();
  const stores = new Map();
  const shared = new Map();
  const accountSecrets = new Map();
  const store = (profile) => { if (!stores.has(profile)) stores.set(profile, new Map()); return stores.get(profile); };
  const need = (permission) => { if (!permissions.includes(permission)) throw Object.assign(new Error(`Permission ${permission} non accordée.`), { code: "permission-denied" }); };
  const NOYAU = { "notes.list": "notes:read", "notes.create": "notes:write", "todos.list": "todos:read", "projects.list": "projects:read", "threads.list": "threads:read", notify: "notifications" };
  const allowedHost = (url) => {
    const host = new URL(url).hostname;
    const hosts = permissions.filter((item) => item.startsWith("network:")).map((item) => item.slice(8));
    if (!hosts.some((pattern) => pattern === "*" || pattern === host || (pattern.startsWith("*.") && host.endsWith(pattern.slice(1))))) throw Object.assign(new Error(`Réseau refusé : ${host}.`), { code: "network-denied" });
  };
  // profile null: background task (schedules), where only sharedStorage exists, as on the server.
  const context = (profile, paired = null) => {
    const own = () => { if (!profile) throw Object.assign(new Error("Pas de compte dans une tâche de fond : utilisez ctx.sharedStorage."), { statusCode: 400 }); return store(profile); };
    const call = (name) => async (args = {}) => { need(NOYAU[name]); const fake = name.split(".").reduce((value, key) => value?.[key], noyau); return typeof fake === "function" ? fake(args) : fake ?? null; };
    return {
      profile: { id: profile, admin: profile ? admin : false }, plugin: { id: "test", version: "0.0.0" }, settings: { ...settings },
      device: paired,
      storage: {
        get: async (key) => (own().has(key) ? structuredClone(own().get(key)) : null),
        set: async (key, value) => { own().set(key, structuredClone(value)); return null; },
        delete: async (key) => { own().delete(key); return null; },
        list: async () => [...own().keys()],
      },
      sharedStorage: {
        get: async (key) => { need("storage:shared"); return shared.has(key) ? structuredClone(shared.get(key)) : null; },
        set: async (key, value) => { need("storage:shared"); shared.set(key, structuredClone(value)); return null; },
        delete: async (key) => { need("storage:shared"); shared.delete(key); return null; },
        list: async () => { need("storage:shared"); return [...shared.keys()]; },
      },
      secrets: { get: async (name) => secrets[name] ?? null },
      // Sealed by Noyau on the server; here a plain map per account, with the same rules.
      accountSecrets: {
        get: async (name) => { need("secrets:account"); own(); return accountSecrets.get(`${profile}\u0001${name}`) ?? null; },
        set: async (name, value) => {
          need("secrets:account"); own();
          if (typeof value !== "string" || !value || value.length > 16_000) throw Object.assign(new Error("Secret invalide : texte de 1 à 16000 caractères."), { statusCode: 400 });
          accountSecrets.set(`${profile}\u0001${name}`, value); return null;
        },
        delete: async (name) => { need("secrets:account"); own(); accountSecrets.delete(`${profile}\u0001${name}`); return null; },
      },
      returns: {
        async state() {
          need("returns"); own();
          const state = globalThis.crypto.randomUUID().replace(/-/g, "") + globalThis.crypto.randomUUID().replace(/-/g, "");
          returnStates.set(state, { profile, expires: now() + 10 * 60_000 });
          return state;
        },
      },
      async fetch(url, init = {}) {
        allowedHost(url);
        if (!fakeFetch) throw new Error("testPlugin : passez { fetch } pour simuler le réseau.");
        return fakeFetch(url, init);
      },
      // Runs the task right away and waits for it, so a test sees its effects.
      schedules: { run: async (id) => { need("schedules"); await handler("schedules", id)(context(null)); return { started: true }; } },
      media: {
        async thumbnail(url, options = {}) {
          need("media:thumbnail");
          allowedHost(url);
          if (!thumbnail) throw new Error("testPlugin : passez { thumbnail } pour simuler les vignettes.");
          return thumbnail(String(url), options);
        },
        async video(url) {
          need("media:video");
          allowedHost(url);
          if (!video) throw new Error("testPlugin : passez { video } pour simuler ctx.media.video.");
          return video(String(url));
        },
      },
      web: {
        async read(url) {
          need("web:read");
          if (new URL(url).protocol !== "https:") throw Object.assign(new Error("Seul https:// est permis."), { code: "network-denied" });
          if (!web) throw new Error("testPlugin : passez { web } pour simuler ctx.web.read.");
          return web(String(url));
        },
        async capture(url, options = {}) {
          need("web:capture");
          allowedHost(url);
          if (!capture) throw new Error("testPlugin : passez { capture } pour simuler ctx.web.capture.");
          return capture(String(url), options);
        },
      },
      ai: {
        async complete(options = {}) {
          need("ai:complete");
          if (!String(options.prompt || "").trim()) throw Object.assign(new Error("prompt vide."), { statusCode: 400 });
          if (!ai) throw new Error("testPlugin : passez { ai } pour simuler ctx.ai.complete.");
          const reply = await ai({ ...options, profileId: profile });
          return options.json === true ? { json: typeof reply === "string" ? JSON.parse(reply) : reply } : { text: String(reply) };
        },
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
    // Background task as Noyau runs it: no account, so ctx.storage throws and ctx.sharedStorage is the place.
    schedule: (name) => handler("schedules", name)(context(null)),
    // Collection hors ligne : pull(name) et push(name, ops) comme les appelle Noyau au retour du réseau.
    async pull(name, query = {}, { as = profileId } = {}) { const collection = definition.offline?.[name]; if (!collection) throw new Error(`offline.${name} inconnu.`); return (await collection.pull(query, context(as))) || []; },
    async push(name, ops = [], { as = profileId } = {}) { const collection = definition.offline?.[name]; if (!collection?.push) throw new Error(`offline.${name}.push inconnu.`); const results = []; for (const op of ops) results.push({ id: op.id, ...((await collection.push(op, context(as))) || { status: "ok" }) }); return results; },
    // { device: true } calls the route as a paired device would (ctx.device set).
    async route(method, path, { query = {}, body, as = profileId, device: paired = false } = {}) {
      const found = matchRoute(definition.routes, method.toUpperCase(), path);
      if (!found) return { status: 404, body: { error: "Route inconnue." } };
      if (method.toUpperCase() === "GET" && returns.includes(path)) {
        const item = returnStates.get(query?.state);
        returnStates.delete(query?.state);
        if (!item || item.profile !== as || item.expires <= now()) return { status: 403, body: { error: "Retour refusé : lien expiré, déjà utilisé ou ouvert depuis un autre compte. Relancez la connexion.", code: "return-state" } };
      }
      const result = await found.handler({ method, path, params: found.params, query, body }, context(as, paired ? { ...device, profileId: as } : null));
      return result && typeof result === "object" && "status" in result && "body" in result ? result : { status: 200, body: result ?? null };
    },
    storage: (profile = profileId) => Object.fromEntries(store(profile)),
    sharedStorage: () => Object.fromEntries(shared),
  };
}
