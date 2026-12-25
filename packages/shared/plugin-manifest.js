// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// Single validator of the noyau-plugin.json manifest: server, SDK and registry CI (docs/plugins.md).
export const MANIFEST_FILE = "noyau-plugin.json";
export const MANIFEST_VERSION = 1;
export const PLUGIN_ID = /^[a-z0-9][a-z0-9-]{1,40}$/;
export const RESERVED_PREFIX = "noyau-";
const NAME = /^[a-z][a-z0-9_]{0,47}$/;
const LOCAL_ID = /^[a-z0-9][a-z0-9-]{0,40}$/;
const OFFLINE_ROUTE = /^\/[a-zA-Z0-9._~-]+(?:\/[a-zA-Z0-9._~-]+)*$/;
const HOST = /^(?:\*|(?:\*\.)?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)$/;

// Closed permissions: label shown to the admin before accepting, and risk level.
export const PERMISSIONS = {
  "notes:read": { label: "Read notes", risk: "medium" },
  "notes:write": { label: "Create and edit notes", risk: "medium" },
  "todos:read": { label: "Read tasks", risk: "low" },
  "todos:write": { label: "Create and edit tasks", risk: "medium" },
  "calendar:read": { label: "Read calendar", risk: "low" },
  "projects:read": { label: "Read project list", risk: "low" },
  "projects:links": { label: "Find links to chosen sites in project folders (only the links are read out)", risk: "medium" },
  "projects:brand": { label: "Read the colours, fonts, logos and brand documents found in project folders, and the images their design bible cites", risk: "medium" },
  "projects:data": { label: "Read the data file your agents write for this plugin in project folders", risk: "low" },
  "projects:files": { label: "See the images and videos in the shared files of your projects, and use the ones you pick", risk: "medium" },
  "projects:comments": { label: "View your Useful comments queue and history, edit or send comments, change daily limits and modes (Noyau itself asks you before anything becomes automatic), and pause or resume commenting on your projects", risk: "high" },
  "threads:read": { label: "Read agent threads", risk: "medium" },
  "threads:send": { label: "Send messages to agents", risk: "high" },
  "agents:configure": { label: "Modify agent launch settings (variables, instructions, MCP servers)", risk: "high" },
  "agents:approve": { label: "Respond to agent permission requests", risk: "critical" },
  providers: { label: "Add agent engines", risk: "high" },
  notifications: { label: "Send you notifications", risk: "low" },
  "storage:large": { label: "Store up to 50 MB of data per account", risk: "low" },
  "storage:shared": { label: "Keep data shared across all accounts on the instance", risk: "medium" },
  "storage:device": { label: "Keep up to 5 MB of cached data on the device", risk: "low" },
  "secrets:account": { label: "Store per-account secrets (keys, tokens): encrypted by Noyau, isolated per plugin and per account, erased on uninstall, never exported", risk: "high" },
  "files:device": { label: "Receive the photos and videos you pick in its pages", risk: "low" },
  sharing: { label: "Open the sharing dialog (list of accounts on the instance)", risk: "medium" },
  schedules: { label: "Run periodic background tasks", risk: "low" },
  devices: { label: "Pair devices via revocable token, opening chosen routes without a session", risk: "high" },
  "voice:read": { label: "Let the voice assistant open its pages at a tab or filter and read the figures it declares", risk: "low" },
  returns: { label: "Receive callbacks from a third-party site (bank, OAuth login) on chosen GET routes, on behalf of the signed-in account", risk: "medium" },
  "media:thumbnail": { label: "Create thumbnails of images downloaded from its network hosts", risk: "low" },
  "media:video": { label: "Read title, description, and subtitles of public videos (YouTube, TikTok, Instagram) from its network hosts", risk: "medium" },
  "web:read": { label: "Read text from any public web page (respecting robots.txt)", risk: "medium" },
  "web:capture": { label: "Open a page from its network hosts in an isolated browser and capture responses", risk: "high" },
  "ai:complete": { label: "Send text to Noyau's AI model on behalf of the active account", risk: "critical" },
  "ai:web": { label: "Let Noyau's AI search the web and read public pages while it answers (search and page reading only, no other tool, no sign-in)", risk: "high" },
};
export const NETWORK_PREFIX = "network:";
// Photos and videos a frame page hands to its server (noyau:upload).
export const DEVICE_FILE_LIMITS = { image: 20_000_000, video: 100_000_000 };
export const DEVICE_FILE_MAX_BYTES = Math.max(...Object.values(DEVICE_FILE_LIMITS));
// Remote images a frame page may show: its exact network hosts over https. No wildcard host, and none at all with
// network:*, which would let a page beacon to any site.
export function frameImageSources(permissions = []) {
  const hosts = permissions.filter((permission) => typeof permission === "string" && permission.startsWith(NETWORK_PREFIX)).map((permission) => permission.slice(NETWORK_PREFIX.length));
  if (hosts.includes("*")) return [];
  return [...new Set(hosts.filter((host) => /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/.test(host) && host.includes(".")))].map((host) => `https://${host}`);
}
export function withFrameImages(policy, permissions) {
  const sources = frameImageSources(permissions);
  return sources.length ? policy.replace(/(^|;\s*)img-src ([^;]*)/, (_match, lead, value) => `${lead}img-src ${value} ${sources.join(" ")}`) : policy;
}
// Text types a plugin may hand over as a file (route replies, noyau:download with content).
export const TEXT_FILE_TYPES = ["text/plain", "text/calendar", "text/csv", "text/markdown"];
// Images a page may hand over as a base64 data URL with noyau:download (a logo, an avatar).
export const IMAGE_FILE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"];
export const DOWNLOAD_IMAGE_MAX_BYTES = 8 * 1024 * 1024;

