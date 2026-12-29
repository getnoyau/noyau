// SPDX-License-Identifier: AGPL-3.0-only
// Sandboxed plugin worker launched by runtime.js with read-only access to its own folder,
// empty env, and line-delimited JSON-RPC over stdin/stdout (plugin console goes to stderr).
import { syncBuiltinESMExports } from "node:module";
import { pathToFileURL } from "node:url";
import net from "node:net";
import tls from "node:tls";
import dgram from "node:dgram";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import http2 from "node:http2";

const rpcWrite = process.stdout.write.bind(process.stdout);
process.stdout.write = process.stderr.write.bind(process.stderr);
for (const level of ["log", "info", "debug"]) console[level] = console.error;

// Node 20 does not block network sockets via permission flags, so lock all network builtins before loading plugin code.
const refuse = (what) => function refused() { throw Object.assign(new Error(`${what} is not allowed in a plugin: use ctx.fetch.`), { code: "ERR_PLUGIN_NETWORK" }); };
const lock = (target, keys, label) => {
  // Already locked (a prototype shared by two resolver classes) is left as is.
  for (const key of keys) if (key in target && Object.getOwnPropertyDescriptor(target, key)?.configurable !== false) Object.defineProperty(target, key, { value: refuse(`${label}.${key}`), writable: false, configurable: false });
};
lock(net, ["connect", "createConnection", "createServer"], "net");
lock(net.Socket.prototype, ["connect"], "net.Socket");
lock(tls, ["connect", "createServer"], "tls");
lock(net.Server.prototype, ["listen"], "net.Server");
lock(dgram.Socket.prototype, ["bind", "connect", "send", "sendto"], "dgram.Socket");
lock(dgram, ["createSocket", "Socket"], "dgram");
// Every resolver call sends a query, and setServers picks where: a DNS name alone carries data out.
const functions = (target) => Object.keys(target).filter((key) => typeof target[key] === "function");
for (const [module, label] of [[dns, "dns"], [dns.promises, "dns.promises"]]) {
  for (let proto = module.Resolver.prototype; proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
    lock(proto, Object.getOwnPropertyNames(proto).filter((key) => key !== "constructor"), `${label}.Resolver`);
  }
  lock(module, functions(module), label);
}
lock(http, ["request", "get", "createServer"], "http");
lock(https, ["request", "get", "createServer"], "https");
lock(http2, ["connect", "createServer", "createSecureServer"], "http2");
lock(process, ["dlopen", "binding", "_linkedBinding"], "process");
lock(globalThis, ["fetch", "WebSocket", "EventSource"], "globalThis");
syncBuiltinESMExports();

let definition = null;
let nextId = 1;
const waiting = new Map();

const send = (message) => rpcWrite(`${JSON.stringify(message)}\n`);
// Host call bound to the active server invocation (storage, secrets, network, Noyau API).
const ask = (call, method, params) => new Promise((resolve, reject) => {
  const id = `c${nextId++}`;
  waiting.set(id, { resolve, reject });
  send({ id, method, params: { ...params, call } });
});

// The pipe to Noyau is text: bytes travel as base64. 5 MB at most, checked before they are encoded.
const BODY_MAX_BYTES = 5 * 1024 * 1024;
async function encodeBody(body) {
  if (body == null) return {};
  const bytes = body instanceof Blob ? new Uint8Array(await body.arrayBuffer()) : body instanceof ArrayBuffer ? new Uint8Array(body) : ArrayBuffer.isView(body) ? new Uint8Array(body.buffer, body.byteOffset, body.byteLength) : null;
  if (!bytes) return { body: typeof body === "string" ? body : JSON.stringify(body) };
  if (bytes.length > BODY_MAX_BYTES) throw new Error("Request too large (at most 5 MB). Send a device file with its id instead.");
  return { bodyBase64: Buffer.from(bytes).toString("base64") };
}

