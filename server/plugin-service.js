// SPDX-License-Identifier: AGPL-3.0-only
// Plugins (docs/plugins.md) : manifests, état d'installation, disponibilité par rôle, contributions servies aux clients,
// et plugins tiers isolés (lot 2) : installation, stockage par compte, secrets scellés, relais réseau, API Noyau filtrée.
import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HOOKS, HOOK_PERMISSION, MANIFEST_FILE, NETWORK_PREFIX, permissionInfo, satisfies, scheduleMs, validateManifest, withFrameImages } from "../shared/plugin-manifest.js";
import { sanitizeBlocks } from "../shared/plugin-blocks.js";
import { importBudgetData, importCalendarData, importGroceriesData } from "./legacy-plugin-data.js";
import { isPublicAddress, stagePackage } from "./plugin-package.js";
import { fetchRegistryIndex, registryListing, stageRegistryPlugin, verifyRegistryIndex } from "./plugin-registry.js";
import { REGISTRY_PUBLIC_KEY } from "./plugin-registry-key.js";
import { pinnedHttpsRequest } from "./public-url-fetch.js";
import { PluginDevices } from "./plugin-devices.js";
import { packageImages, readAsset } from "./plugin-assets.js";
import { PluginRuntime } from "./plugin-runtime.js";
import { SessionStore } from "./session-store.js";
import { thumbnailWebp } from "./plugin-media.js";
import { capturePage, capturePatterns } from "./plugin-capture.js";
import { robotsAllows } from "./robots.js";
import { isReadableVideo, readVideo } from "./video-reader.js";
import { open as openBox, seal } from "./vault.js";
import { swallow } from "./observability.js";

// Former built-in modules: their routes, MCP tools and historical switch. While one is still in plugins/ it is bundled;
// once it has moved to the signed catalogue, an upgrade reinstalls it from there (reinstallPending), imports its former
// data once (importData) and relays its former routes (prefix) and tool names (toolAliases) to the plugin.
// TODO remove after store review 0.285: prefix and toolAliases only serve app builds that still call the old paths.
export const LEGACY_MODULES = {
  "noyau-calendar": { module: "calendar", routes: [/^\/api\/calendar(?:\/|$)/], tools: ["calendar"], prefix: "/api/calendar", toolAliases: { calendar: "calendar" }, importData: importCalendarData },
  "noyau-groceries": { module: "groceries", routes: [/^\/api\/(?:mobile\/)?groceries(?:\/|$)/], tools: [], prefix: "/api/groceries", importData: importGroceriesData },
  "noyau-budget": { module: "budget", routes: [/^\/api\/finance(?:\/|$)/], tools: [], prefix: "/api/finance", importData: importBudgetData },
};

export const SDK_DIR = fileURLToPath(new URL("../packages/plugin-sdk/", import.meta.url));
const TRASH_DAYS = 30;
const STAGING_MS = 60 * 60_000;
const STORAGE_MAX = 1024 * 1024;
const STORAGE_LARGE = 50 * 1024 * 1024;
const FRAME_DOCUMENT_MAX = 8 * 1024 * 1024;
// Instance-wide plugin data (permission storage:shared); safeSegment never yields a leading dot, so no account collides.
// Same rules as the /plugin-frame/ page, for a document shown from a srcdoc or the device cache: no network at all.
export const FRAME_DOCUMENT_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'";
const SHARED_SEGMENT = ".instance";
const ACCOUNT_SECRET_NAME = /^[a-z0-9][a-z0-9_.-]{0,39}$/;
const ACCOUNT_SECRET_MAX = 16_000;
const ACCOUNT_SECRETS = 20;
const RETURN_STATE_TTL = 10 * 60_000;
const RETURN_STATES = 5; // pending sign-ins per plugin and account
const FETCH_MAX = 5 * 1024 * 1024;
const THUMBNAIL_SOURCE_MAX = 8 * 1024 * 1024;
const SCHEDULE_TICK = 60_000;
const FRAME_TTL = 60 * 60_000;
const MAX_REDIRECTS = 5;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const CREDENTIAL_HEADERS = /^(authorization|proxy-authorization|cookie)$/i;
const WEB_READ_MAX = 2 * 1024 * 1024;
const WEB_AGENT = "NoyauPluginReader";
const WEB_TEXT_TYPES = /^(text\/|application\/(xhtml\+xml|xml|json|ld\+json|rss\+xml|atom\+xml)|[^;]*\+json)/i;
const ROBOTS_TTL = 60 * 60_000;
const AI_INPUT_MAX = 60_000;
const AI_OUTPUT_TOKENS = 4_000;
const AI_TIMEOUT_MS = 90_000;
const AI_WINDOW_MS = 10 * 60_000;
// Per plugin and account; a background task (no account) runs on the primary admin with a lower budget.
const AI_CALLS = 30;
const AI_BACKGROUND_CALLS = 5;

// Appels de ctx.noyau : permission demandée et requête faite au nom du compte appelant.
export const NOYAU_CALLS = {
  "notes.list": { permission: "notes:read", request: (args) => ["GET", `/api/notes?${new URLSearchParams({ ...(args.q ? { q: String(args.q).slice(0, 200) } : {}), limit: String(Math.min(Number(args.limit) || 50, 200)) })}`], map: (data) => ({ notes: (data.notes || []).map(({ id, title, updatedAt, notebookId, tags }) => ({ id, title, updatedAt, notebookId, tags })) }) },
  "notes.create": { permission: "notes:write", request: (args) => ["POST", "/api/notes", { title: String(args.title || "").slice(0, 200), body: String(args.body || "").slice(0, 100_000), ...(args.notebookId ? { notebookId: String(args.notebookId) } : {}) }], map: (data) => ({ note: data.note ? { id: data.note.id, title: data.note.title } : null }) },
  "todos.list": { permission: "todos:read", request: () => ["GET", "/api/todos"] },
  "projects.list": { permission: "projects:read", request: () => ["GET", "/api/projects"], map: (data) => ({ projects: (Array.isArray(data) ? data : data.projects || []).map(({ id, name }) => ({ id, name })) }) },
  "threads.list": { permission: "threads:read", request: () => ["GET", "/api/sessions"], map: (data) => ({ threads: (Array.isArray(data) ? data : data.sessions || []).map(({ id, name, projectId, status }) => ({ id, name, projectId: projectId || null, status: status || null })) }) },
};

const fail = (message, statusCode = 400, code) => Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });
const now = () => new Date().toISOString();
const safeSegment = (value) => (/^[A-Za-z0-9_-]{1,80}$/.test(String(value)) ? String(value) : crypto.createHash("sha256").update(String(value)).digest("hex").slice(0, 32));

export class PluginService {
  constructor({ pluginsDir, dataDir, version, legacyModules = () => ({}), onLegacyChange = async () => {}, noyauApi = null, notify = async () => {}, adminIds = () => [], primaryProfileId = () => null, runtime = null, sdkDir = SDK_DIR, pinnedFetch = pinnedHttpsRequest, lookup = (host) => dns.lookup(host, { all: true }), clock = () => Date.now(), audit = async () => {}, registry = {}, videoReader = readVideo, capture = capturePage, aiComplete = null }) {
    Object.assign(this, { pluginsDir, dataDir, version, legacyModules, onLegacyChange, noyauApi, notify, adminIds, primaryProfileId, sdkDir, pinnedFetch, lookup, clock, audit, videoReader, capture, aiComplete });
    this.robots = new Map();
    this.returnStates = new Map();
    this.budgets = new Map();
    this.capturing = false;
    this.registry = { fetchIndex: fetchRegistryIndex, publicKey: REGISTRY_PUBLIC_KEY, stage: stagePackage, ...registry };
    this.root = path.join(dataDir, "plugins");
    this.store = new SessionStore(path.join(this.root, "state.json"));
    this.requests = new SessionStore(path.join(this.root, "requests.json"));
    this.devices = new PluginDevices({ file: path.join(this.root, "devices.json"), clock });
    this.scheduleRuns = new SessionStore(path.join(this.root, "schedules.json"));
    this.scheduleRunning = new Map();
    this.bundled = new Map();
    this.thirdParty = new Map();
    this.problems = [];
    this.storageCache = new Map();
    this.writes = new Map();
    this.frameKey = crypto.randomBytes(32);
    this.runtime = runtime || new PluginRuntime({ handle: (method, params, context) => this.hostCall(method, params, context), onDisable: (id) => this.crashDisable(id) });
  }

  dir(...parts) { return path.join(this.root, ...parts); }

  // Bundled, or installed from the signed catalogue (reviewed before it is listed).
  verified(id) { return this.bundled.has(id) || this.state(id)?.source?.kind === "registry"; }