export const CONTRIBUTION_KINDS = ["tools", "views", "widgets", "panels", "commands", "slashCommands", "composer", "threadItems", "automations", "settings", "agents", "themes", "offline", "schedules", "devices", "returns", "connections", "voice"];
export const HOOKS = ["agent.create.before", "agent.open.before", "agent.turn.after", "agent.permission.before", "agent.close.after", "thread.archive.after"];
export const HOOK_PERMISSION = { "agent.create.before": "agents:configure", "agent.open.before": "agents:configure", "agent.turn.after": "threads:send", "agent.permission.before": "agents:approve", "agent.close.after": "threads:read", "thread.archive.after": "threads:read" };
const SETTING_TYPES = ["text", "number", "boolean", "time", "select", "secret"];
const NAV = ["sidebar", "more", "none"];
const SIZES = ["small", "medium", "large"];
const SPDX = /^[A-Za-z0-9.+-]{2,40}(?: (?:OR|AND|WITH) [A-Za-z0-9.+-]{2,40})*$/;

export function permissionInfo(permission) {
  if (PERMISSIONS[permission]) return { id: permission, ...PERMISSIONS[permission] };
  if (permission.startsWith(NETWORK_PREFIX)) {
    const host = permission.slice(NETWORK_PREFIX.length);
    return { id: permission, label: host === "*" ? "Access any website" : `Access ${host}`, risk: host === "*" ? "critical" : "medium" };
  }
  return null;
}

// --- Minimal SemVer (x.y.z[-pre] versions, ranges ^ ~ >= > <= < = x and ||) ---
export function parseVersion(text) {
  const match = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:-([0-9A-Za-z.-]{1,40}))?(?:\+[0-9A-Za-z.-]{1,40})?$/.exec(String(text || "").trim());
  return match ? { major: +match[1], minor: +match[2], patch: +match[3], pre: match[4] || "" } : null;
}

export function compareVersions(a, b) {
  const left = typeof a === "string" ? parseVersion(a) : a, right = typeof b === "string" ? parseVersion(b) : b;
  for (const key of ["major", "minor", "patch"]) if (left[key] !== right[key]) return left[key] < right[key] ? -1 : 1;
  if (left.pre === right.pre) return 0;
  if (!left.pre) return 1;
  if (!right.pre) return -1;
  return left.pre < right.pre ? -1 : 1;
}

function partial(text) {
  const match = /^v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9A-Za-z.-]+))?$/.exec(text);
  if (!match) return null;
  const parts = [match[1], match[2], match[3]].map((part) => (part === undefined || /[xX*]/.test(part) ? null : +part));
  return { parts, pre: match[4] || "" };
}

function comparators(token) {
  const match = /^(\^|~|>=|<=|>|<|=)?(.+)$/.exec(token);
  const op = match[1] || "", value = partial(match[2]);
  if (!value) return null;
  const [major, minor, patch] = value.parts;
  const v = (a, b, c, pre = "") => ({ major: a, minor: b, patch: c, pre });
  if (major === null) return op === "<" || op === ">" ? [["<", v(0, 0, 0)]] : [];
  const full = minor !== null && patch !== null;
  const low = v(major, minor ?? 0, patch ?? 0, full ? value.pre : "");
  const upper = minor === null ? v(major + 1, 0, 0) : patch === null ? v(major, minor + 1, 0) : null;
  if (op === "^") {
    const top = major > 0 || minor === null ? v(major + 1, 0, 0) : minor > 0 || patch === null ? v(0, minor + 1, 0) : v(0, 0, patch + 1);
    return [[">=", low], ["<", top]];
  }
  if (op === "~") return [[">=", low], ["<", minor === null ? v(major + 1, 0, 0) : v(major, minor + 1, 0)]];
  if (op === ">=") return [[">=", low]];
  if (op === "<") return [["<", low]];
  if (op === ">") return upper ? [[">=", upper]] : [[">", low]];
  if (op === "<=") return upper ? [["<", upper]] : [["<=", low]];
  return upper ? [[">=", low], ["<", upper]] : [["=", low]];
}