function context(call, input) {
  const host = (method, params = {}) => ask(call, method, params);
  const noyau = (name) => (args = {}) => host("noyau", { name, args });
  return {
    profile: { id: input.context?.profileId || null, admin: input.context?.admin === true },
    plugin: { id: input.context?.pluginId, version: input.context?.version },
    // Paired device calling a route opened to devices: { id, profileId, label }, never its token.
    device: input.context?.device || null,
    settings: { ...(input.context?.settings || {}) },
    storage: {
      get: (key) => host("storage.get", { key }),
      set: (key, value) => host("storage.set", { key, value }),
      delete: (key) => host("storage.delete", { key }),
      list: () => host("storage.list"),
    },
    // Instance-wide data, the same for every account (permission storage:shared).
    sharedStorage: {
      get: (key) => host("shared.get", { key }),
      set: (key, value) => host("shared.set", { key, value }),
      delete: (key) => host("shared.delete", { key }),
      list: () => host("shared.list"),
    },
    secrets: { get: (name) => host("secrets.get", { name }) },
    // Secrets of the calling account (permission secrets:account): sealed by Noyau, never in ctx.storage.
    accountSecrets: {
      get: (name) => host("accountSecrets.get", { name }),
      set: (name, value) => host("accountSecrets.set", { name, value }),
      delete: (name) => host("accountSecrets.delete", { name }),
    },
    // Return from a third-party site (permission returns): a one-time state for this account, checked by Noyau on return.
    returns: { state: () => host("returns.state") },
    async fetch(url, init = {}) {
      const reply = await host("fetch", { url: String(url), method: init.method || (init.form ? "POST" : init.file ? "PUT" : "GET"), headers: init.headers || {}, ...(init.file ? { file: String(init.file) } : await encodeBody(init.body)), ...(init.form ? { form: init.form } : {}) });
      return new Response(reply.body ?? null, { status: reply.status, headers: reply.headers });
    },
    // Photos and videos picked in a page (noyau:upload, permission files:device): { id, name, type, size }, sent with ctx.fetch(url, { file: id }), or as one part of a form with { file: id, form: { name, fields } }.
    files: {
      get: (id) => host("files.get", { id }),
      delete: (id) => host("files.delete", { id }),
      // A copy of an image or a video of the project's shared files (permission projects:files), used like a picked one.
      fromProject: (options = {}) => host("files.fromProject", { projectId: options.projectId, name: options.name }),
    },
    // Thumbnails made by Noyau (permission media:thumbnail): bounded WebP data URL of an image from the plugin's network hosts.
    // Start one of the plugin's declared background tasks now (permission schedules): { started }.
    schedules: { run: (id) => host("schedules.run", { id: String(id) }) },
    media: {
      thumbnail: (url, options = {}) => host("media.thumbnail", { url: String(url), size: options.size, quality: options.quality, fit: options.fit }),
      video: (url) => host("media.video", { url: String(url) }),
    },
    // Read any public page (web:read) or render one of the plugin's hosts in an isolated browser (web:capture).
    web: {
      read: (url) => host("web.read", { url: String(url) }),
      capture: (url, options = {}) => host("web.capture", { url: String(url), responses: options.responses, html: options.html === true }),
    },
    // web: true lets the model search the web and read public pages (permission ai:web). engine: one of engines(), asked first.
    ai: {
      complete: (options = {}) => host("ai.complete", { system: options.system, prompt: options.prompt, json: options.json === true, maxTokens: options.maxTokens, web: options.web === true, engine: options.engine }),
      engines: () => host("ai.engines"),
    },
    noyau: {
      notes: { list: noyau("notes.list"), create: noyau("notes.create") },
      todos: { list: noyau("todos.list") },
      projects: { list: noyau("projects.list"), links: noyau("projects.links"), brand: noyau("projects.brand"), brandFile: noyau("projects.brandFile"), designBible: noyau("projects.designBible"), designBibleImage: noyau("projects.designBibleImage"), files: noyau("projects.files"), fileThumbnail: noyau("projects.fileThumbnail"), data: noyau("projects.data") },
      comments: {
        view: noyau("comments.view"),
        log: noyau("comments.log"),
        setNetwork: noyau("comments.setNetwork"),
        resumeNetwork: noyau("comments.resumeNetwork"),
        setPaused: noyau("comments.setPaused"),
        editCard: noyau("comments.editCard"),
        openCard: noyau("comments.openCard"),
        sendCard: noyau("comments.sendCard"),
        settleCard: noyau("comments.settleCard"),
        skipCard: noyau("comments.skipCard"),
      },
      threads: { list: noyau("threads.list") },
      notify: noyau("notify"),
    },
    log: (...parts) => console.error(...parts),
  };
}

