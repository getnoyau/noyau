// SPDX-License-Identifier: AGPL-3.0-only
// Validateur unique du manifest noyau-plugin.json : serveur, SDK et CI du registre (docs/plugins.md).
export const MANIFEST_FILE = "noyau-plugin.json";
export const MANIFEST_VERSION = 1;
export const PLUGIN_ID = /^[a-z0-9][a-z0-9-]{1,40}$/;
export const RESERVED_PREFIX = "noyau-";
const NAME = /^[a-z][a-z0-9_]{0,47}$/;
const LOCAL_ID = /^[a-z0-9][a-z0-9-]{0,40}$/;
const OFFLINE_ROUTE = /^\/[a-zA-Z0-9._~-]+(?:\/[a-zA-Z0-9._~-]+)*$/;
const HOST = /^(?:\*|(?:\*\.)?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)$/;

// Permissions fermées : libellé montré à l'admin avant d'accepter, et niveau de risque.
export const PERMISSIONS = {
  "notes:read": { label: "Lire les notes", risk: "medium" },
  "notes:write": { label: "Créer et modifier des notes", risk: "medium" },
  "todos:read": { label: "Lire les tâches", risk: "low" },
  "todos:write": { label: "Créer et modifier des tâches", risk: "medium" },
  "calendar:read": { label: "Lire l'agenda", risk: "low" },
  "projects:read": { label: "Lire la liste des projets", risk: "low" },
  "threads:read": { label: "Lire les fils des agents", risk: "medium" },
  "threads:send": { label: "Envoyer des messages aux agents", risk: "high" },
  "agents:configure": { label: "Modifier le lancement des agents (variables, consigne, serveurs MCP)", risk: "high" },
  "agents:approve": { label: "Répondre aux demandes d'autorisation des agents", risk: "critical" },
  providers: { label: "Ajouter des moteurs d'agents", risk: "high" },
  notifications: { label: "Vous envoyer des notifications", risk: "low" },
  "storage:large": { label: "Stocker jusqu'à 50 Mo de données par compte", risk: "low" },
  "storage:shared": { label: "Garder des données communes à tous les comptes de l'instance", risk: "medium" },
  "storage:device": { label: "Garder jusqu'à 5 Mo de données en cache sur l'appareil", risk: "low" },
  "secrets:account": { label: "Garder des secrets propres à chaque compte (clés, jetons) : chiffrés par Noyau, isolés par plugin et par compte, effacés à la désinstallation, jamais exportés", risk: "high" },
  sharing: { label: "Ouvrir le dialogue de partage (liste des comptes de l'instance)", risk: "medium" },
  schedules: { label: "Lancer des tâches de fond périodiques", risk: "low" },
  devices: { label: "Associer des appareils par jeton révocable, qui ouvrent sans session les routes choisies", risk: "high" },
  returns: { label: "Recevoir le retour d'un site tiers (banque, connexion OAuth) sur les routes GET choisies, au nom du compte connecté", risk: "medium" },
  "media:thumbnail": { label: "Créer des vignettes d'images téléchargées depuis ses hôtes réseau", risk: "low" },
  "media:video": { label: "Lire titre, description et sous-titres de vidéos publiques (YouTube, TikTok, Instagram) de ses hôtes réseau", risk: "medium" },
  "web:read": { label: "Lire le texte de n'importe quelle page web publique (robots.txt respecté)", risk: "medium" },
  "web:capture": { label: "Ouvrir une page de ses hôtes réseau dans un navigateur isolé et en relever les réponses", risk: "high" },
  "ai:complete": { label: "Envoyer du texte au modèle d'IA de Noyau, au nom du compte qui l'utilise", risk: "critical" },
};
export const NETWORK_PREFIX = "network:";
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

export const CONTRIBUTION_KINDS = ["tools", "views", "widgets", "panels", "commands", "slashCommands", "composer", "threadItems", "automations", "settings", "agents", "themes", "offline", "schedules", "devices", "returns"];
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
    return { id: permission, label: host === "*" ? "Accéder à n'importe quel site" : `Accéder à ${host}`, risk: host === "*" ? "critical" : "medium" };
  }
  return null;
}