export function parseRange(text) {
  const alternatives = String(text || "").trim().split("||").map((part) => part.trim());
  const sets = [];
  for (const alternative of alternatives) {
    const tokens = alternative ? alternative.replace(/(>=|<=|>|<|=|\^|~)\s+/g, "$1").split(/\s+/) : ["*"];
    const set = [];
    for (const token of tokens) {
      const parsed = comparators(token);
      if (!parsed) return null;
      set.push(...parsed);
    }
    sets.push(set);
  }
  return sets;
}

export function satisfies(version, range) {
  const parsed = typeof version === "string" ? parseVersion(version) : version;
  const sets = typeof range === "string" ? parseRange(range) : range;
  if (!parsed || !sets) return false;
  const test = { "<": (c) => c < 0, "<=": (c) => c <= 0, ">": (c) => c > 0, ">=": (c) => c >= 0, "=": (c) => c === 0 };
  return sets.some((set) => set.every(([op, bound]) => test[op](compareVersions(parsed, bound))));
}

// --- Validation ---
const text = (value, max) => (typeof value === "string" && value.trim() && value.trim().length <= max ? value.trim() : null);

function validateList(list, kind, errors, check) {
  if (list === undefined) return [];
  if (!Array.isArray(list) || list.length > 50) { errors.push(`contributes.${kind} must be a list (at most 50).`); return []; }
  const seen = new Set();
  return list.map((item, index) => {
    const where = `contributes.${kind}[${index}]`;
    if (!item || typeof item !== "object") { errors.push(`${where} is invalid.`); return null; }
    const result = check(item, where);
    const key = result?.id ?? result?.name;
    if (key !== undefined) { if (seen.has(key)) errors.push(`${where}: duplicate "${key}".`); seen.add(key); }
    return result;
  }).filter(Boolean);
}

function idTitle(item, where, errors, extra = {}) {
  const id = LOCAL_ID.test(item.id || "") ? item.id : null;
  const title = text(item.title, 60);
  if (!id) errors.push(`${where}.id is invalid (lowercase letters, digits, hyphens).`);
  if (!title) errors.push(`${where}.title is missing (at most 60 characters).`);
  return id && title ? { id, title, ...extra } : null;
}