function matchRoute(routes, method, path) {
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

async function invoke(call, { kind, name, input = {} }) {
  const ctx = context(call, input);
  if (kind === "tool") {
    const tool = definition.tools?.[name];
    if (!tool) throw new Error(`Unknown tool: ${name}`);
    return (typeof tool === "function" ? tool : tool.run)(input.arguments || {}, ctx);
  }
  if (kind === "route") {
    const found = matchRoute(definition.routes, String(input.method || "GET").toUpperCase(), input.path);
    if (!found) return { status: 404, body: { error: "Unknown route." } };
    const result = await found.handler({ method: input.method, path: input.path, params: found.params, query: input.query || {}, body: input.body }, ctx);
    return result && typeof result === "object" && "status" in result && "body" in result ? result : { status: 200, body: result ?? null };
  }
  if (kind === "action" || kind === "view" || kind === "widget") {
    const table = { action: definition.actions, view: definition.views, widget: definition.widgets }[kind];
    const handler = table?.[name];
    if (typeof handler !== "function") throw new Error(`Unknown ${kind}: ${name}`);
    return handler(input.payload ?? {}, ctx);
  }
  // Periodic background task (permission schedules): no account, so only ctx.sharedStorage, unless its scope is "account".
  if (kind === "schedule") {
    const handler = definition.schedules?.[name];
    if (typeof handler !== "function") throw new Error(`Unknown background task: ${name}`);
    return handler(ctx);
  }
  // Offline collection: pull() returns records; push(ops) returns per-operation status.
  if (kind === "offline") {
    const collection = definition.offline?.[name];
    if (!collection) throw new Error(`Unknown offline collection: ${name}`);
    if (input.mode === "pull") return { records: (await collection.pull?.(input.query || {}, ctx)) || [] };
    if (typeof collection.push !== "function") throw new Error(`Collection en lecture seule : ${name}`);
    const results = [];
    for (const op of Array.isArray(input.ops) ? input.ops.slice(0, 100) : []) {
      try {
        const outcome = (await collection.push(op, ctx)) || {};
        results.push({ id: op.id, status: ["ok", "conflict", "invalid"].includes(outcome.status) ? outcome.status : "ok", ...(outcome.record !== undefined ? { record: outcome.record } : {}), ...(outcome.error ? { error: String(outcome.error).slice(0, 300) } : {}) });
      } catch (error) { results.push({ id: op.id, status: "invalid", error: String(error?.message || error).slice(0, 300) }); }
    }
    return { results };
  }
  throw new Error(`Unknown call: ${kind}`);
}

async function handle(message) {
  if (typeof message.id === "string" && message.id.startsWith("c")) {
    const pending = waiting.get(message.id);
    if (!pending) return;
    waiting.delete(message.id);
    if (message.error) pending.reject(Object.assign(new Error(message.error.message), { code: message.error.code }));
    else pending.resolve(message.result);
    return;
  }
  const { id, method, params = {} } = message;
  try {
    let result;
    if (method === "init") {
      const module = await import(pathToFileURL(params.entry).href);
      definition = module.default || module;
      if (typeof definition.setup === "function") await definition.setup({ plugin: { id: params.pluginId, version: params.version } });
      const keys = (value) => Object.keys(value || {});
      result = { tools: keys(definition.tools), routes: keys(definition.routes), actions: keys(definition.actions), views: keys(definition.views), widgets: keys(definition.widgets), offline: keys(definition.offline), schedules: keys(definition.schedules) };
    } else if (method === "invoke") {
      if (!definition) throw new Error("Plugin not initialized.");
      result = await invoke(params.call, params);
    } else throw new Error(`Unknown method: ${method}`);
    send({ id, result: result === undefined ? null : result });
  } catch (error) {
    send({ id, error: { message: String(error?.message || error).slice(0, 2000), code: error?.code || null } });
  }
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    if (!line.trim()) continue;
    let message;
    try { message = JSON.parse(line); } catch { continue; }
    handle(message);
  }
});
process.stdin.on("end", () => process.exit(0));
process.on("unhandledRejection", (error) => console.error(`Unhandled rejection: ${error?.message || error}`));