// --- SemVer minimal (versions x.y.z[-pre], plages ^ ~ >= > <= < = x et ||) ---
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
  if (!Array.isArray(list) || list.length > 50) { errors.push(`contributes.${kind} doit être une liste (50 au plus).`); return []; }
  const seen = new Set();
  return list.map((item, index) => {
    const where = `contributes.${kind}[${index}]`;
    if (!item || typeof item !== "object") { errors.push(`${where} invalide.`); return null; }
    const result = check(item, where);
    const key = result?.id ?? result?.name;
    if (key !== undefined) { if (seen.has(key)) errors.push(`${where} : « ${key} » en double.`); seen.add(key); }
    return result;
  }).filter(Boolean);
}

function idTitle(item, where, errors, extra = {}) {
  const id = LOCAL_ID.test(item.id || "") ? item.id : null;
  const title = text(item.title, 60);
  if (!id) errors.push(`${where}.id invalide (minuscules, chiffres, tirets).`);
  if (!title) errors.push(`${where}.title manquant (60 caractères au plus).`);
  return id && title ? { id, title, ...extra } : null;
}

function validateContributes(input, errors, warnings) {
  if (input === undefined) return {};
  if (!input || typeof input !== "object" || Array.isArray(input)) { errors.push("contributes doit être un objet."); return {}; }
  for (const key of Object.keys(input)) if (!CONTRIBUTION_KINDS.includes(key)) warnings.push(`contributes.${key} inconnu, ignoré.`);
  const out = {};
  out.tools = validateList(input.tools, "tools", errors, (item, where) => {
    const name = NAME.test(item.name || "") ? item.name : null;
    const description = text(item.description, 500);
    if (!name) errors.push(`${where}.name invalide (snake_case, 48 caractères au plus).`);
    if (!description) errors.push(`${where}.description manquante.`);
    const inputSchema = item.inputSchema ?? { type: "object", properties: {} };
    if (!inputSchema || inputSchema.type !== "object") errors.push(`${where}.inputSchema doit être un schéma JSON de type object.`);
    return name && description ? { name, description, inputSchema } : null;
  });
  out.views = validateList(input.views, "views", errors, (item, where) => {
    const nav = item.nav ?? "sidebar", kind = item.kind ?? "blocks";
    if (!NAV.includes(nav)) errors.push(`${where}.nav doit valoir ${NAV.join(", ")}.`);
    if (!["blocks", "frame", "builtin"].includes(kind)) errors.push(`${where}.kind doit valoir blocks, frame ou builtin.`);
    const entry = kind === "frame" ? text(item.entry, 200) : null;
    if (kind === "frame" && (!entry || entry.startsWith("/") || entry.split(/[\\/]/).includes("..") || !/\.html?$/i.test(entry))) errors.push(`${where}.entry doit être un fichier .html relatif au plugin.`);
    return idTitle(item, where, errors, { icon: text(item.icon, 40) || "app", nav, kind, ...(entry ? { entry } : {}), ...(Array.isArray(item.aliases) ? { aliases: item.aliases.filter((alias) => LOCAL_ID.test(alias)).slice(0, 10) } : {}), ...(text(item.subtitle, 80) ? { subtitle: text(item.subtitle, 80) } : {}) });
  });
  out.widgets = validateList(input.widgets, "widgets", errors, (item, where) => {
    const size = item.size ?? "medium";
    if (!SIZES.includes(size)) errors.push(`${where}.size doit valoir ${SIZES.join(", ")}.`);
    return idTitle(item, where, errors, { size, ...(text(item.view, 40) ? { view: item.view } : {}), ...(text(item.icon, 40) ? { icon: item.icon } : {}) });
  });
  out.panels = validateList(input.panels, "panels", errors, (item, where) => idTitle(item, where, errors, { location: ["thread", "note", "project"].includes(item.location) ? item.location : "thread" }));
  out.commands = validateList(input.commands, "commands", errors, (item, where) => idTitle(item, where, errors));
  out.slashCommands = validateList(input.slashCommands, "slashCommands", errors, (item, where) => {
    const name = /^[a-z][a-z0-9-]{0,30}$/.test(item.name || "") ? item.name : null;
    if (!name) errors.push(`${where}.name invalide.`);
    return name ? { name, description: text(item.description, 120) || "" } : null;
  });
  out.settings = validateList(input.settings, "settings", errors, (item, where) => {
    const key = /^[a-zA-Z][a-zA-Z0-9_]{0,40}$/.test(item.key || "") ? item.key : null;
    const label = text(item.label, 80);
    if (!key) errors.push(`${where}.key invalide.`);
    if (!label) errors.push(`${where}.label manquant.`);
    if (!SETTING_TYPES.includes(item.type)) errors.push(`${where}.type doit valoir ${SETTING_TYPES.join(", ")}.`);
    if (item.type === "secret" && item.default !== undefined) errors.push(`${where} : un secret n'a pas de valeur par défaut.`);
    const options = item.type === "select" ? (Array.isArray(item.options) ? item.options.map(String).slice(0, 30) : []) : undefined;
    if (item.type === "select" && !options.length) errors.push(`${where}.options manquantes.`);
    return key && label ? { key, label, type: item.type, ...(item.default !== undefined ? { default: item.default } : {}), ...(options ? { options } : {}), ...(item.scope === "device" ? { scope: "device" } : {}) } : null;
  });
  if (input.agents !== undefined) {
    const agents = input.agents && typeof input.agents === "object" ? input.agents : {};
    const hooks = Array.isArray(agents.hooks) ? agents.hooks : [];
    for (const hook of hooks) if (!HOOKS.includes(hook)) errors.push(`contributes.agents.hooks : « ${hook} » inconnu.`);
    out.agents = { hooks: hooks.filter((hook) => HOOKS.includes(hook)), mcpServers: Array.isArray(agents.mcpServers) ? agents.mcpServers.slice(0, 10) : [], providers: Array.isArray(agents.providers) ? agents.providers.slice(0, 10) : [] };
  }
  if (input.offline !== undefined) out.offline = validateOffline(input.offline, out, errors);
  if (input.schedules !== undefined) out.schedules = validateSchedules(input.schedules, errors);
  if (input.devices !== undefined) out.devices = validateDevices(input.devices, errors);
  if (input.returns !== undefined) out.returns = validateReturns(input.returns, errors);
  for (const key of ["composer", "threadItems", "automations", "themes"]) if (input[key] !== undefined) out[key] = input[key];
  for (const key of Object.keys(out)) if (Array.isArray(out[key]) && !out[key].length && input[key] === undefined) delete out[key];
  return out;
}