function validateContributes(input, errors, warnings) {
  if (input === undefined) return {};
  if (!input || typeof input !== "object" || Array.isArray(input)) { errors.push("contributes must be an object."); return {}; }
  for (const key of Object.keys(input)) if (!CONTRIBUTION_KINDS.includes(key)) warnings.push(`Unknown contributes.${key}, ignored.`);
  const out = {};
  out.tools = validateList(input.tools, "tools", errors, (item, where) => {
    const name = NAME.test(item.name || "") ? item.name : null;
    const description = text(item.description, 500);
    if (!name) errors.push(`${where}.name is invalid (snake_case, at most 48 characters).`);
    if (!description) errors.push(`${where}.description is missing.`);
    const inputSchema = item.inputSchema ?? { type: "object", properties: {} };
    if (!inputSchema || inputSchema.type !== "object") errors.push(`${where}.inputSchema must be a JSON Schema of type object.`);
    return name && description ? { name, description, inputSchema } : null;
  });
  out.views = validateList(input.views, "views", errors, (item, where) => {
    const nav = item.nav ?? "sidebar", kind = item.kind ?? "blocks";
    if (!NAV.includes(nav)) errors.push(`${where}.nav must be one of ${NAV.join(", ")}.`);
    if (!["blocks", "frame", "builtin"].includes(kind)) errors.push(`${where}.kind must be blocks, frame, or builtin.`);
    const entry = kind === "frame" ? text(item.entry, 200) : null;
    if (kind === "frame" && (!entry || entry.startsWith("/") || entry.split(/[\\/]/).includes("..") || !/\.html?$/i.test(entry))) errors.push(`${where}.entry must be a .html file relative to the plugin.`);
    return idTitle(item, where, errors, { icon: text(item.icon, 40) || "app", nav, kind, ...(entry ? { entry } : {}), ...(Array.isArray(item.aliases) ? { aliases: item.aliases.filter((alias) => LOCAL_ID.test(alias)).slice(0, 10) } : {}), ...(text(item.subtitle, 80) ? { subtitle: text(item.subtitle, 80) } : {}) });
  });
  out.widgets = validateList(input.widgets, "widgets", errors, (item, where) => {
    const size = item.size ?? "medium";
    if (!SIZES.includes(size)) errors.push(`${where}.size must be one of ${SIZES.join(", ")}.`);
    return idTitle(item, where, errors, { size, ...(text(item.view, 40) ? { view: item.view } : {}), ...(text(item.icon, 40) ? { icon: item.icon } : {}) });
  });
  out.panels = validateList(input.panels, "panels", errors, (item, where) => idTitle(item, where, errors, { location: ["thread", "note", "project"].includes(item.location) ? item.location : "thread" }));
  out.commands = validateList(input.commands, "commands", errors, (item, where) => idTitle(item, where, errors));
  out.slashCommands = validateList(input.slashCommands, "slashCommands", errors, (item, where) => {
    const name = /^[a-z][a-z0-9-]{0,30}$/.test(item.name || "") ? item.name : null;
    if (!name) errors.push(`${where}.name is invalid.`);
    return name ? { name, description: text(item.description, 120) || "" } : null;
  });
  out.settings = validateList(input.settings, "settings", errors, (item, where) => {
    const key = /^[a-zA-Z][a-zA-Z0-9_]{0,40}$/.test(item.key || "") ? item.key : null;
    const label = text(item.label, 80);
    if (!key) errors.push(`${where}.key is invalid.`);
    if (!label) errors.push(`${where}.label is missing.`);
    if (!SETTING_TYPES.includes(item.type)) errors.push(`${where}.type must be one of ${SETTING_TYPES.join(", ")}.`);
    if (item.type === "secret" && item.default !== undefined) errors.push(`${where}: a secret cannot have a default value.`);
    const options = item.type === "select" ? (Array.isArray(item.options) ? item.options.map(String).slice(0, 30) : []) : undefined;
    if (item.type === "select" && !options.length) errors.push(`${where}.options are missing.`);
    return key && label ? { key, label, type: item.type, ...(item.default !== undefined ? { default: item.default } : {}), ...(options ? { options } : {}), ...(item.scope === "device" ? { scope: "device" } : {}) } : null;
  });
  if (input.agents !== undefined) {
    const agents = input.agents && typeof input.agents === "object" ? input.agents : {};
    const hooks = Array.isArray(agents.hooks) ? agents.hooks : [];
    for (const hook of hooks) if (!HOOKS.includes(hook)) errors.push(`contributes.agents.hooks: unknown hook "${hook}".`);
    out.agents = { hooks: hooks.filter((hook) => HOOKS.includes(hook)), mcpServers: Array.isArray(agents.mcpServers) ? agents.mcpServers.slice(0, 10) : [], providers: Array.isArray(agents.providers) ? agents.providers.slice(0, 10) : [] };
  }
  if (input.offline !== undefined) out.offline = validateOffline(input.offline, out, errors);
  if (input.schedules !== undefined) out.schedules = validateSchedules(input.schedules, errors);
  if (input.devices !== undefined) out.devices = validateDevices(input.devices, errors);
  if (input.returns !== undefined) out.returns = validateReturns(input.returns, errors);
  if (input.connections !== undefined) out.connections = validateConnections(input.connections, errors);
  if (input.voice !== undefined) out.voice = validateVoice(input.voice, (out.views || []).map((view) => view.id), errors);
  for (const key of ["composer", "threadItems", "automations", "themes"]) if (input[key] !== undefined) out[key] = input[key];
  for (const key of Object.keys(out)) if (Array.isArray(out[key]) && !out[key].length && input[key] === undefined) delete out[key];
  return out;
}

// contributes.offline: views and actions usable without network, synchronized collections (docs/offline.md).
function validateOffline(input, out, errors) {
  if (!input || typeof input !== "object" || Array.isArray(input)) { errors.push("contributes.offline must be an object."); return {}; }
  const ids = (list, where, known) => {
    if (list === undefined) return [];
    if (!Array.isArray(list)) { errors.push(`contributes.offline.${where} must be a list.`); return []; }
    const clean = [];
    for (const item of list.slice(0, 50)) {
      if (typeof item !== "string" || !(where === "actions" ? NAME.test(item) || LOCAL_ID.test(item) : LOCAL_ID.test(item))) errors.push(`contributes.offline.${where}: invalid "${item}".`);
      else if (known && !known.includes(item)) errors.push(`contributes.offline.views: view "${item}" is not declared in contributes.views.`);
      else if (!clean.includes(item)) clean.push(item);
    }
    return clean;
  };
  const views = ids(input.views, "views", (out.views || []).filter((view) => view.kind !== "builtin").map((view) => view.id));
  const actions = ids(input.actions, "actions");
  // GET routes whose last reply is kept on the device and served while offline.
  const routes = [];
  for (const item of Array.isArray(input.routes) ? input.routes.slice(0, 20) : input.routes === undefined ? [] : (errors.push("contributes.offline.routes must be a list."), [])) {
    if (typeof item !== "string" || !OFFLINE_ROUTE.test(item) || item.split("/").includes("..")) errors.push(`contributes.offline.routes: invalid "${item}" (GET path, e.g. /events).`);
    else if (!routes.includes(item)) routes.push(item);
  }
  const collections = [];
  for (const [index, item] of (Array.isArray(input.collections) ? input.collections : input.collections === undefined ? [] : (errors.push("contributes.offline.collections must be a list."), [])).slice(0, 20).entries()) {
    const name = LOCAL_ID.test(item?.name || "") ? item.name : null;
    if (!name) { errors.push(`contributes.offline.collections[${index}].name is invalid.`); continue; }
    if (collections.some((entry) => entry.name === name)) { errors.push(`contributes.offline.collections: duplicate "${name}".`); continue; }
    collections.push({ name, title: text(item.title, 60) || name });
  }
  return { views, actions, collections, ...(routes.length ? { routes } : {}) };
}

