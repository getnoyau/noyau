// SPDX-License-Identifier: MIT
// @getnoyau/plugin-sdk: write and unit-test Noyau plugins (docs/plugins.md).
export * as blocks from "./blocks.js";
export { storedCollection } from "./offline.js";

const TABLES = ["tools", "routes", "actions", "views", "widgets", "schedules"];
const NOYAU_PERMISSIONS = {
  "notes.list": "notes:read",
  "notes.create": "notes:write",
  "todos.list": "todos:read",
  "projects.list": "projects:read",
  "projects.links": "projects:links",
  "projects.brand": "projects:brand",
  "projects.brandFile": "projects:brand",
  "projects.designBible": "projects:brand",
  "projects.designBibleImage": "projects:brand",
  "projects.files": "projects:files",
  "projects.fileThumbnail": "projects:files",
  "projects.data": "projects:data",
  "comments.view": "projects:comments",
  "comments.log": "projects:comments",
  "comments.setNetwork": "projects:comments",
  "comments.resumeNetwork": "projects:comments",
  "comments.setPaused": "projects:comments",
  "comments.editCard": "projects:comments",
  "comments.openCard": "projects:comments",
  "comments.sendCard": "projects:comments",
  "comments.settleCard": "projects:comments",
  "comments.skipCard": "projects:comments",
  "threads.list": "threads:read",
  notify: "notifications",
};

const fail = (message, extra = {}) => Object.assign(new Error(message), extra);