// contributes.offline : vues et actions utilisables sans réseau, collections synchronisées (docs/offline.md).
function validateOffline(input, out, errors) {
  if (!input || typeof input !== "object" || Array.isArray(input)) { errors.push("contributes.offline doit être un objet."); return {}; }
  const ids = (list, where, known) => {
    if (list === undefined) return [];
    if (!Array.isArray(list)) { errors.push(`contributes.offline.${where} doit être une liste.`); return []; }
    const clean = [];
    for (const item of list.slice(0, 50)) {
      if (typeof item !== "string" || !(where === "actions" ? NAME.test(item) || LOCAL_ID.test(item) : LOCAL_ID.test(item))) errors.push(`contributes.offline.${where} : « ${item} » invalide.`);
      else if (known && !known.includes(item)) errors.push(`contributes.offline.views : la vue « ${item} » n'est pas déclarée dans contributes.views.`);
      else if (!clean.includes(item)) clean.push(item);
    }
    return clean;
  };
  const views = ids(input.views, "views", (out.views || []).filter((view) => view.kind !== "builtin").map((view) => view.id));
  const actions = ids(input.actions, "actions");
  // GET routes whose last reply is kept on the device and served while offline.
  const routes = [];
  for (const item of Array.isArray(input.routes) ? input.routes.slice(0, 20) : input.routes === undefined ? [] : (errors.push("contributes.offline.routes doit être une liste."), [])) {
    if (typeof item !== "string" || !OFFLINE_ROUTE.test(item) || item.split("/").includes("..")) errors.push(`contributes.offline.routes : « ${item} » invalide (chemin GET, ex. /events).`);
    else if (!routes.includes(item)) routes.push(item);
  }
  const collections = [];
  for (const [index, item] of (Array.isArray(input.collections) ? input.collections : input.collections === undefined ? [] : (errors.push("contributes.offline.collections doit être une liste."), [])).slice(0, 20).entries()) {
    const name = LOCAL_ID.test(item?.name || "") ? item.name : null;
    if (!name) { errors.push(`contributes.offline.collections[${index}].name invalide.`); continue; }
    if (collections.some((entry) => entry.name === name)) { errors.push(`contributes.offline.collections : « ${name} » en double.`); continue; }
    collections.push({ name, title: text(item.title, 60) || name });
  }
  return { views, actions, collections, ...(routes.length ? { routes } : {}) };
}