// contributes.schedules: background tasks launched by Noyau, one at a time, every 15 min to 7 days.
// scope "account" runs the task once per account that uses the plugin, with that account's ctx.storage and secrets.
export const SCHEDULE_SCOPES = ["instance", "account"];
export const SCHEDULE_EVERY = /^([1-9]\d{0,3})(m|h|d)$/;
export const scheduleMs = (every) => { const found = SCHEDULE_EVERY.exec(String(every || "")); return found ? Number(found[1]) * { m: 60_000, h: 3_600_000, d: 86_400_000 }[found[2]] : null; };
function validateSchedules(input, errors) {
  if (!Array.isArray(input) || input.length > 10) { errors.push("contributes.schedules must be a list (at most 10)."); return []; }
  const out = [];
  for (const [index, item] of input.entries()) {
    const where = `contributes.schedules[${index}]`;
    const id = LOCAL_ID.test(String(item?.id || "")) ? item.id : null;
    const ms = scheduleMs(item?.every);
    if (!id) errors.push(`${where}.id is invalid (lowercase letters, digits, hyphens).`);
    else if (out.some((entry) => entry.id === id)) errors.push(`${where}: duplicate "${id}".`);
    if (!ms || ms < 15 * 60_000 || ms > 7 * 86_400_000) errors.push(`${where}.every must be between 15m and 7d (e.g. 6h).`);
    if (item?.scope !== undefined && !SCHEDULE_SCOPES.includes(item.scope)) errors.push(`${where}.scope must be one of ${SCHEDULE_SCOPES.join(", ")}.`);
    if (id && ms) out.push({ id, every: item.every, ...(item.scope === "account" ? { scope: "account" } : {}), ...(text(item.title, 60) ? { title: item.title.trim() } : {}) });
  }
  return out;
}

// contributes.devices: routes open to paired devices (revocable token), and only those.
const DEVICE_ROUTE = /^(GET|POST|PUT|PATCH|DELETE) (\/|\/(?::?[a-zA-Z0-9._~-]+)(?:\/:?[a-zA-Z0-9._~-]+)*)$/;
function validateDevices(input, errors) {
  if (!input || typeof input !== "object" || Array.isArray(input)) { errors.push("contributes.devices must be an object."); return { routes: [] }; }
  const list = Array.isArray(input.routes) ? input.routes : [];
  if (!list.length || list.length > 20) errors.push('contributes.devices.routes must list 1 to 20 routes (e.g. "POST /sync").');
  const routes = [];
  for (const item of list.slice(0, 20)) {
    if (typeof item !== "string" || !DEVICE_ROUTE.test(item) || item.split("/").includes("..")) errors.push(`contributes.devices.routes: invalid "${item}" (e.g. "GET /", "POST /sync").`);
    else if (!routes.includes(item)) routes.push(item);
  }
  return { routes, ...(text(input.label, 60) ? { label: input.label.trim() } : {}) };
}

// contributes.returns: GET routes where a third-party site sends the browser back (bank return, OAuth), e.g. "/oauth/callback".
const RETURN_ROUTE = /^(\/[a-zA-Z0-9._~-]+)+$/;
function validateReturns(input, errors) {
  const list = Array.isArray(input) ? input : [];
  if (!list.length || list.length > 5) errors.push('contributes.returns must list 1 to 5 GET routes (e.g. "/oauth/callback").');
  const routes = [];
  for (const item of list.slice(0, 5)) {
    if (typeof item !== "string" || !RETURN_ROUTE.test(item) || item.split("/").some((part) => part === "." || part === "..")) errors.push(`contributes.returns: invalid "${item}" (fixed GET path, e.g. /oauth/callback).`);
    else if (!routes.includes(item)) routes.push(item);
  }
  return routes;
}