  async load() {
    await fs.mkdir(this.root, { recursive: true });
    await this.store.load();
    await this.requests.load();
    await this.devices.load();
    await this.scheduleRuns.load();
    const entries = await fs.readdir(this.pluginsDir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries.filter((item) => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
      const dir = path.join(this.pluginsDir, entry.name);
      try {
        const raw = JSON.parse(await fs.readFile(path.join(dir, MANIFEST_FILE), "utf8"));
        const { ok, errors, manifest } = validateManifest(raw, { bundled: true });
        if (!ok) throw new Error(errors.join(" "));
        if (manifest.id !== entry.name) throw new Error(`le dossier doit s'appeler ${manifest.id}`);
        this.bundled.set(manifest.id, { manifest, dir, icon: await readIcon(dir, manifest) });
      } catch (error) {
        this.problems.push({ dir: entry.name, error: error.message });
      }
    }
    for (const [id, state] of Object.entries(this.store.all())) {
      if (state?.source?.kind === "bundled" || !state?.installed || this.bundled.has(id)) continue;
      const dir = this.dir("installed", id, state.version);
      try {
        // The reserved « noyau- » prefix was checked against the package source at install; files here are our own copy.
        const { ok, errors, manifest } = validateManifest(JSON.parse(await fs.readFile(path.join(dir, MANIFEST_FILE), "utf8")), { official: true });
        if (!ok) throw new Error(errors.join(" "));
        this.thirdParty.set(id, { manifest, dir, icon: await readIcon(dir, manifest) });
      } catch (error) {
        this.problems.push({ dir: id, error: error.message });
      }
    }
    await this.migrate();
    await this.cleanup();
  }

  // Corbeille vidée après 30 jours ; préparations abandonnées supprimées après une heure.
  async cleanup() {
    const sweep = async (dir, maxAge) => {
      for (const name of await fs.readdir(dir).catch(() => [])) {
        const full = path.join(dir, name);
        const stat = await fs.stat(full).catch(() => null);
        if (stat && this.clock() - stat.mtimeMs > maxAge) await fs.rm(full, { recursive: true, force: true });
      }
    };
    await sweep(this.dir("trash"), TRASH_DAYS * 86_400_000);
    await sweep(this.dir("staging"), STAGING_MS);
  }

  // Premier démarrage avec les plugins : l'état reprend l'interrupteur de l'ancien module (features.json), sans toucher aux données.
  async migrate() {
    const legacy = this.legacyModules();
    const changes = [];
    for (const [id, { manifest }] of this.bundled) {
      if (this.store.get(id)) continue;
      const module = LEGACY_MODULES[id]?.module;
      changes.push([id, {
        installed: true,
        enabled: module ? legacy[module] === true : false,
        availability: manifest.availability,
        granted: manifest.permissions,
        version: manifest.version,
        source: { kind: "bundled" },
        installedAt: now(),
        updatedAt: now(),
      }]);
    }
    // Moved to the catalogue: a module that was on is queued for reinstall (keeping its switch and availability); one that
    // was off leaves no state, so it is simply offered in the catalogue.
    for (const [id, { module }] of Object.entries(LEGACY_MODULES)) {
      if (this.bundled.has(id) || this.thirdParty.has(id)) continue;
      const state = this.store.get(id);
      if (state?.reinstall) continue;
      const wasOn = state ? state.source?.kind === "bundled" && state.installed === true && state.enabled === true : legacy[module] === true;
      if (wasOn) changes.push([id, { installed: false, enabled: false, reinstall: { availability: state?.availability || "members", queuedAt: now() }, updatedAt: now() }]);
      else if (state?.source?.kind === "bundled") await this.store.remove(id);
    }
    if (changes.length) await this.store.setMany(changes);
  }

  // Former modules waiting to come back from the catalogue, shown to admins with a one-click retry.
  pendingReinstalls() {
    return Object.entries(this.store.all()).filter(([id, state]) => state?.reinstall && LEGACY_MODULES[id]).map(([id, state]) => ({ id, module: LEGACY_MODULES[id].module, error: state.reinstall.error || null, failedAt: state.reinstall.failedAt || null }));
  }

  // Runs in the background after start-up (and from the admin banner): signed catalogue only, permissions of the
  // official package accepted on the admin's behalf, as the module ran with them before. A failure is kept for the banner.
  async reinstallPending() {
    const results = [];
    for (const { id } of this.pendingReinstalls()) {
      const pending = this.state(id).reinstall;
      let token = null;
      try {
        const preview = await this.stage({ kind: "registry", id });
        token = preview.token;
        if (preview.id !== id) throw fail("Le catalogue a renvoyé un autre plugin.", 502);
        await this.confirm(token, { accepted: preview.permissions.map((permission) => permission.id) });
        token = null;
        await this.update(id, { enabled: true, availability: pending.availability });
        results.push({ id, reinstalled: true });
      } catch (error) {
        if (token) await this.discard(token).catch(() => {});
        await this.store.set(id, { ...this.state(id), installed: false, enabled: false, reinstall: { ...pending, error: error.message, failedAt: now() }, updatedAt: now() });
        results.push({ id, reinstalled: false, error: error.message });
      }
    }
    return results;
  }

  // Data the former module kept outside the plugins folder, copied once into the plugin's storage (existing keys win).
  async importLegacyData(id) {
    const legacy = LEGACY_MODULES[id];
    if (!legacy?.importData || this.state(id)?.legacyImported) return false;
    const { shared = {}, accounts = {}, secrets = {}, devices = [], files = [] } = await legacy.importData({ dataDir: this.dataDir, primaryProfileId: this.primaryProfileId() }) || {};
    const write = (segment, values) => this.writeStorage(id, segment, (data) => { for (const [key, value] of Object.entries(values)) if (!(storageKey(key) in data)) data[storageKey(key)] = value; });
    if (Object.keys(shared).length) await write(SHARED_SEGMENT, shared);
    for (const [profileId, values] of Object.entries(accounts)) if (Object.keys(values || {}).length) await write(profileId, values);
    // Keys and tokens are sealed on the way in: they never land in clear in the plugin's storage.
    for (const [profileId, values] of Object.entries(secrets)) {
      for (const [name, value] of Object.entries(values || {})) if (typeof value === "string" && value) await this.writeAccountSecret(id, profileId, name, value);
    }
    if (devices.length) await this.devices.importHashes(id, devices);
    // Kept beside, renamed: a later uninstall with purge does not bring the old data back on the next install.
    // Owner-only: the copy may hold a legacy secret in clear (e.g. the Enable Banking private key).
    for (const file of files) await fs.rename(file, `${file}.imported`).then(() => fs.chmod(`${file}.imported`, 0o600)).catch(swallow("plugin.legacy-import.set-aside", { ignore: ["ENOENT"] }));
    await this.store.set(id, { ...this.state(id), legacyImported: now() });
    return true;
  }

  // Former route of a module now served by its catalogue plugin: /api/calendar/events → plugin noyau-calendar, /events.
  legacyRoute(pathname) {
    for (const [id, legacy] of Object.entries(LEGACY_MODULES)) {
      if (!legacy.prefix || this.bundled.has(id)) continue;
      if (pathname === legacy.prefix || pathname.startsWith(`${legacy.prefix}/`)) return { id, path: pathname.slice(legacy.prefix.length) || "/" };
    }
    return null;
  }

  // Return from a third-party site (bank, OAuth) to one of the GET routes the plugin declared in contributes.returns.
  returnRoute(id, routePath) {
    const manifest = this.entry(id)?.manifest;
    if (!this.active(id) || !manifest?.permissions?.includes("returns") || !this.granted(id).includes("returns") || !manifest.contributes?.returns?.includes(routePath)) return null;
    return `/api/plugins/${id}/routes${routePath}`;
  }

  // ctx.returns.state(): a one-time state for the calling account, sent to the third party and expected back on return.
  // Kept in memory only: a restart within the 10 minutes just asks the user to start the sign-in again.
  newReturnState(pluginId, profileId) {
    this.need(pluginId, "returns");
    if (!profileId) throw fail("Pas de compte dans une tâche de fond : pas de retour de site tiers.", 400);
    const now = this.clock();
    for (const [state, item] of this.returnStates) if (item.expires <= now) this.returnStates.delete(state);
    const own = [...this.returnStates].filter(([, item]) => item.pluginId === pluginId && item.profileId === profileId);
    if (own.length >= RETURN_STATES) this.returnStates.delete(own[0][0]);
    const state = crypto.randomBytes(32).toString("base64url");
    this.returnStates.set(state, { pluginId, profileId, expires: now + RETURN_STATE_TTL });
    return state;
  }

  // A declared return route runs only with a state this account received from ctx.returns.state(): used once, 10 minutes.
  // Without it, any site could send a signed-in user there and attach the attacker's bank or OAuth account to theirs.
  claimReturnState(id, method, routePath, query, profileId) {
    if (String(method || "GET").toUpperCase() !== "GET" || !this.entry(id)?.manifest?.contributes?.returns?.includes(routePath)) return;
    const state = typeof query?.state === "string" ? query.state : "";
    const item = state ? this.returnStates.get(state) : null;
    if (item) this.returnStates.delete(state);
    if (!item || item.expires <= this.clock() || item.pluginId !== id || !profileId || item.profileId !== profileId) {
      throw fail("Retour refusé : lien expiré, déjà utilisé ou ouvert depuis un autre compte. Relancez la connexion.", 403, "return-state");
    }
  }

  // Former MCP tool name → the plugin tool that replaced it.
  toolAlias(name) {
    for (const [id, legacy] of Object.entries(LEGACY_MODULES)) {
      const tool = legacy.toolAliases?.[name];
      if (tool && !this.bundled.has(id)) return `p_${id.replace(/-/g, "_")}__${tool}`.slice(0, 64);
    }
    return null;
  }

  entry(id) { return this.bundled.get(id) || this.thirdParty.get(id) || null; }
  state(id) { return this.store.get(id); }
  compatible(manifest) { return satisfies(this.version, manifest.noyau); }

  // Actif pour toute l'instance : installé, activé, compatible.
  active(id) {
    const entry = this.entry(id), state = this.state(id);
    return Boolean(entry && state?.installed && state.enabled && this.compatible(entry.manifest));
  }

  // Visible pour ce profil : les membres ne voient que les plugins proposés aux membres.
  availableTo(id, { admin }) {
    return this.active(id) && (admin || this.state(id).availability === "members");
  }

  routeAllowed(pathname, role) {
    for (const [id, legacy] of Object.entries(LEGACY_MODULES)) {
      if (legacy.routes.some((pattern) => pattern.test(pathname))) return this.availableTo(id, role);
    }
    return true;
  }

  toolAllowed(name, role) {
    for (const [id, legacy] of Object.entries(LEGACY_MODULES)) if (this.bundled.has(id) && legacy.tools.includes(name)) return this.availableTo(id, role);
    return true;
  }

  // Interrupteurs historiques (Réglages > Modules, client app-modules.js) vus par ce profil.
  legacyFlags(role) {
    return Object.fromEntries(Object.entries(LEGACY_MODULES).filter(([id]) => this.entry(id)).map(([id, { module }]) => [module, this.availableTo(id, role)]));
  }

  granted(id) { return this.state(id)?.granted || []; }

  describe(id) {
    const entry = this.entry(id);
    if (!entry) return null;
    const { manifest } = entry, state = this.state(id) || {};
    const bundled = this.bundled.has(id);
    return {
      id, name: manifest.name, version: manifest.version, description: manifest.description, author: manifest.author, license: manifest.license,
      homepage: manifest.homepage || null, icon: entry.icon, categories: manifest.categories || [],
      kind: bundled ? "bundled" : "community", verified: this.verified(id), featured: false,
      source: bundled ? { kind: "bundled" } : state.source || null,
      installed: state.installed === true, enabled: state.enabled === true, availability: state.availability || manifest.availability,
      compatible: this.compatible(manifest), noyau: manifest.noyau,
      permissions: manifest.permissions.map(permissionInfo),
      contributes: summary(manifest.contributes),
      settings: bundled ? [] : this.settingsView(id),
      runtime: bundled || !manifest.server ? null : { ...this.runtime.status(id), disabledReason: state.disabledReason || null },
      requests: this.requestsFor(id),
      ai: manifest.permissions.includes("ai:complete") ? { enabled: !state.aiOff } : null,
      installedAt: state.installedAt || null, updatedAt: state.updatedAt || null,
    };
  }

  list() {
    return { plugins: [...this.bundled.keys(), ...this.thirdParty.keys()].map((id) => this.describe(id)), problems: this.problems };
  }

  // Ce que le client doit afficher pour ce profil : vues, widgets, commandes des plugins actifs.
  contributions(role) {
    const plugins = [];
    for (const [id, { manifest, icon }] of [...this.bundled, ...this.thirdParty]) {
      if (!this.availableTo(id, role)) continue;
      const { views = [], widgets = [], commands = [], slashCommands = [], offline = null } = manifest.contributes;
      const bundled = this.bundled.has(id);
      // Granted permissions travel along: the frame bridge checks them before reading core data on the device.
      plugins.push({ id, name: manifest.name, version: manifest.version, icon, kind: bundled ? "bundled" : "community", verified: this.verified(id), permissions: bundled ? [] : this.granted(id), views: views.map(({ entry: _entry, ...view }) => view), widgets, commands, slashCommands, ...(offline ? { offline } : {}), ...(!bundled && manifest.contributes.devices && this.granted(id).includes("devices") ? { devices: true } : {}) });
    }
    return { plugins };
  }

  // Ce qu'un membre peut demander : plugins installés et compatibles, qu'il les voie déjà ou non.
  catalog(role, profileId) {
    const out = [];
    for (const [id, { manifest, icon }] of [...this.bundled, ...this.thirdParty]) {
      const state = this.state(id);
      if (!state?.installed || !this.compatible(manifest)) continue;
      out.push({ id, name: manifest.name, description: manifest.description, icon, verified: this.verified(id), available: this.availableTo(id, role), requested: Boolean(this.requests.get(`${id}:${profileId}`)) });
    }
    return { plugins: out };
  }

  require(id) {
    const entry = this.entry(id);
    if (!entry) throw fail("Plugin introuvable.", 404);
    return entry;
  }

  async update(id, changes) {
    const { manifest } = this.require(id);
    const current = this.state(id);
    if (!current?.installed) throw fail("Plugin non installé.", 409);
    const next = { ...current, updatedAt: now() };
    if (typeof changes.enabled === "boolean") {
      if (changes.enabled && !this.compatible(manifest)) throw fail(`Ce plugin demande Noyau ${manifest.noyau}.`, 409);
      next.enabled = changes.enabled;
      if (changes.enabled) { delete next.disabledReason; this.runtime.reset(id); }
      else this.runtime.stop(id);
    }
    if (changes.availability !== undefined) {
      if (!["admins", "members"].includes(changes.availability)) throw fail("Disponibilité invalide.");
      next.availability = changes.availability;
    }
    // Switch in the plugin page: cuts ai:complete without uninstalling or revoking anything else.
    if (typeof changes.ai === "boolean") {
      if (changes.ai) delete next.aiOff;
      else next.aiOff = true;
    }
    await this.store.set(id, next);
    if (next.enabled && next.availability === "members") await this.clearRequests(id);
    await this.syncLegacy(id);
    return this.describe(id);
  }

  async crashDisable(id) {
    const current = this.state(id);
    if (!current?.enabled) return;
    await this.store.set(id, { ...current, enabled: false, disabledReason: "crashes", updatedAt: now() });
    this.runtime.stop(id);
    for (const adminId of this.adminIds()) await this.notify(adminId, { kind: "plugin", title: `Plugin ${this.entry(id)?.manifest.name || id} coupé`, body: "Il a planté 5 fois de suite. Réactivez-le dans Administration > Plugins.", tag: `plugin-crash-${id}` }).catch(() => {});
  }

  // Réinstaller un plugin intégré : les permissions doivent être acceptées de nouveau.
  async install(id, { accepted = [] } = {}) {
    const { manifest } = this.require(id);
    if (!this.bundled.has(id)) throw fail("Un plugin tiers se réinstalle depuis sa source.", 409);
    if (this.state(id)?.installed) throw fail("Plugin déjà installé.", 409);
    if (!this.compatible(manifest)) throw fail(`Ce plugin demande Noyau ${manifest.noyau}.`, 409);
    const missing = manifest.permissions.filter((permission) => !accepted.includes(permission));
    if (missing.length) throw fail(`Permissions à accepter : ${missing.join(", ")}.`, 422);
    const previous = this.state(id) || {};
    await this.store.set(id, { ...previous, installed: true, enabled: true, availability: previous.availability || manifest.availability, granted: manifest.permissions, version: manifest.version, source: { kind: "bundled" }, installedAt: now(), updatedAt: now() });
    await this.syncLegacy(id);
    return this.describe(id);
  }

  // Étape 1 d'une installation tierce : le paquet est copié et vérifié, rien n'est lancé. L'admin voit ce qu'il accepte.
  // Signed catalogue: what an admin can install by name, latest versions only.
  async registryCatalog() {
    const { index, signature } = await this.registry.fetchIndex();
    return { plugins: registryListing(verifyRegistryIndex(index, signature, { publicKey: this.registry.publicKey })).map((plugin) => ({ ...plugin, installed: this.state(plugin.id)?.installed ? this.state(plugin.id).version : null })) };
  }

  async stage(source) {
    const fromRegistry = source?.kind === "registry";
    let staged;
    if (fromRegistry) {
      const id = String(source.id || "").trim();
      if (!id) throw fail("Indiquez le plugin du catalogue.", 400);
      const { index, signature } = await this.registry.fetchIndex();
      staged = await stageRegistryPlugin({ index, signature, id, version: source.version ? String(source.version).trim() : "" }, this.dir("staging"), { publicKey: this.registry.publicKey, stage: this.registry.stage });
      source = { kind: "registry", id, version: staged.manifest.version, commit: staged.registry.commit };
    } else staged = await stagePackage(source, this.dir("staging"));
    const { manifest } = staged;
    if (this.bundled.has(manifest.id)) { await fs.rm(staged.dir, { recursive: true, force: true }); throw fail("Cet identifiant appartient à un plugin intégré.", 409); }
    const token = path.basename(staged.dir);
    const current = this.thirdParty.get(manifest.id);
    const previous = this.granted(manifest.id);
    this.staged = this.staged || new Map();
    this.staged.set(token, { ...staged, source: publicSource(source), at: this.clock() });
    return {
      token, id: manifest.id, name: manifest.name, version: manifest.version, description: manifest.description, author: manifest.author, license: manifest.license,
      homepage: manifest.homepage || null, verified: fromRegistry, compatible: this.compatible(manifest), noyau: manifest.noyau,
      permissions: manifest.permissions.map((permission) => ({ ...permissionInfo(permission), added: Boolean(current) && !previous.includes(permission) })),
      contributes: summary(manifest.contributes), warnings: staged.warnings, bytes: staged.bytes,
      replaces: current ? current.manifest.version : null,
    };
  }

  // Étape 2 : l'admin a accepté les permissions ; le paquet rejoint installed/<id>/<version>/ et remplace la version précédente.
  async confirm(token, { accepted = [] } = {}) {
    const staged = this.staged?.get(token);
    if (!staged || this.clock() - staged.at > STAGING_MS) throw fail("Préparation expirée : recommencez l'installation.", 410);
    const { manifest } = staged;
    if (!this.compatible(manifest)) throw fail(`Ce plugin demande Noyau ${manifest.noyau}.`, 409);
    const missing = manifest.permissions.filter((permission) => !accepted.includes(permission));
    if (missing.length) throw fail(`Permissions à accepter : ${missing.join(", ")}.`, 422);
    this.staged.delete(token);
    const target = this.dir("installed", manifest.id, manifest.version);
    const previous = this.state(manifest.id);
    this.runtime.stop(manifest.id);
    await fs.rm(target, { recursive: true, force: true });
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.rename(staged.root, target);
    await fs.rm(staged.dir, { recursive: true, force: true });
    await this.provideSdk(target);
    for (const name of await fs.readdir(path.dirname(target)).catch(() => [])) {
      if (name !== manifest.version) await fs.rm(path.join(path.dirname(target), name), { recursive: true, force: true });
    }
    this.thirdParty.set(manifest.id, { manifest, dir: target, icon: await readIcon(target, manifest) });
    this.runtime.reset(manifest.id);
    await this.store.set(manifest.id, {
      installed: true, enabled: previous?.enabled ?? true, availability: previous?.availability || manifest.availability,
      granted: manifest.permissions, version: manifest.version, source: staged.source, settings: previous?.settings || {},
      installedAt: previous?.installedAt || now(), updatedAt: now(), ...(previous?.legacyImported ? { legacyImported: previous.legacyImported } : {}),
    });
    await this.importLegacyData(manifest.id);
    return this.describe(manifest.id);
  }

  async discard(token) {
    const staged = this.staged?.get(token);
    if (!staged) return;
    this.staged.delete(token);
    await fs.rm(staged.dir, { recursive: true, force: true });
  }

  // Le SDK est fourni par Noyau : un plugin qui ne l'embarque pas le trouve dans son propre node_modules.
  async provideSdk(codeDir) {
    const target = path.join(codeDir, "node_modules", "@noyau", "plugin-sdk");
    if (await fs.stat(target).then(() => true, () => false)) return;
    await fs.mkdir(target, { recursive: true });
    for (const file of ["package.json", "index.js", "blocks.js", "offline.js"]) await fs.copyFile(path.join(this.sdkDir, file), path.join(target, file)).catch(swallow("plugin.sdk.copy", { ignore: ["ENOENT"] }));
  }

  // Désinstaller : un intégré garde ses données ; un tiers part du disque, ses données vont à la corbeille (30 jours) si demandé.
  async uninstall(id, { purge = false } = {}) {
    this.require(id);
    const current = this.state(id);
    if (!current?.installed) throw fail("Plugin non installé.", 409);
    await this.purgeAccountSecrets(id);
    if (this.bundled.has(id)) {
      await this.store.set(id, { ...current, installed: false, enabled: false, granted: [], updatedAt: now() });
      await this.syncLegacy(id);
      return this.describe(id);
    }
    this.runtime.stop(id);
    await fs.rm(this.dir("installed", id), { recursive: true, force: true });
    if (purge) {
      await fs.mkdir(this.dir("trash"), { recursive: true });
      const data = this.dir("data", id);
      if (await fs.stat(data).then(() => true, () => false)) await fs.rename(data, this.dir("trash", `${id}-${Date.now()}`));
      for (const key of [...this.storageCache.keys()].filter((key) => key.startsWith(`${id}/`))) this.storageCache.delete(key);
    }
    this.thirdParty.delete(id);
    await this.devices.removePlugin(id);
    await this.store.remove(id);
    await this.clearRequests(id);
    return { id, removed: true, purged: purge };
  }

  // Garde features.json cohérent : un retour à une version sans plugins retrouve le même état.
  async syncLegacy(id) {
    const module = LEGACY_MODULES[id]?.module;
    if (module) await this.onLegacyChange(module, this.active(id));
  }

  // Ancien réglage « Modules » encore appelé par d'anciens clients : il pilote le plugin correspondant.
  async setLegacy(module, enabled) {
    const id = Object.keys(LEGACY_MODULES).find((key) => LEGACY_MODULES[key].module === module);
    if (!id || !this.bundled.has(id)) return false;
    const state = this.state(id);
    if (!state?.installed) return true;
    await this.update(id, { enabled });
    return true;
  }

  // --- Réglages et secrets (scellés avec la clé des plugins, jamais renvoyés au client) ---

  async secretKey() {
    if (this.key) return this.key;
    const file = this.dir("secret.key");
    try { this.key = Buffer.from((await fs.readFile(file, "utf8")).trim(), "base64"); }
    catch {
      this.key = crypto.randomBytes(32);
      await fs.writeFile(file, this.key.toString("base64"), { mode: 0o600 });
    }
    return this.key;
  }

  settingsView(id) {
    const { manifest } = this.require(id);
    const values = this.state(id)?.settings || {}, secrets = this.state(id)?.secrets || {};
    return (manifest.contributes.settings || []).map((setting) => setting.type === "secret"
      ? { ...setting, set: Boolean(secrets[setting.key]) }
      : { ...setting, value: values[setting.key] ?? setting.default ?? null });
  }

  settingValues(id) {
    const { manifest } = this.require(id);
    const values = this.state(id)?.settings || {};
    return Object.fromEntries((manifest.contributes.settings || []).filter((setting) => setting.type !== "secret").map((setting) => [setting.key, values[setting.key] ?? setting.default ?? null]));
  }

  async saveSettings(id, input = {}) {
    const { manifest } = this.require(id);
    if (this.bundled.has(id)) throw fail("Ce plugin n'a pas de réglages ici.", 409);
    const current = this.state(id);
    const settings = { ...(current.settings || {}) }, secrets = { ...(current.secrets || {}) };
    for (const setting of manifest.contributes.settings || []) {
      if (!(setting.key in input)) continue;
      const value = input[setting.key];
      if (setting.type === "secret") {
        if (value === null || value === "") delete secrets[setting.key];
        else if (typeof value === "string" && value.length <= 4000) secrets[setting.key] = seal(await this.secretKey(), value);
        else throw fail(`${setting.label} : valeur invalide.`);
        continue;
      }
      if (value === null) { delete settings[setting.key]; continue; }
      if (setting.type === "number" && !Number.isFinite(Number(value))) throw fail(`${setting.label} : nombre attendu.`);
      if (setting.type === "boolean" && typeof value !== "boolean") throw fail(`${setting.label} : oui ou non attendu.`);
      if (setting.type === "select" && !setting.options.includes(String(value))) throw fail(`${setting.label} : choix invalide.`);
      settings[setting.key] = setting.type === "number" ? Number(value) : setting.type === "boolean" ? value : String(value).slice(0, 2000);
    }
    await this.store.set(id, { ...current, settings, secrets, updatedAt: now() });
    return this.settingsView(id);
  }

  // --- Demandes des membres ---

  requestsFor(id) {
    return Object.values(this.requests.all()).filter((item) => item.pluginId === id).sort((a, b) => a.at.localeCompare(b.at));
  }

  async request(id, { profileId, name, admin }, message = "") {
    const { manifest } = this.require(id);
    if (!this.state(id)?.installed) throw fail("Plugin non installé.", 404);
    if (this.availableTo(id, { admin })) throw fail("Ce plugin vous est déjà ouvert.", 409);
    const key = `${id}:${profileId}`;
    if (this.requests.get(key)) return { requested: true };
    await this.requests.set(key, { pluginId: id, profileId, name: String(name || "").slice(0, 80), message: String(message || "").slice(0, 300), at: now() });
    for (const adminId of this.adminIds()) {
      await this.notify(adminId, { kind: "plugin", title: `${name || "Un membre"} demande ${manifest.name}`, body: message ? String(message).slice(0, 200) : "À ouvrir dans Administration > Plugins.", url: "/?view=settings&section=administration", tag: `plugin-request-${key}` }).catch(() => {});
    }
    return { requested: true };
  }

  async clearRequests(id, profileId = null) {
    const keys = Object.keys(this.requests.all()).filter((key) => key.startsWith(`${id}:`) && (!profileId || key === `${id}:${profileId}`));
    for (const key of keys) await this.requests.remove(key);
  }

  // --- Appels vers les plugins tiers, toujours au nom du compte appelant (U2) ---

  runnable(id, role) {
    const entry = this.thirdParty.get(id);
    if (!entry || !this.availableTo(id, role)) throw fail("Plugin indisponible.", 404, "plugin-disabled");
    if (!entry.manifest.server) throw fail("Ce plugin n'a pas de code serveur.", 404);
    return entry;
  }

  async invoke(id, kind, name, input, { profileId, admin, device = null }) {
    const { manifest, dir } = this.runnable(id, { admin });
    if (!profileId) throw fail("Compte inconnu.", 401);
    if (kind === "tool" && !(manifest.contributes.tools || []).some((tool) => tool.name === name)) throw fail("Outil inconnu.", 404);
    if (kind === "view" && !(manifest.contributes.views || []).some((view) => view.id === name && view.kind === "blocks")) throw fail("Vue inconnue.", 404);
    if (kind === "widget" && !(manifest.contributes.widgets || []).some((widget) => widget.id === name)) throw fail("Widget inconnu.", 404);
    if (kind === "offline" && !(manifest.contributes.offline?.collections || []).some((collection) => collection.name === name)) throw fail("Collection hors ligne inconnue.", 404);
    if (kind === "route") this.claimReturnState(id, input?.method, input?.path, input?.query, profileId);
    const plugin = { id, version: manifest.version, codeDir: dir, entry: path.join(dir, manifest.server) };
    try {
      const result = await this.runtime.invoke(plugin, kind, name, input, { pluginId: id, profileId, admin: admin === true, settings: this.settingValues(id), ...(device ? { device } : {}) });
      return kind === "view" || kind === "widget" ? sanitizeBlocks(result) : result;
    } catch (error) {
      const status = { "plugin-timeout": 504, "plugin-backoff": 503, "plugin-disabled": 503, "plugin-exit": 502 }[error.code] || 500;
      throw fail(error.message, status, error.code);
    }
  }

  // Outils MCP des plugins tiers visibles par ce compte.
  mcpTools(role) {
    const out = [];
    for (const [id, { manifest }] of this.thirdParty) {
      if (!manifest.server || !this.availableTo(id, role)) continue;
      for (const tool of manifest.contributes.tools || []) out.push({ name: `p_${id.replace(/-/g, "_")}__${tool.name}`.slice(0, 64), description: `[${manifest.name}] ${tool.description}`, inputSchema: tool.inputSchema, pluginId: id, tool: tool.name });
    }
    return out;
  }

  async callTool(name, args, { profileId, admin }) {
    const tool = this.mcpTools({ admin }).find((item) => item.name === name);
    if (!tool) return null;
    return { result: await this.invoke(tool.pluginId, "tool", tool.tool, { arguments: args || {} }, { profileId, admin }) };
  }

  // Crochets d'agents (branchés au lot 4) : seulement pour les agents du compte, avec le compte propriétaire comme contexte.
  async dispatchHook(event, payload, { ownerId, ownerAdmin = false, actorId = ownerId }) {
    if (!HOOKS.includes(event)) throw fail(`Crochet inconnu : ${event}.`);
    if (!ownerId || (actorId && actorId !== ownerId)) return [];
    const results = [];
    for (const [id, { manifest }] of this.thirdParty) {
      if (!(manifest.contributes.agents?.hooks || []).includes(event) || !this.granted(id).includes(HOOK_PERMISSION[event]) || !this.availableTo(id, { admin: ownerAdmin })) continue;
      try { results.push({ id, result: await this.invoke(id, "hook", event, { payload }, { profileId: ownerId, admin: ownerAdmin }) }); }
      catch (error) { results.push({ id, error: error.message }); }
    }
    return results;
  }

  // --- Vues en iframe : jeton signé dans le chemin, pour une page sans même origine (donc sans cookies) ---

  // --- Tâches de fond (permission schedules) : Noyau les lance, une à la fois par tâche, au plus tôt 60 s après le démarrage ---

  startSchedules({ tickMs = SCHEDULE_TICK } = {}) {
    this.stopSchedules();
    this.scheduleTimer = setInterval(() => { this.runDueSchedules(); }, tickMs);
    this.scheduleTimer.unref?.();
  }

  stopSchedules() { clearInterval(this.scheduleTimer); this.scheduleTimer = null; }

  // Starts every due task without waiting for it; returns the started runs (awaited by tests).
  runDueSchedules() {
    const started = [];
    for (const [id, entry] of this.thirdParty) {
      if (!this.active(id) || !entry.manifest.server || !this.granted(id).includes("schedules")) continue;
      for (const schedule of entry.manifest.contributes.schedules || []) {
        if (this.clock() - (this.scheduleRuns.get(`${id}/${schedule.id}`)?.lastRunAt || 0) < scheduleMs(schedule.every)) continue;
        const run = this.startSchedule(id, schedule.id);
        if (run) started.push(run);
      }
    }
    return started;
  }

  startSchedule(id, scheduleId) {
    const key = `${id}/${scheduleId}`;
    if (this.scheduleRunning.has(key)) return null;
    const run = this.runSchedule(id, scheduleId).finally(() => this.scheduleRunning.delete(key));
    this.scheduleRunning.set(key, run);
    return run;
  }

  // ctx.schedules.run(id): the plugin asks for one of its declared tasks now (queued work such as an import);
  // still one run at a time, and a run already going answers { started: false }.
  runScheduleNow(pluginId, scheduleId) {
    const entry = this.thirdParty.get(pluginId);
    if (!(entry?.manifest.contributes.schedules || []).some((item) => item.id === scheduleId)) throw fail("Tâche de fond inconnue.", 404);
    if (!this.active(pluginId)) throw fail("Plugin indisponible.", 404, "plugin-disabled");
    const run = this.startSchedule(pluginId, scheduleId);
    run?.catch(() => {});
    return { started: Boolean(run) };
  }

  async runSchedule(id, scheduleId) {
    const startedAt = this.clock();
    let outcome;
    try {
      const { manifest, dir } = this.thirdParty.get(id);
      await this.runtime.invoke({ id, version: manifest.version, codeDir: dir, entry: path.join(dir, manifest.server) }, "schedule", scheduleId, {}, { pluginId: id, profileId: null, admin: false, settings: this.settingValues(id) });
      outcome = { lastRunAt: startedAt, ok: true };
    } catch (error) {
      outcome = { lastRunAt: startedAt, ok: false, error: String(error?.message || error).slice(0, 300) };
    }
    await this.scheduleRuns.set(`${id}/${scheduleId}`, { ...outcome, durationMs: this.clock() - startedAt });
    return outcome;
  }

  // --- Appareils associés (permission devices) ---

  deviceCapable(id, role) {
    const entry = this.runnable(id, role);
    if (!entry.manifest.contributes.devices || !this.granted(id).includes("devices")) throw fail("Ce plugin n'accepte pas d'appareils.", 404);
    return entry;
  }

  async addDevice(id, { profileId, admin }, label) { this.deviceCapable(id, { admin }); return this.devices.add(id, profileId, label); }
  listDevices(id, { profileId, admin }) { this.deviceCapable(id, { admin }); return this.devices.list(id, profileId); }
  async revokeDevice(id, { profileId, admin }, deviceId) { this.deviceCapable(id, { admin }); if (!await this.devices.revoke(id, profileId, deviceId)) throw fail("Appareil introuvable.", 404); return { revoked: true }; }

  // A paired device calls one of the routes the plugin opened to devices (contributes.devices.routes), as its account.
  async deviceRoute(id, token, { method, path: routePath, query, body }) {
    const entry = this.thirdParty.get(id);
    if (!entry?.manifest.contributes.devices || !this.active(id) || !this.granted(id).includes("devices")) throw fail("Plugin indisponible.", 404, "plugin-disabled");
    const device = this.devices.authenticate(id, token);
    if (!device) throw fail("Appareil non associé, expiré ou révoqué.", 401, "device-unknown");
    const verb = String(method || "GET").toUpperCase();
    if (!entry.manifest.contributes.devices.routes.some((route) => deviceRouteMatches(route, verb, routePath))) throw fail("Route non ouverte aux appareils.", 404);
    const admin = this.adminIds().includes(device.profileId);
    if (!this.availableTo(id, { admin })) throw fail("Plugin indisponible.", 404, "plugin-disabled");
    return this.invoke(id, "route", null, { method: verb, path: routePath, query, body: body ?? null }, { profileId: device.profileId, admin, device });
  }

  frameToken(id, viewId, { profileId, admin }) {
    const { manifest } = this.require(id);
    const view = (manifest.contributes.views || []).find((item) => item.id === viewId && item.kind === "frame");
    if (!view || this.bundled.has(id) || !this.availableTo(id, { admin })) throw fail("Vue indisponible.", 404);
    const body = Buffer.from(JSON.stringify({ p: id, v: viewId, u: profileId, a: admin === true, e: this.clock() + FRAME_TTL })).toString("base64url");
    const token = `${body}.${crypto.createHmac("sha256", this.frameKey).update(body).digest("base64url")}`;
    return { token, url: `/plugin-frame/${token}/${path.posix.basename(view.entry)}` };
  }

  frameFile(token, relative) { return this.frameTarget(token, relative).file; }

  // File of a signed frame link and the plugin it belongs to (its granted network hosts widen img-src).
  frameTarget(token, relative) {
    const [body, mac] = String(token).split(".");
    const expected = body ? crypto.createHmac("sha256", this.frameKey).update(body).digest("base64url") : "";
    if (!mac || mac.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) throw fail("Lien expiré.", 403);
    const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (claims.e < this.clock()) throw fail("Lien expiré.", 403);
    const entry = this.thirdParty.get(claims.p);
    const view = entry?.manifest.contributes.views?.find((item) => item.id === claims.v && item.kind === "frame");
    if (!view || !this.availableTo(claims.p, { admin: claims.a })) throw fail("Vue indisponible.", 404);
    const base = path.resolve(entry.dir, path.dirname(view.entry));
    const file = path.resolve(base, relative || path.basename(view.entry));
    if (file !== base && !file.startsWith(`${base}${path.sep}`)) throw fail("Fichier hors de la vue.", 403);
    if (file.split(path.sep).includes("node_modules")) throw fail("Fichier hors de la vue.", 403);
    return { file, pluginId: claims.p, permissions: this.granted(claims.p) };
  }

  // Package images for frame pages (noyau:asset): only for a plugin this account may open, read from its installed version.
  async asset(id, name, { admin }) {
    const entry = this.thirdParty.get(id);
    if (!entry || !this.availableTo(id, { admin })) throw fail("Plugin indisponible.", 404);
    return { ...(await readAsset(entry.dir, name)), version: entry.manifest.version };
  }

  async assetList(id, { admin }) {
    const entry = this.thirdParty.get(id);
    if (!entry || !this.availableTo(id, { admin })) throw fail("Plugin indisponible.", 404);
    return { version: entry.manifest.version, assets: (await packageImages(entry.dir)).map((file) => ({ path: file.path, bytes: file.bytes })) };
  }

  // Self-contained page of a frame view (local scripts and styles inlined, strict CSP first), so the app can show it
  // from a srcdoc or a device cache: native app, tunnel and offline alike.
  async frameDocument(id, viewId, { admin }) {
    const entry = this.thirdParty.get(id);
    const view = entry?.manifest.contributes.views?.find((item) => item.id === viewId && item.kind === "frame");
    if (!view || !this.availableTo(id, { admin })) throw fail("Vue indisponible.", 404);
    const base = path.resolve(entry.dir, path.dirname(view.entry));
    const local = (ref) => {
      if (!ref || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(ref) || ref.startsWith("/")) return null;
      const file = path.resolve(base, ref.split(/[?#]/)[0]);
      return file.startsWith(`${base}${path.sep}`) && !file.split(path.sep).includes("node_modules") ? file : null;
    };
    let size = 0;
    const read = async (file) => {
      const text = await fs.readFile(file, "utf8").catch(() => { throw fail(`Fichier de la vue introuvable : ${path.relative(base, file)}.`, 500); });
      size += Buffer.byteLength(text);
      if (size > FRAME_DOCUMENT_MAX) throw fail("Page de la vue trop lourde (8 Mo au plus).", 413);
      return text;
    };
    let html = await read(path.resolve(entry.dir, view.entry));
    const scripts = [...html.matchAll(/<script\b([^>]*)\bsrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi)];
    for (const match of scripts) {
      const file = local(match[2]);
      const code = file ? (await read(file)).replace(/<\/(script)/gi, "<\\/$1") : "";
      html = html.replace(match[0], () => (file ? `<script${match[1]}${match[3]}>${code}</script>` : ""));
    }
    const links = [...html.matchAll(/<link\b[^>]*>/gi)].filter((match) => /\brel=["']?stylesheet/i.test(match[0]));
    for (const match of links) {
      const file = local(/\bhref=["']([^"']+)["']/i.exec(match[0])?.[1]);
      const css = file ? (await read(file)).replace(/<\/(style)/gi, "<\\/$1") : "";
      html = html.replace(match[0], () => (file ? `<style>${css}</style>` : ""));
    }
    const meta = `<meta http-equiv="Content-Security-Policy" content="${withFrameImages(FRAME_DOCUMENT_CSP, this.granted(id))}">`;
    // Before any markup of the plugin (after the doctype only): no script of the page can run ahead of the policy.
    const doctype = /^\s*<!doctype[^>]*>/i.exec(html)?.[0] || "";
    html = `${doctype || "<!DOCTYPE html>"}${meta}${html.slice(doctype.length)}`;
    return { html, version: entry.manifest.version, hash: crypto.createHash("sha256").update(html).digest("hex").slice(0, 16) };
  }

  // --- Côté serveur des appels du plugin (ctx.storage, ctx.secrets, ctx.fetch, ctx.noyau) ---

  async hostCall(method, params, context) {
    const { pluginId, profileId } = context;
    if (method.startsWith("storage.") && !profileId) throw fail("Pas de compte dans une tâche de fond : utilisez ctx.sharedStorage.", 400);
    switch (method) {
      case "storage.get": return (await this.storage(pluginId, profileId))[storageKey(params.key)] ?? null;
      case "storage.list": return Object.keys(await this.storage(pluginId, profileId));
      case "storage.set": return this.writeStorage(pluginId, profileId, (data) => { data[storageKey(params.key)] = params.value ?? null; });
      case "storage.delete": return this.writeStorage(pluginId, profileId, (data) => { delete data[storageKey(params.key)]; });
      case "shared.get": this.need(pluginId, "storage:shared"); return (await this.storage(pluginId, SHARED_SEGMENT))[storageKey(params.key)] ?? null;
      case "shared.list": this.need(pluginId, "storage:shared"); return Object.keys(await this.storage(pluginId, SHARED_SEGMENT));
      case "shared.set": this.need(pluginId, "storage:shared"); return this.writeStorage(pluginId, SHARED_SEGMENT, (data) => { data[storageKey(params.key)] = params.value ?? null; });
      case "shared.delete": this.need(pluginId, "storage:shared"); return this.writeStorage(pluginId, SHARED_SEGMENT, (data) => { delete data[storageKey(params.key)]; });
      case "secrets.get": {
        const setting = this.require(pluginId).manifest.contributes.settings?.find((item) => item.key === params.name && item.type === "secret");
        const box = setting ? this.state(pluginId)?.secrets?.[setting.key] : null;
        return box ? openBox(await this.secretKey(), box) : null;
      }
      case "accountSecrets.get": case "accountSecrets.set": case "accountSecrets.delete": return this.accountSecret(pluginId, profileId, method.slice(15), params);
      case "returns.state": return this.newReturnState(pluginId, profileId);
      case "fetch": return this.relayFetch(pluginId, params);
      case "media.thumbnail": this.need(pluginId, "media:thumbnail"); return this.thumbnail(pluginId, params);
      case "web.read": this.need(pluginId, "web:read"); return this.webRead(pluginId, params);
      case "web.capture": this.need(pluginId, "web:capture"); return this.webCapture(pluginId, params);
      case "media.video": this.need(pluginId, "media:video"); return this.mediaVideo(pluginId, params);
      case "ai.complete": this.need(pluginId, "ai:complete"); return this.complete(pluginId, profileId, params);
      case "schedules.run": this.need(pluginId, "schedules"); return this.runScheduleNow(pluginId, String(params.id || ""));
      case "noyau": return this.noyauCall(pluginId, profileId, params);
      default: throw fail(`Appel inconnu : ${method}.`);
    }
  }

  // secrets:account : one file per account beside its storage, values sealed with the plugins key; never exported.
  accountSecretsFile(pluginId, profileId) { return this.dir("data", pluginId, safeSegment(profileId), "secrets.json"); }

  // Import path: same file and sealing as ctx.accountSecrets.set, without the permission check of a plugin call.
  async writeAccountSecret(pluginId, profileId, name, value) {
    const file = this.accountSecretsFile(pluginId, profileId);
    let boxes = {};
    try { boxes = JSON.parse(await fs.readFile(file, "utf8")) || {}; } catch {}
    if (boxes[name]) return;
    boxes[name] = seal(await this.secretKey(), value);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(`${file}.tmp`, JSON.stringify(boxes), { mode: 0o600 });
    await fs.rename(`${file}.tmp`, file);
  }

  // Uninstalling forgets every account's secrets, even when the rest of the data is kept or sent to the trash.
  async purgeAccountSecrets(pluginId) {
    const root = this.dir("data", pluginId);
    const accounts = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
    await Promise.all(accounts.filter((entry) => entry.isDirectory()).map((entry) => fs.rm(path.join(root, entry.name, "secrets.json"), { force: true })));
  }

  async accountSecret(pluginId, profileId, op, { name, value } = {}) {
    this.need(pluginId, "secrets:account");
    if (!profileId) throw fail("Pas de compte dans une tâche de fond : pas de secret de compte.", 400);
    if (typeof name !== "string" || !ACCOUNT_SECRET_NAME.test(name)) throw fail("Nom de secret invalide.", 400);
    if (op === "set" && (typeof value !== "string" || !value || value.length > ACCOUNT_SECRET_MAX)) throw fail(`Secret invalide : texte de 1 à ${ACCOUNT_SECRET_MAX} caractères.`, 400);
    const file = this.accountSecretsFile(pluginId, profileId);
    const key = `${pluginId}/${profileId}/secrets`;
    const run = async () => {
      let boxes = {};
      try { boxes = JSON.parse(await fs.readFile(file, "utf8")) || {}; } catch {}
      if (op === "get") return boxes[name] ? openBox(await this.secretKey(), boxes[name]) : null;
      if (op === "set") {
        if (!boxes[name] && Object.keys(boxes).length >= ACCOUNT_SECRETS) throw fail(`${ACCOUNT_SECRETS} secrets au plus par compte.`, 413);
        boxes[name] = seal(await this.secretKey(), value);
      } else delete boxes[name];
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(`${file}.tmp`, JSON.stringify(boxes), { mode: 0o600 });
      await fs.rename(`${file}.tmp`, file);
      return null;
    };
    if (op === "get") return run();
    const next = (this.writes.get(key) || Promise.resolve()).catch(() => {}).then(run);
    this.writes.set(key, next);
    return next;
  }

  storageFile(pluginId, profileId) { return this.dir("data", pluginId, profileId === SHARED_SEGMENT ? SHARED_SEGMENT : safeSegment(profileId), "storage.json"); }

  need(pluginId, permission) {
    if (!this.granted(pluginId).includes(permission)) throw fail(`Permission ${permission} non accordée.`, 403, "permission-denied");
  }

  async storage(pluginId, profileId) {
    const key = `${pluginId}/${profileId}`;
    if (!this.storageCache.has(key)) {
      let data = {};
      try { data = JSON.parse(await fs.readFile(this.storageFile(pluginId, profileId), "utf8")); } catch {}
      this.storageCache.set(key, data && typeof data === "object" ? data : {});
    }
    return this.storageCache.get(key);
  }

  async writeStorage(pluginId, profileId, change) {
    const key = `${pluginId}/${profileId}`;
    const previous = this.writes.get(key) || Promise.resolve();
    const next = previous.catch(() => {}).then(async () => {
      const data = structuredClone(await this.storage(pluginId, profileId));
      change(data);
      const text = JSON.stringify(data);
      const large = this.granted(pluginId).includes("storage:large");
      if (Buffer.byteLength(text) > (large ? STORAGE_LARGE : STORAGE_MAX)) throw fail(large ? "Stockage du plugin plein (50 Mo)." : "Stockage du plugin plein (1 Mo par compte).", 413);
      const file = this.storageFile(pluginId, profileId);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(`${file}.tmp`, text, { mode: 0o600 });
      await fs.rename(`${file}.tmp`, file);
      this.storageCache.set(key, data);
      return null;
    });
    this.writes.set(key, next);
    return next;
  }

  // Relais réseau : HTTPS seulement, vers les hôtes accordés ; adresses privées refusées sauf hôte nommé explicitement.
  // One DNS answer per hop, pinned to the socket (no rebinding window); each redirect hop goes through the same checks.
  async relayFetch(pluginId, request) {
    const { buffer, ...reply } = await this.relayedResponse(pluginId, request, FETCH_MAX, "Réponse trop grande (5 Mo au plus).");
    return { ...reply, body: buffer.toString("utf8") };
  }

  // Image from one of the plugin's network hosts, made into a small WebP (data: URL) for its pages.
  async thumbnail(pluginId, { url, size, quality } = {}) {
    const { status, buffer } = await this.relayedResponse(pluginId, { url }, THUMBNAIL_SOURCE_MAX, "Image trop grande (8 Mo au plus).");
    if (status < 200 || status >= 300) throw fail(`Image inaccessible (HTTP ${status}).`, 502);
    return thumbnailWebp(buffer, { size, quality });
  }

  // web:read: GET of any public page, with Noyau's own headers only; robots.txt checked at every hop.
  async webRead(pluginId, { url } = {}) {
    this.spend(`web:${pluginId}`, 60, 60_000, "Trop de pages lues. Réessayez dans une minute.");
    const reply = await this.relayedResponse(pluginId, { url, headers: { accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.5", "user-agent": `${WEB_AGENT}/1.0 (+https://getnoyau.com)` } }, WEB_READ_MAX, "Page trop grande (2 Mo au plus).", {
      publicWeb: true,
      beforeHop: async (target) => { if (!(await this.robotsAllow(pluginId, target))) throw fail(`Le robots.txt de ${target.hostname} refuse la lecture de cette page.`, 403, "robots-denied"); },
    });
    const contentType = reply.headers["content-type"] || "";
    if (contentType && !WEB_TEXT_TYPES.test(contentType)) throw fail("Ce n'est pas une page texte.", 415);
    return { status: reply.status, url: reply.url, contentType, text: reply.buffer.toString("utf8") };
  }

  async robotsAllow(pluginId, target) {
    const cached = this.robots.get(target.origin);
    let rules = cached && this.clock() - cached.at < ROBOTS_TTL ? cached.rules : undefined;
    if (rules === undefined) {
      try {
        const { status, buffer } = await this.relayedResponse(pluginId, { url: `${target.origin}/robots.txt`, headers: { "user-agent": `${WEB_AGENT}/1.0` } }, 512 * 1024, "robots.txt trop grand.", { publicWeb: true });
        // 4xx: no rules; 5xx: the site is down, read nothing (same reading as search engines).
        rules = status >= 500 ? null : status >= 200 && status < 300 ? buffer.toString("utf8") : "";
      } catch (error) {
        if (error.code === "network-denied") throw error;
        rules = null;
      }
      if (this.robots.size > 500) this.robots.clear();
      this.robots.set(target.origin, { at: this.clock(), rules });
    }
    if (rules === null) throw fail(`robots.txt de ${target.hostname} injoignable : lecture refusée.`, 502, "robots-denied");
    return robotsAllows(rules, `${target.pathname}${target.search}`, WEB_AGENT);
  }

  // media:video: metadata and captions read by yt-dlp, never a download; the URL must be both a known video
  // platform (fixed list in Noyau) and one of the plugin's network hosts.
  async mediaVideo(pluginId, { url } = {}) {
    let target;
    try { target = new URL(String(url || "")); } catch { throw fail("Adresse invalide."); }
    let known = false;
    try { known = isReadableVideo(target.href); } catch { known = false; }
    if (!known) throw fail("Plateforme vidéo non prise en charge (YouTube, TikTok, Instagram).", 400, "video-host");
    await this.relayAddress(pluginId, target, { allowPrivate: false });
    this.spend(`video:${pluginId}`, 20, 10 * 60_000, "Trop de vidéos lues. Réessayez dans quelques minutes.");
    try {
      return await this.videoReader(target.href);
    } catch (error) {
      if (error?.code === "ENOENT") throw fail("yt-dlp n'est pas installé sur ce serveur : lecture des vidéos indisponible.", 503, "video-unavailable");
      if (error?.killed || error?.signal) throw fail("Lecture de la vidéo trop longue (45 s au plus).", 504, "video-timeout");
      throw fail("Vidéo illisible ou privée.", 502, "video-failed");
    }
  }

  // web:capture: throwaway Chromium, one capture at a time for the whole instance; see plugin-capture.js.
  async webCapture(pluginId, { url, responses, html = false } = {}) {
    const patterns = capturePatterns(responses);
    if (this.capturing) throw fail("Une capture est déjà en cours. Réessayez dans un instant.", 429, "capture-busy");
    this.capturing = true;
    try {
      return await this.capture({ url, patterns, html: html === true, check: (target) => this.relayAddress(pluginId, target, { allowPrivate: false }), fetchPinned: (target, init) => this.pinnedFetch(target, init) });
    } finally {
      this.capturing = false;
    }
  }

  // ai:complete: one completion from Noyau's model, charged to the account that triggered it. Text in, text (or
  // checked JSON) out: no tools, threads or agent memory. Audit keeps sizes and duration, never the text.
  async complete(pluginId, profileId, { system = "", prompt = "", json = false, maxTokens } = {}) {
    if (this.state(pluginId)?.aiOff) throw fail("IA coupée pour ce plugin dans sa fiche.", 403, "ai-disabled");
    if (!this.aiComplete) throw fail("IA indisponible sur ce serveur.", 503, "ai-unavailable");
    const input = { system: String(system || ""), prompt: String(prompt || "") };
    const size = input.system.length + input.prompt.length;
    if (!input.prompt.trim()) throw fail("prompt vide.");
    if (size > AI_INPUT_MAX) throw fail(`Texte trop long pour l'IA (${AI_INPUT_MAX} caractères au plus).`, 413);
    const account = profileId || this.primaryProfileId();
    if (!account) throw fail("Aucun compte pour imputer l'appel à l'IA.", 409, "ai-unavailable");
    this.spend(`ai:${pluginId}:${profileId ? account : "background"}`, profileId ? AI_CALLS : AI_BACKGROUND_CALLS, AI_WINDOW_MS, "Trop d'appels à l'IA. Réessayez dans quelques minutes.");
    const tokens = Math.min(AI_OUTPUT_TOKENS, Math.max(1, Math.round(Number(maxTokens) || AI_OUTPUT_TOKENS)));
    const started = this.clock();
    let text = "", ok = false;
    try {
      const reply = await this.aiComplete({ profileId: account, system: input.system, prompt: input.prompt, json: json === true, maxTokens: tokens, signal: AbortSignal.timeout(AI_TIMEOUT_MS) });
      text = String(reply?.text ?? reply ?? "");
      if (json === true) {
        const start = text.indexOf("{"), end = text.lastIndexOf("}");
        let data;
        try { data = JSON.parse(text.slice(start, end + 1)); } catch { throw fail("Réponse de l'IA illisible (JSON attendu).", 502, "ai-invalid"); }
        if (start < 0 || !data || typeof data !== "object" || Array.isArray(data)) throw fail("Réponse de l'IA illisible (JSON attendu).", 502, "ai-invalid");
        ok = true;
        return { json: data };
      }
      ok = true;
      return { text };
    } catch (error) {
      if (error?.statusCode) throw error;
      throw fail(error?.name === "TimeoutError" ? "L'IA a mis trop de temps à répondre." : "IA injoignable pour le moment.", 502, "ai-failed");
    } finally {
      await this.audit({ action: "plugin.ai.complete", pluginId, profileId: account, background: !profileId, inputChars: size, outputChars: text.length, ms: this.clock() - started, ok }).catch(() => {});
    }
  }

  // Sliding window counter shared by the network-heavy capabilities.
  spend(key, max, windowMs, message) {
    const at = this.clock();
    const recent = (this.budgets.get(key) || []).filter((time) => at - time < windowMs);
    if (recent.length >= max) throw fail(message, 429, "rate-limited");
    recent.push(at);
    this.budgets.set(key, recent);
  }

  async relayedResponse(pluginId, { url, method = "GET", headers = {}, body }, maxBytes, tooLarge, { publicWeb = false, beforeHop = null } = {}) {
    let target;
    try { target = new URL(url); } catch { throw fail("Adresse invalide."); }
    let verb = String(method).toUpperCase();
    let payload = ["GET", "HEAD"].includes(verb) ? undefined : body;
    let sent = Object.fromEntries(Object.entries(headers || {}).filter(([name]) => !/^(cookie|host|connection|content-length|transfer-encoding)$/i.test(name)).slice(0, 30).map(([name, value]) => [name, String(value).slice(0, 4000)]));
    const signal = AbortSignal.timeout(15_000);
    for (let hop = 0; ; hop += 1) {
      const address = await this.relayAddress(pluginId, target, publicWeb ? { anyHost: true, allowPrivate: false } : {});
      if (beforeHop) await beforeHop(target);
      const response = await this.pinnedFetch(target, { address, method: verb, headers: sent, body: payload, signal, maxBytes, tooLarge });
      const location = response.headers.get("location");
      if (!REDIRECTS.has(response.status) || !location) {
        const buffer = Buffer.from(await response.arrayBuffer());
        if (buffer.length > maxBytes) throw fail(tooLarge, 502);
        const keep = ["content-type", "etag", "last-modified", "cache-control"];
        return { status: response.status, url: target.href, headers: Object.fromEntries(keep.map((name) => [name, response.headers.get(name)]).filter(([, value]) => value)), buffer };
      }
      if (hop >= MAX_REDIRECTS) throw fail(`Trop de redirections (${MAX_REDIRECTS} au plus).`, 502, "network-denied");
      let next;
      try { next = new URL(location, target); } catch { throw fail("Redirection invalide.", 502); }
      if (next.origin !== target.origin) sent = Object.fromEntries(Object.entries(sent).filter(([name]) => !CREDENTIAL_HEADERS.test(name)));
      if (response.status === 303 || (verb === "POST" && [301, 302].includes(response.status))) { verb = verb === "HEAD" ? "HEAD" : "GET"; payload = undefined; }
      target = next;
    }
  }

  // Validates one hop and returns the single address the socket may connect to.
  // anyHost (web:read): every public host, never a private address; allowPrivate false: no exception for named hosts.
  async relayAddress(pluginId, target, { anyHost = false, allowPrivate = true } = {}) {
    if (target.protocol !== "https:") throw fail("Seul https:// est permis.", 403, "network-denied");
    if (target.username || target.password) throw fail("Identifiants dans l'adresse refusés.", 403, "network-denied");
    const host = target.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    const hosts = this.granted(pluginId).filter((permission) => permission.startsWith(NETWORK_PREFIX)).map((permission) => permission.slice(NETWORK_PREFIX.length));
    const explicit = allowPrivate && hosts.includes(host);
    if (!anyHost && !hosts.includes(host) && !hosts.some((pattern) => pattern === "*" || (pattern.startsWith("*.") && host.endsWith(pattern.slice(1))))) throw fail(`Réseau refusé : ${host} n'est pas dans les permissions du plugin.`, 403, "network-denied");
    const addresses = net.isIP(host) ? [{ address: host }] : await this.lookup(host).catch(() => { throw fail(`Hôte introuvable : ${host}.`, 502); });
    if (!addresses?.length || addresses.some(({ address }) => !net.isIP(String(address)))) throw fail(`Hôte introuvable : ${host}.`, 502);
    if (!explicit && addresses.some(({ address }) => !isPublicAddress(address))) throw fail(`Réseau refusé : ${host} pointe vers une adresse privée.`, 403, "network-denied");
    return addresses[0].address;
  }

  async noyauCall(pluginId, profileId, { name, args = {} }) {
    if (name === "notify") {
      if (!this.granted(pluginId).includes("notifications")) throw fail("Permission notifications non accordée.", 403, "permission-denied");
      await this.notify(profileId, { kind: "plugin", title: String(args.title || this.entry(pluginId).manifest.name).slice(0, 200), body: String(args.body || "").slice(0, 1000) });
      return { sent: true };
    }
    const call = NOYAU_CALLS[name];
    if (!call) throw fail(`ctx.noyau.${name} inconnu.`);
    if (!this.granted(pluginId).includes(call.permission)) throw fail(`Permission ${call.permission} non accordée.`, 403, "permission-denied");
    if (!this.noyauApi) throw fail("API Noyau indisponible.", 503);
    const [method, apiPath, body] = call.request(args || {});
    const data = await this.noyauApi({ pluginId, profileId, name: this.entry(pluginId).manifest.name })(method, apiPath, body);
    return call.map ? call.map(data) : data;
  }

  stopAll() { this.runtime.stopAll(); }
}

// « POST /sync » or « GET /items/:id » against one call; same pattern rules as the plugin's own routes.
export function deviceRouteMatches(route, method, routePath) {
  const [verb, pattern] = route.split(" ");
  if (verb !== method) return false;
  const regex = new RegExp(`^${pattern.replace(/\/+$/, "").replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/:[a-zA-Z_]\w*/g, "[^/]+")}/?$`);
  return regex.test(routePath || "/");
}

const storageKey = (key) => {
  if (typeof key !== "string" || !key || key.length > 200) throw fail("Clé de stockage invalide (200 caractères au plus).");
  return key;
};

const publicSource = (source) => source.kind === "registry" ? { kind: "registry", id: source.id, version: source.version, commit: source.commit } : source.kind === "folder" ? { kind: "folder", path: source.path } : source.kind === "git" ? { kind: "git", url: source.url, ...(source.ref ? { ref: source.ref } : {}) } : { kind: "archive", name: String(source.name || "archive.tgz").slice(0, 120) };

async function readIcon(dir, manifest) {
  if (!manifest.icon || !manifest.icon.toLowerCase().endsWith(".svg")) return null;
  const text = await fs.readFile(path.join(dir, manifest.icon), "utf8").catch(() => null);
  return text && text.length <= 50_000 ? text : null;
}

function summary(contributes) {
  return Object.fromEntries(Object.entries(contributes).map(([key, value]) => [key, Array.isArray(value) ? value.length : value ? 1 : 0]).filter(([, count]) => count));
}