// contributes.schedules : tâches de fond lancées par Noyau, une à la fois, toutes les 15 min à 7 jours.
export const SCHEDULE_EVERY = /^([1-9]\d{0,3})(m|h|d)$/;
export const scheduleMs = (every) => { const found = SCHEDULE_EVERY.exec(String(every || "")); return found ? Number(found[1]) * { m: 60_000, h: 3_600_000, d: 86_400_000 }[found[2]] : null; };
function validateSchedules(input, errors) {
  if (!Array.isArray(input) || input.length > 10) { errors.push("contributes.schedules doit être une liste (10 au plus)."); return []; }
  const out = [];
  for (const [index, item] of input.entries()) {
    const where = `contributes.schedules[${index}]`;
    const id = LOCAL_ID.test(String(item?.id || "")) ? item.id : null;
    const ms = scheduleMs(item?.every);
    if (!id) errors.push(`${where}.id invalide (minuscules, chiffres, tirets).`);
    else if (out.some((entry) => entry.id === id)) errors.push(`${where} : « ${id} » en double.`);
    if (!ms || ms < 15 * 60_000 || ms > 7 * 86_400_000) errors.push(`${where}.every doit aller de 15m à 7d (ex. 6h).`);
    if (id && ms) out.push({ id, every: item.every, ...(text(item.title, 60) ? { title: item.title.trim() } : {}) });
  }
  return out;
}

// contributes.devices : routes ouvertes aux appareils associés (jeton révocable), et seulement celles-ci.
const DEVICE_ROUTE = /^(GET|POST|PUT|PATCH|DELETE) (\/|\/(?::?[a-zA-Z0-9._~-]+)(?:\/:?[a-zA-Z0-9._~-]+)*)$/;
function validateDevices(input, errors) {
  if (!input || typeof input !== "object" || Array.isArray(input)) { errors.push("contributes.devices doit être un objet."); return { routes: [] }; }
  const list = Array.isArray(input.routes) ? input.routes : [];
  if (!list.length || list.length > 20) errors.push("contributes.devices.routes doit lister 1 à 20 routes (ex. « POST /sync »).");
  const routes = [];
  for (const item of list.slice(0, 20)) {
    if (typeof item !== "string" || !DEVICE_ROUTE.test(item) || item.split("/").includes("..")) errors.push(`contributes.devices.routes : « ${item} » invalide (ex. « GET / », « POST /sync »).`);
    else if (!routes.includes(item)) routes.push(item);
  }
  return { routes, ...(text(input.label, 60) ? { label: input.label.trim() } : {}) };
}

// contributes.returns : routes GET où un site tiers renvoie le navigateur (retour bancaire, OAuth), ex. « /oauth/callback ».
const RETURN_ROUTE = /^(\/[a-zA-Z0-9._~-]+)+$/;
function validateReturns(input, errors) {
  const list = Array.isArray(input) ? input : [];
  if (!list.length || list.length > 5) errors.push("contributes.returns doit lister 1 à 5 routes GET (ex. « /oauth/callback »).");
  const routes = [];
  for (const item of list.slice(0, 5)) {
    if (typeof item !== "string" || !RETURN_ROUTE.test(item) || item.split("/").some((part) => part === "." || part === "..")) errors.push(`contributes.returns : « ${item} » invalide (chemin GET fixe, ex. /oauth/callback).`);
    else if (!routes.includes(item)) routes.push(item);
  }
  return routes;
}