// contributes.voice: what the voice assistant may do with the plugin, declared so the host stays generic (docs: apps/server/voice-assistant/README.md).
//   links:   deep links into the plugin's views: { id, view, title, aliases?, params: { tab: ["overview","calendar"], project: "project", range: "range?" } }
//   queries: read-only GET routes the assistant may call: { id, description, route: "GET /voice/figures", params: {...}, returns?: "short text describing the reply" }
// Param types: "project" | "date" | "range" | "text" | "number" | an array of allowed strings (enum); a trailing "?" makes it optional.
// A "range" reaches the plugin as from=YYYY-MM-DD, to=YYYY-MM-DD (inclusive) and days=N; never as range=.
export const VOICE_PARAM_TYPES = ["project", "date", "range", "text", "number"];
const VOICE_ROUTE = /^GET (?:\/[a-zA-Z0-9._~-]+)+$/;
const PARAM_NAME = /^[a-zA-Z][a-zA-Z0-9_]{0,30}$/;
function voiceParams(input, where, errors) {
  if (input === undefined) return {};
  if (!input || typeof input !== "object" || Array.isArray(input)) { errors.push(`${where}.params must be an object.`); return {}; }
  const entries = Object.entries(input);
  if (entries.length > 12) errors.push(`${where}.params may declare at most 12 parameters.`);
  const params = {};
  for (const [name, spec] of entries.slice(0, 12)) {
    if (!PARAM_NAME.test(name)) { errors.push(`${where}.params: invalid parameter name "${name}".`); continue; }
    if (Array.isArray(spec)) {
      const values = spec.filter((value) => typeof value === "string" && value.trim() && value.length <= 40).map((value) => value.trim());
      if (!values.length || values.length > 30 || values.length !== spec.length) errors.push(`${where}.params.${name}: an enum lists 1 to 30 short strings.`);
      else params[name] = { type: "enum", values, required: true };
      continue;
    }
    const required = typeof spec === "string" && !spec.endsWith("?");
    const type = typeof spec === "string" ? spec.replace(/\?$/, "") : "";
    if (!VOICE_PARAM_TYPES.includes(type)) errors.push(`${where}.params.${name}: type must be one of ${VOICE_PARAM_TYPES.join(", ")}, or a list of allowed strings.`);
    else params[name] = { type, required };
  }
  return params;
}
function validateVoice(input, views, errors) {
  if (!input || typeof input !== "object" || Array.isArray(input)) { errors.push("contributes.voice must be an object."); return {}; }
  const links = validateList(input.links, "voice.links", errors, (item, where) => {
    const checked = idTitle(item, where, errors, {});
    if (!checked) return null;
    if (!views.includes(item.view)) errors.push(`${where}.view "${item.view}" is not declared in contributes.views.`);
    const aliases = Array.isArray(item.aliases) ? item.aliases.filter((alias) => typeof alias === "string" && alias.trim() && alias.length <= 60).map((alias) => alias.trim()).slice(0, 10) : [];
    return { ...checked, view: item.view, ...(aliases.length ? { aliases } : {}), params: voiceParams(item.params, where, errors) };
  });
  const queries = validateList(input.queries, "voice.queries", errors, (item, where) => {
    const id = LOCAL_ID.test(item.id || "") ? item.id : null;
    const description = text(item.description, 300);
    if (!id) errors.push(`${where}.id is invalid (lowercase letters, digits, hyphens).`);
    if (!description) errors.push(`${where}.description is missing (at most 300 characters): the assistant reads it to know when to call the query.`);
    const route = typeof item.route === "string" && VOICE_ROUTE.test(item.route) && !item.route.split("/").some((part) => part === "." || part === "..") ? item.route : null;
    if (!route) errors.push(`${where}.route is invalid (fixed GET path, e.g. "GET /voice/figures").`);
    return id && description && route ? { id, description, route, params: voiceParams(item.params, where, errors), ...(text(item.returns, 200) ? { returns: item.returns.trim() } : {}) } : null;
  });
  if (links.length > 20) errors.push("contributes.voice.links lists at most 20 deep links.");
  if (queries.length > 20) errors.push("contributes.voice.queries lists at most 20 queries.");
  return { links, queries };
}