// Validates the plugin object shape so typos fail fast when loading server.js.
export function definePlugin(definition) {
  if (!definition || typeof definition !== "object") throw new TypeError("definePlugin attend un objet.");
  for (const key of Object.keys(definition)) {
    // Noyau never ran agent hooks: a plugin that still lists some keeps loading.
    if (key === "hooks") continue;
    if (!TABLES.includes(key) && key !== "setup" && key !== "offline") throw new TypeError(`definePlugin : clé inconnue « ${key} ».`);
  }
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

// Same pattern rules as Noyau's plugin host ("GET /items/:id", or "/path" defaulting to GET).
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

// Shared key/value wrapper for ctx.storage (per account) and ctx.sharedStorage (instance-wide).
function kvStore(getMap) {
  return {
    get: async (key) => { const map = getMap(); return map.has(key) ? structuredClone(map.get(key)) : null; },
    set: async (key, value) => { getMap().set(key, structuredClone(value)); return null; },
    delete: async (key) => { getMap().delete(key); return null; },
    list: async () => [...getMap().keys()],
  };
}

// In-memory test bench matching Noyau's server checks (per-account storage, permissions, network allowlist, return states).
export function testPlugin(definition, { settings = {}, secrets = {}, permissions = [], fetch: fakeFetch = null, noyau = {}, profileId = "test", admin = false, files = [], projectFiles = [], thumbnail = null, video = null, web = null, capture = null, ai = null, aiEngines = [], aiAnsweredBy = null, device = { id: "device-test", label: "Appareil" }, returns = [], accountSchedules = [], now = () => Date.now() } = {}) {
  const returnStates = new Map();
  const stores = new Map();
  const shared = new Map();
  const accountSecrets = new Map();

  // files: the device files a page already sent, [{ id, name, type, size, profile }]. projectFiles: the shared ones ctx.files.fromProject finds, [{ projectId, name, type, size }].
  const deviceFiles = new Map(files.map((file) => [file.id, file]));
  const deviceFile = (profile, id) => {
    const { profile: owner = profileId, ...file } = deviceFiles.get(id) || {};
    return file.id && owner === profile ? file : null;
  };

  const storeFor = (profile) => {
    if (!stores.has(profile)) stores.set(profile, new Map());
    return stores.get(profile);
  };
  const need = (permission) => {
    if (!permissions.includes(permission)) throw fail(`Permission ${permission} non accordée.`, { code: "permission-denied" });
  };
  // As in Noyau: a file came from the device or from a project, and either permission lets the plugin use it.
  const needFiles = () => { if (!permissions.includes("projects:files")) need("files:device"); };
  const allowedHost = (url) => {
    const host = new URL(url).hostname;
    const hosts = permissions.filter((item) => item.startsWith("network:")).map((item) => item.slice(8));
    if (!hosts.some((pattern) => pattern === "*" || pattern === host || (pattern.startsWith("*.") && host.endsWith(pattern.slice(1))))) {
      throw fail(`Réseau refusé : ${host}.`, { code: "network-denied" });
    }
  };
  const handler = (table, name) => {
    const found = definition[table]?.[name];
    if (!found) throw new Error(`${table}.${name} inconnu.`);
    return typeof found === "function" ? found : found.run;
  };

  // profile === null simulates a background schedule run, where only ctx.sharedStorage is available.
  const context = (profile, paired = null) => {
    const own = () => {
      if (!profile) throw fail("Pas de compte dans une tâche de fond : utilisez ctx.sharedStorage.", { statusCode: 400 });
      return storeFor(profile);
    };
    const callNoyau = (name) => async (args = {}) => {
      need(NOYAU_PERMISSIONS[name]);
      const fake = name.split(".").reduce((value, key) => value?.[key], noyau);
      return typeof fake === "function" ? fake(args) : fake ?? null;
    };

    return {
      profile: { id: profile, admin: profile ? admin : false },
      plugin: { id: "test", version: "0.0.0" },
      settings: { ...settings },
      device: paired,
      storage: kvStore(own),
      sharedStorage: kvStore(() => { need("storage:shared"); return shared; }),
      secrets: { get: async (name) => secrets[name] ?? null },
      accountSecrets: {
        get: async (name) => { need("secrets:account"); own(); return accountSecrets.get(`${profile}\u0001${name}`) ?? null; },
        set: async (name, value) => {
          need("secrets:account");
          own();
          if (typeof value !== "string" || !value || value.length > 16_000) throw fail("Secret invalide : texte de 1 à 16000 caractères.", { statusCode: 400 });
          accountSecrets.set(`${profile}\u0001${name}`, value);
          return null;
        },
        delete: async (name) => { need("secrets:account"); own(); accountSecrets.delete(`${profile}\u0001${name}`); return null; },
      },
      returns: {
        async state() {
          need("returns");
          own();
          const state = globalThis.crypto.randomUUID().replace(/-/g, "") + globalThis.crypto.randomUUID().replace(/-/g, "");
          returnStates.set(state, { profile, expires: now() + 10 * 60_000 });
          return state;
        },
      },
      async fetch(url, init = {}) {
        allowedHost(url);
        if (init.file && !deviceFile(profile, init.file)) throw fail("This file is no longer available. Choose it again.", { code: "file-gone" });
        if (!fakeFetch) throw new Error("testPlugin : passez { fetch } pour simuler le réseau.");
        return fakeFetch(url, init);
      },
      files: {
        get: async (id) => { needFiles(); return deviceFile(profile, id); },
        delete: async (id) => { needFiles(); const found = Boolean(deviceFile(profile, id)); if (found) deviceFiles.delete(id); return found; },
        fromProject: async ({ projectId, name } = {}) => {
          need("projects:files");
          own();
          const file = projectFiles.find((item) => item.projectId === projectId && item.name === name);
          if (!file) throw fail("This file is no longer in the project's files.", { statusCode: 404, code: "not-found" });
          const id = globalThis.crypto.randomUUID();
          deviceFiles.set(id, { id, name, type: file.type, size: file.size, profile });
          return deviceFile(profile, id);
        },
      },
      schedules: { run: async (id) => { need("schedules"); await handler("schedules", id)(context(accountSchedules.includes(id) ? profile : null)); return { started: true }; } },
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
          if (new URL(url).protocol !== "https:") throw fail("Seul https:// est permis.", { code: "network-denied" });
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
          if (options.web === true) need("ai:web");
          if (options.engine != null && !["codex", "claude"].includes(options.engine)) throw fail("Unknown AI engine (codex, claude).", { statusCode: 400, code: "ai-engine" });
          if (options.engine != null && options.web !== true) throw fail("An AI engine can only be chosen with web: true.", { statusCode: 400, code: "ai-engine" });
          if (options.engine != null && !aiEngines.some(({ id }) => id === options.engine)) throw fail("This AI engine is not offered: pass it in testPlugin's { aiEngines }.", { statusCode: 400, code: "ai-engine" });
          if (!String(options.prompt || "").trim()) throw fail("prompt vide.", { statusCode: 400 });
          if (!ai) throw new Error("testPlugin : passez { ai } pour simuler ctx.ai.complete.");
          const reply = await ai({ ...options, profileId: profile });
          const answered = options.engine ? { engine: aiAnsweredBy?.(options) || options.engine } : {};
          return options.json === true ? { json: typeof reply === "string" ? JSON.parse(reply) : reply, ...answered } : { text: String(reply), ...answered };
        },
        async engines() { need("ai:complete"); return aiEngines.map((engine) => ({ ...engine })); },
      },
      noyau: {
        notes: { list: callNoyau("notes.list"), create: callNoyau("notes.create") },
        todos: { list: callNoyau("todos.list") },
        projects: { list: callNoyau("projects.list"), links: callNoyau("projects.links"), brand: callNoyau("projects.brand"), brandFile: callNoyau("projects.brandFile"), designBible: callNoyau("projects.designBible"), designBibleImage: callNoyau("projects.designBibleImage"), files: callNoyau("projects.files"), fileThumbnail: callNoyau("projects.fileThumbnail"), data: callNoyau("projects.data") },
        comments: {
          view: callNoyau("comments.view"),
          log: callNoyau("comments.log"),
          setNetwork: callNoyau("comments.setNetwork"),
          resumeNetwork: callNoyau("comments.resumeNetwork"),
          setPaused: callNoyau("comments.setPaused"),
          editCard: callNoyau("comments.editCard"),
          openCard: callNoyau("comments.openCard"),
          sendCard: callNoyau("comments.sendCard"),
          settleCard: callNoyau("comments.settleCard"),
          skipCard: callNoyau("comments.skipCard"),
        },
        threads: { list: callNoyau("threads.list") },
        notify: callNoyau("notify"),
      },
      log: () => {},
    };
  };

  return {
    tool: (name, args = {}, { as = profileId } = {}) => handler("tools", name)(args, context(as)),
    action: (name, payload = {}, { as = profileId } = {}) => handler("actions", name)(payload, context(as)),
    view: (name, payload = {}, { as = profileId } = {}) => handler("views", name)(payload, context(as)),
    widget: (name, payload = {}, { as = profileId } = {}) => handler("widgets", name)(payload, context(as)),
    // { as }: the account of a task declared with scope "account".
    schedule: (name, { as = null } = {}) => handler("schedules", name)(context(as)),
    async pull(name, query = {}, { as = profileId } = {}) {
      const collection = definition.offline?.[name];
      if (!collection) throw new Error(`offline.${name} inconnu.`);
      return (await collection.pull(query, context(as))) || [];
    },
    async push(name, ops = [], { as = profileId } = {}) {
      const collection = definition.offline?.[name];
      if (!collection?.push) throw new Error(`offline.${name}.push inconnu.`);
      const results = [];
      for (const op of ops) results.push({ id: op.id, ...((await collection.push(op, context(as))) || { status: "ok" }) });
      return results;
    },
    async route(method, path, { query = {}, body, as = profileId, device: paired = false } = {}) {
      const found = matchRoute(definition.routes, method.toUpperCase(), path);
      if (!found) return { status: 404, body: { error: "Route inconnue." } };
      if (method.toUpperCase() === "GET" && returns.includes(path)) {
        const item = returnStates.get(query?.state);
        returnStates.delete(query?.state);
        if (!item || item.profile !== as || item.expires <= now()) {
          return { status: 403, body: { error: "Retour refusé : lien expiré, déjà utilisé ou ouvert depuis un autre compte. Relancez la connexion.", code: "return-state" } };
        }
      }
      const result = await found.handler({ method, path, params: found.params, query, body }, context(as, paired ? { ...device, profileId: as } : null));
      return result && typeof result === "object" && "status" in result && "body" in result ? result : { status: 200, body: result ?? null };
    },
    storage: (profile = profileId) => Object.fromEntries(storeFor(profile)),
    sharedStorage: () => Object.fromEntries(shared),
  };
}