// Renvoie { ok, errors, warnings, manifest } ; manifest est la version nettoyée, à n'utiliser que si ok.
// official: package from the signed Noyau catalogue, hosted under the getnoyau organisation, so the reserved prefix is allowed.
export function validateManifest(input, { bundled = false, official = false } = {}) {
  const errors = [], warnings = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, errors: ["Le manifest doit être un objet JSON."], warnings, manifest: null };
  if (input.manifestVersion !== MANIFEST_VERSION) errors.push(`manifestVersion doit valoir ${MANIFEST_VERSION}.`);
  const id = PLUGIN_ID.test(input.id || "") ? input.id : null;
  if (!id) errors.push("id invalide : 2 à 41 caractères, minuscules, chiffres et tirets.");
  else if (id.startsWith(RESERVED_PREFIX) && !bundled && !official) errors.push(`Le préfixe « ${RESERVED_PREFIX} » est réservé aux plugins intégrés.`);
  const name = text(input.name, 60);
  if (!name) errors.push("name manquant (60 caractères au plus).");
  if (!parseVersion(input.version)) errors.push("version doit suivre SemVer (ex. 1.2.0).");
  const description = text(input.description, 300) || "";
  const author = typeof input.author === "string" ? { name: text(input.author, 80) } : input.author && typeof input.author === "object" ? { name: text(input.author.name, 80), ...(text(input.author.url, 300) ? { url: input.author.url } : {}) } : null;
  if (!author?.name) errors.push("author.name manquant.");
  const license = text(input.license, 120);
  if (!license || !SPDX.test(license)) errors.push("license doit être un identifiant SPDX (ex. MIT, Apache-2.0).");
  if (!text(input.noyau, 80) || !parseRange(input.noyau)) errors.push("noyau doit être une plage SemVer de compatibilité (ex. >=0.228.0 <1.0.0).");
  const availability = input.availability ?? "admins";
  if (!["admins", "members"].includes(availability)) errors.push("availability doit valoir admins ou members.");
  const permissions = Array.isArray(input.permissions) ? [...new Set(input.permissions)] : input.permissions === undefined ? [] : null;
  if (!permissions) errors.push("permissions doit être une liste.");
  for (const permission of permissions || []) {
    if (typeof permission !== "string" || !permissionInfo(permission)) errors.push(`Permission inconnue : « ${permission} ».`);
    else if (permission.startsWith(NETWORK_PREFIX) && !HOST.test(permission.slice(NETWORK_PREFIX.length))) errors.push(`Hôte réseau invalide : « ${permission} ».`);
  }
  const server = input.server === undefined ? null : text(input.server, 200);
  if (input.server !== undefined && (!server || server.startsWith("/") || server.split(/[\\/]/).includes(".."))) errors.push("server doit être un chemin relatif dans le plugin.");
  const icon = input.icon === undefined ? null : text(input.icon, 200);
  if (input.icon !== undefined && (!icon || icon.startsWith("/") || icon.split(/[\\/]/).includes("..") || !/\.(svg|png)$/i.test(icon))) errors.push("icon doit être un fichier .svg ou .png relatif au plugin.");
  const contributes = validateContributes(input.contributes, errors, warnings);
  for (const hook of contributes.agents?.hooks || []) if (!(permissions || []).includes(HOOK_PERMISSION[hook])) errors.push(`Le crochet ${hook} demande la permission ${HOOK_PERMISSION[hook]}.`);
  if ((contributes.agents?.providers || []).length && !(permissions || []).includes("providers")) errors.push("Déclarer un fournisseur demande la permission providers.");
  if (!server && (contributes.tools?.length || contributes.agents?.hooks?.length || contributes.widgets?.length || contributes.views?.some((view) => view.kind === "blocks")) && !bundled) errors.push("Outils, crochets, widgets et vues en blocs demandent un point d'entrée server.");
  if (!server && !bundled && (contributes.offline?.collections?.length || contributes.offline?.actions?.length || contributes.offline?.routes?.length)) errors.push("Les actions et collections hors ligne demandent un point d'entrée server.");
  if (contributes.schedules?.length && !(permissions || []).includes("schedules")) errors.push("Déclarer des tâches de fond demande la permission schedules.");
  if (contributes.devices && !(permissions || []).includes("devices")) errors.push("Ouvrir des routes aux appareils demande la permission devices.");
  if (contributes.returns && !(permissions || []).includes("returns")) errors.push("Recevoir le retour d'un site tiers demande la permission returns.");
  if (!server && !bundled && (contributes.schedules?.length || contributes.devices || contributes.returns)) errors.push("Tâches de fond, routes d'appareils et routes de retour demandent un point d'entrée server.");
  if (!bundled && contributes.views?.some((view) => view.kind === "builtin")) errors.push("Les vues builtin sont réservées aux plugins intégrés.");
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
    if (!assetPath(file.path)) { errors.push(`Image au chemin refusé : ${file.path}.`); continue; }
    if (file.bytes > ASSET_MAX_BYTES) errors.push(`Image trop lourde (512 Ko au plus) : ${file.path}.`);
    if (!sniffImage(file.head)) errors.push(`Image illisible (webp, avif, png ou jpg attendu) : ${file.path}.`);
    total += file.bytes;
  }
  if (total > ASSETS_MAX_BYTES) errors.push("Les images du plugin dépassent 10 Mo.");
  return errors;
}