// contributes.connections: services the plugin links with one secret. Noyau sends the value to this route, in this body field,
// once the account's owner allows it: { id: "zernio", title: "Zernio", route: "PUT /connections/zernio", field: "key" }.
const CONNECTION_ROUTE = /^(?:POST|PUT) (?:\/[a-zA-Z0-9._~-]+)+$/;
function validateConnections(input, errors) {
  if (Array.isArray(input) && input.length > 20) errors.push("contributes.connections must list at most 20 services.");
  return validateList(input, "connections", errors, (item, where) => {
    const isRoute = typeof item.route === "string" && CONNECTION_ROUTE.test(item.route) && !item.route.split("/").some((part) => part === "." || part === "..");
    if (!isRoute) errors.push(`${where}.route is invalid (fixed POST or PUT path, e.g. "PUT /connections/zernio").`);
    const isField = /^[a-zA-Z][a-zA-Z0-9_]{0,40}$/.test(item.field || "");
    if (!isField) errors.push(`${where}.field is invalid (name of the body field that receives the secret).`);
    // create: a service whose key an agent can make (access-services.js). One this Noyau does not know installs too, without the offer.
    if (item.create !== undefined && !(typeof item.create === "string" && LOCAL_ID.test(item.create))) errors.push(`${where}.create is invalid (id of a service, e.g. "zernio").`);
    return idTitle(item, where, errors, { route: item.route, field: item.field, ...(item.create === undefined ? {} : { create: item.create }) });
  });
}
export function connectionRoute(connection) {
  const [method, path] = connection.route.split(" ");
  return { method, path };
}

// Returns { ok, errors, warnings, manifest }; manifest is the cleaned version, to be used only if ok.
// official: package from the signed Noyau catalogue, hosted under the getnoyau organisation, so the reserved prefix is allowed.
export function validateManifest(input, { bundled = false, official = false } = {}) {
  const errors = [], warnings = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, errors: ["The manifest must be a JSON object."], warnings, manifest: null };
  if (input.manifestVersion !== MANIFEST_VERSION) errors.push(`manifestVersion must be ${MANIFEST_VERSION}.`);
  const id = PLUGIN_ID.test(input.id || "") ? input.id : null;
  if (!id) errors.push("id is invalid: 2 to 41 characters, lowercase letters, digits, and hyphens.");
  else if (id.startsWith(RESERVED_PREFIX) && !bundled && !official) errors.push(`The "${RESERVED_PREFIX}" prefix is reserved for built-in plugins.`);
  const name = text(input.name, 60);
  if (!name) errors.push("Missing name (at most 60 characters).");
  if (!parseVersion(input.version)) errors.push("version must follow SemVer (e.g. 1.2.0).");
  const description = text(input.description, 300) || "";
  const author = typeof input.author === "string" ? { name: text(input.author, 80) } : input.author && typeof input.author === "object" ? { name: text(input.author.name, 80), ...(text(input.author.url, 300) ? { url: input.author.url } : {}) } : null;
  if (!author?.name) errors.push("Missing author.name.");
  const license = text(input.license, 120);
  if (!license || !SPDX.test(license)) errors.push("license must be an SPDX identifier (e.g. MIT, Apache-2.0).");
  if (!text(input.noyau, 80) || !parseRange(input.noyau)) errors.push("noyau must be a SemVer compatibility range (e.g. >=0.228.0 <1.0.0).");
  const availability = input.availability ?? "admins";
  if (!["admins", "members"].includes(availability)) errors.push("availability must be admins or members.");
  const permissions = Array.isArray(input.permissions) ? [...new Set(input.permissions)] : input.permissions === undefined ? [] : null;
  if (!permissions) errors.push("permissions must be a list.");
  for (const permission of permissions || []) {
    if (typeof permission !== "string" || !permissionInfo(permission)) errors.push(`Unknown permission: "${permission}".`);
    else if (permission.startsWith(NETWORK_PREFIX) && !HOST.test(permission.slice(NETWORK_PREFIX.length))) errors.push(`Invalid network host: "${permission}".`);
  }
  const server = input.server === undefined ? null : text(input.server, 200);
  if (input.server !== undefined && (!server || server.startsWith("/") || server.split(/[\\/]/).includes(".."))) errors.push("server must be a relative path inside the plugin.");
  const icon = input.icon === undefined ? null : text(input.icon, 200);
  if (input.icon !== undefined && (!icon || icon.startsWith("/") || icon.split(/[\\/]/).includes("..") || !/\.(svg|png)$/i.test(icon))) errors.push("icon must be a .svg or .png file relative to the plugin.");
  const contributes = validateContributes(input.contributes, errors, warnings);
  for (const hook of contributes.agents?.hooks || []) if (!(permissions || []).includes(HOOK_PERMISSION[hook])) errors.push(`Hook ${hook} requires the ${HOOK_PERMISSION[hook]} permission.`);
  if ((contributes.agents?.providers || []).length && !(permissions || []).includes("providers")) errors.push("Declaring a provider requires the providers permission.");
  if (!server && (contributes.tools?.length || contributes.agents?.hooks?.length || contributes.widgets?.length || contributes.views?.some((view) => view.kind === "blocks")) && !bundled) errors.push("Tools, hooks, widgets, and block views require a server entry point.");
  if (!server && !bundled && (contributes.offline?.collections?.length || contributes.offline?.actions?.length || contributes.offline?.routes?.length)) errors.push("Offline actions and collections require a server entry point.");
  if (contributes.schedules?.length && !(permissions || []).includes("schedules")) errors.push("Declaring background tasks requires the schedules permission.");
  if (contributes.devices && !(permissions || []).includes("devices")) errors.push("Opening device routes requires the devices permission.");
  if (contributes.returns && !(permissions || []).includes("returns")) errors.push("Receiving third-party callbacks requires the returns permission.");
  if ((contributes.voice?.links?.length || contributes.voice?.queries?.length) && !(permissions || []).includes("voice:read")) errors.push("Declaring voice links or queries requires the voice:read permission.");
  if (!server && !bundled && contributes.voice?.queries?.length) errors.push("Voice queries require a server entry point.");
  if ((permissions || []).includes("ai:web") && !(permissions || []).includes("ai:complete")) errors.push("The ai:web permission requires the ai:complete permission.");
  if (contributes.connections?.length && !(permissions || []).includes("secrets:account")) errors.push("Connecting a service requires the secrets:account permission.");
  if (!server && !bundled && (contributes.schedules?.length || contributes.devices || contributes.returns || contributes.connections?.length)) errors.push("Background tasks, device routes, callback routes, and connections require a server entry point.");
  if (!bundled && contributes.views?.some((view) => view.kind === "builtin")) errors.push("Built-in views are reserved for built-in plugins.");
  const manifest = errors.length ? null : {
    manifestVersion: MANIFEST_VERSION, id, name, version: input.version.trim(), description, author, license,
    ...(text(input.homepage, 300) ? { homepage: input.homepage.trim() } : {}),
    ...(icon ? { icon } : {}), noyau: input.noyau.trim(), availability, permissions, ...(server ? { server } : {}),
    ...(Array.isArray(input.categories) ? { categories: input.categories.filter((item) => LOCAL_ID.test(item)).slice(0, 5) } : {}),
    contributes,
  };
  return { ok: !errors.length, errors, warnings, manifest };
}

// Package images handed to frame pages (noyau:asset): under ui/ or assets/, one of four formats recognised from the bytes.
export const ASSET_DIRS = ["ui", "assets"];
export const ASSET_EXTENSIONS = /\.(webp|avif|png|jpe?g)$/i;
export const ASSET_MAX_BYTES = 512 * 1024;
export const ASSETS_MAX_BYTES = 10 * 1024 * 1024;

// Normalised relative path ("ui/img/a.webp"), or null: no "..", no absolute path, no backslash, no hidden segment.
export function assetPath(name) {
  const raw = String(name ?? "");
  if (!raw || raw.length > 200 || raw.includes("\\") || raw.includes("\0") || raw.startsWith("/")) return null;
  const parts = raw.split("/").filter((part) => part && part !== ".");
  if (parts.length < 2 || parts.some((part) => part === ".." || part.startsWith(".") || !/^[A-Za-z0-9._-]+$/.test(part))) return null;
  if (!ASSET_DIRS.includes(parts[0]) || parts.includes("node_modules") || !ASSET_EXTENSIONS.test(parts.at(-1))) return null;
  return parts.join("/");
}

// Content type read from the first bytes; the extension is never trusted.
export function sniffImage(bytes) {
  const b = bytes || [];
  const ascii = (from, to) => String.fromCharCode(...Array.from(b.slice(from, to)));
  if (b[0] === 0x89 && ascii(1, 4) === "PNG" && b[4] === 0x0d && b[5] === 0x0a) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(4, 8) === "ftyp" && /^avi[fs]$/.test(ascii(8, 12))) return "image/avif";
  return null;
}

// files: [{ path, bytes, head }] of a package (head = first 16 bytes). Returns the errors, empty when the images are fine.
export function checkAssets(files) {
  const errors = [];
  let total = 0;
  for (const file of files) {
    if (!ASSET_DIRS.includes(file.path.split("/")[0]) || !ASSET_EXTENSIONS.test(file.path)) continue;
    if (!assetPath(file.path)) { errors.push(`Image with disallowed path: ${file.path}.`); continue; }
    if (file.bytes > ASSET_MAX_BYTES) errors.push(`Image too large (at most 512 KB): ${file.path}.`);
    if (!sniffImage(file.head)) errors.push(`Unreadable image (webp, avif, png, or jpg expected): ${file.path}.`);
    total += file.bytes;
  }
  if (total > ASSETS_MAX_BYTES) errors.push("Plugin images exceed 10 MB.");
  return errors;
}
