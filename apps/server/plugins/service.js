// SPDX-License-Identifier: AGPL-3.0-only
// Core plugin coordinator (docs/plugins.md): manifests, install/update/uninstall lifecycle,
// per-account data isolation (U2), schedules, devices, frames and capability dispatch.
import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MANIFEST_FILE, compareVersions, connectionRoute, parseVersion, permissionInfo, satisfies, scheduleMs, validateManifest } from "../../../packages/shared/plugin-manifest.js";
import { sanitizeBlocks } from "../../../packages/shared/plugin-blocks.js";
import { pinnedHttpsRequest } from "../public-url-fetch.js";
import { SessionStore } from "../session-store.js";
import { readVideo } from "../video-reader.js";
import { maskText } from "../mission-browser/secret-mask.js";
import { open as openBox, seal } from "../vault.js";
import { packageImages, readAsset } from "./assets.js";
import { NOYAU_CALLS, completeAi, fetchThumbnail, mediaVideo, relayAddress, relayFetch, runNoyauCall, webRead } from "./capabilities.js";
import { capturePage, capturePatterns } from "./capture.js";
import { PluginDevices } from "./devices.js";
import { FRAME_DOCUMENT_CSP, buildFrameDocument, createFrameToken, resolveFrameTarget } from "./frames.js";
import { confirmThirdPartyPlugin, contributionFeatures, discardStagedPlugin, readPluginIcon, stageThirdPartyPlugin, summarizeContributes, sweepStagedPreviews, uninstallPlugin } from "./installer.js";
import { LEGACY_MODULES, importLegacyModuleData, migrateLegacyModules, pendingLegacyReinstalls, reinstallPendingLegacy, resolveLegacyRoute, resolveToolAlias } from "./legacy.js";
import { stagePackage } from "./package.js";
import { REGISTRY_PUBLIC_KEY, fetchRegistryIndex, registryListing, verifyRegistryIndex } from "./registry.js";
import { PluginFiles } from "./files.js";
import { PluginRuntime } from "./runtime.js";
import { PluginStorage, SHARED_SEGMENT, storageKey } from "./storage.js";

export { FRAME_DOCUMENT_CSP, NOYAU_CALLS };

const SDK_DIR = fileURLToPath(new URL("../../../packages/plugin-sdk/", import.meta.url));
const TRASH_DAYS = 30;
const STAGING_TTL_MS = 60 * 60_000;
const RETURN_STATE_TTL_MS = 10 * 60_000;
const RETURN_STATES_MAX = 5;
const SCHEDULE_TICK_MS = 60_000;

const fail = (message, statusCode = 400, code) => Object.assign(new Error(message), { statusCode, ...(code ? { code } : {}) });
const now = () => new Date().toISOString();

const CONTRIBUTION_CHECKS = {
  tool: (manifest, name) => (manifest.contributes.tools || []).some((item) => item.name === name),
  view: (manifest, name) => (manifest.contributes.views || []).some((item) => item.id === name && item.kind === "blocks"),
  widget: (manifest, name) => (manifest.contributes.widgets || []).some((item) => item.id === name),
  offline: (manifest, name) => (manifest.contributes.offline?.collections || []).some((item) => item.name === name),
};

// The host also accepts a trailing slash, and a route declared for every method.
const isChangeRoute = (manifest, routePath) => {
  const wanted = String(routePath || "").replace(/\/+$/, "");
  return (manifest.contributes.changes || []).some(({ plan, apply }) => [plan, apply].some((route) => route.split(" ")[1] === wanted));
};

export class PluginService {
  constructor({ pluginsDir, dataDir, version, legacyModules = () => ({}), onLegacyChange = async () => {}, noyauApi = null, openProjectFile = async () => { throw fail("Project files unavailable.", 503); }, notify = async () => {}, adminIds = () => [], accounts = () => [], primaryProfileId = () => null, runtime = null, sdkDir = SDK_DIR, pinnedFetch = pinnedHttpsRequest, lookup = (host) => dns.lookup(host, { all: true }), clock = () => Date.now(), audit = async () => {}, registry = {}, videoReader = readVideo, capture = capturePage, aiComplete = null, aiEngines = async () => [], outgoingHeld = () => false }) {
    Object.assign(this, { outgoingHeld, pluginsDir, dataDir, version, legacyModules, onLegacyChange, noyauApi, openProjectFile, notify, adminIds, accounts, primaryProfileId, sdkDir, pinnedFetch, lookup, clock, audit, videoReader, capture, aiComplete, aiEngines });
    this.robots = new Map();
    this.returnStates = new Map();
    this.budgets = new Map();
    this.staged = new Map();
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
    this.frameKey = crypto.randomBytes(32);
    this.files = new PluginFiles({ dir: path.join(this.root, "uploads"), clock });
    this.storageStore = new PluginStorage({ rootDir: this.root, granted: (id) => this.granted(id) });
    this.runtime = runtime || new PluginRuntime({ handle: (method, params, context) => this.hostCall(method, params, context), onDisable: (id) => this.crashDisable(id) });
  }

  dir(...parts) { return path.join(this.root, ...parts); }
  verified(id) { return this.bundled.has(id) || this.state(id)?.source?.kind === "registry"; }

  async load() {
    await fs.mkdir(this.root, { recursive: true });
    await Promise.all([this.store.load(), this.requests.load(), this.devices.load(), this.scheduleRuns.load(), this.files.load()]);
    const entries = await fs.readdir(this.pluginsDir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries.filter((item) => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
      const dir = path.join(this.pluginsDir, entry.name);
      try {
        const raw = JSON.parse(await fs.readFile(path.join(dir, MANIFEST_FILE), "utf8"));
        const { ok, errors, manifest } = validateManifest(raw, { bundled: true });
        if (!ok) throw new Error(errors.join(" "));
        if (manifest.id !== entry.name) throw new Error(`le dossier doit s'appeler ${manifest.id}`);
        this.bundled.set(manifest.id, { manifest, dir, icon: await readPluginIcon(dir, manifest) });
      } catch (error) {
        this.problems.push({ dir: entry.name, error: error.message });
      }
    }
    for (const [id, state] of Object.entries(this.store.all())) {
      if (state?.source?.kind === "bundled" || !state?.installed || this.bundled.has(id)) continue;
      const dir = this.dir("installed", id, state.version);
      try {
        // The reserved "noyau-" prefix was checked at install; files here are our own installed copy.
        const { ok, errors, manifest } = validateManifest(JSON.parse(await fs.readFile(path.join(dir, MANIFEST_FILE), "utf8")), { official: true });
        if (!ok) throw new Error(errors.join(" "));
        this.thirdParty.set(id, { manifest, dir, icon: await readPluginIcon(dir, manifest) });
      } catch (error) {
        this.problems.push({ dir: id, error: error.message });
      }
    }
    await this.migrate();
    await this.cleanup();
  }

  async cleanup() {
    const sweep = async (dir, maxAge) => {
      for (const name of await fs.readdir(dir).catch(() => [])) {
        const full = path.join(dir, name);
        const stat = await fs.stat(full).catch(() => null);
        if (stat && this.clock() - stat.mtimeMs > maxAge) await fs.rm(full, { recursive: true, force: true });
      }
    };
    await sweep(this.dir("trash"), TRASH_DAYS * 86_400_000);
    await sweep(this.dir("staging"), STAGING_TTL_MS);
    await this.sweepStaged();
  }

  sweepStaged() { return sweepStagedPreviews(this); }
  migrate() { return migrateLegacyModules({ bundled: this.bundled, thirdParty: this.thirdParty, store: this.store, legacyModules: this.legacyModules }); }
  pendingReinstalls() { return pendingLegacyReinstalls(this.store); }
  reinstallPending() { return reinstallPendingLegacy(this); }
  importLegacyData(id) { return importLegacyModuleData(this, id); }
  legacyRoute(pathname) { return resolveLegacyRoute(this.bundled, pathname); }
  toolAlias(name) { return resolveToolAlias(this.bundled, name); }

  returnRoute(id, routePath) {
    const manifest = this.entry(id)?.manifest;
    if (!this.active(id) || !manifest?.permissions?.includes("returns") || !this.granted(id).includes("returns") || !manifest.contributes?.returns?.includes(routePath)) return null;
    return `/api/plugins/${id}/routes${routePath}`;
  }

  // In-memory one-time state for OAuth/bank returns: a restart just requires starting sign-in again.
  newReturnState(pluginId, profileId) {
    this.need(pluginId, "returns");
    if (!profileId) throw fail("No account in a background task: cannot register third-party callback.", 400);
    const time = this.clock();
    for (const [state, item] of this.returnStates) if (item.expires <= time) this.returnStates.delete(state);
    const own = [...this.returnStates].filter(([, item]) => item.pluginId === pluginId && item.profileId === profileId);
    if (own.length >= RETURN_STATES_MAX) this.returnStates.delete(own[0][0]);
    const state = crypto.randomBytes(32).toString("base64url");
    this.returnStates.set(state, { pluginId, profileId, expires: time + RETURN_STATE_TTL_MS });
    return state;
  }

  // Claims the one-time return state bound to this plugin and account to block login-CSRF.
  claimReturnState(id, method, routePath, query, profileId) {
    if (String(method || "GET").toUpperCase() !== "GET" || !this.entry(id)?.manifest?.contributes?.returns?.includes(routePath)) return;
    const state = typeof query?.state === "string" ? query.state : "";
    const item = state ? this.returnStates.get(state) : null;
    if (item) this.returnStates.delete(state);
    if (!item || item.expires <= this.clock() || item.pluginId !== id || !profileId || item.profileId !== profileId) {
      throw fail("Callback refused: link expired, already used, or opened from another account. Restart the sign-in.", 403, "return-state");
    }
  }

  entry(id) { return this.bundled.get(id) || this.thirdParty.get(id) || null; }
  state(id) { return this.store.get(id); }
  compatible(manifest) { return satisfies(this.version, manifest.noyau); }
  active(id) { const entry = this.entry(id), state = this.state(id); return Boolean(entry && state?.installed && state.enabled && this.compatible(entry.manifest)); }
  availableTo(id, { admin }) { return this.active(id) && (admin || this.state(id).availability === "members"); }
  granted(id) { return this.state(id)?.granted || []; }

  routeAllowed(pathname, role) {
    for (const [id, legacy] of Object.entries(LEGACY_MODULES)) if (legacy.routes.some((pattern) => pattern.test(pathname))) return this.availableTo(id, role);
    return true;
  }

  toolAllowed(name, role) {
    for (const [id, legacy] of Object.entries(LEGACY_MODULES)) if (this.bundled.has(id) && legacy.tools.includes(name)) return this.availableTo(id, role);
    return true;
  }

  legacyFlags(role) {
    return Object.fromEntries(Object.entries(LEGACY_MODULES).filter(([id]) => this.entry(id)).map(([id, { module }]) => [module, this.availableTo(id, role)]));
  }

  describe(id) {
    const entry = this.entry(id);
    if (!entry) return null;
    const { manifest } = entry, state = this.state(id) || {}, bundled = this.bundled.has(id);
    return {
      id, name: manifest.name, version: manifest.version, description: manifest.description, author: manifest.author, license: manifest.license,
      homepage: manifest.homepage || null, icon: entry.icon, categories: manifest.categories || [],
      kind: bundled ? "bundled" : "community", verified: this.verified(id), featured: false,
      source: bundled ? { kind: "bundled" } : state.source || null,
      installed: state.installed === true, enabled: state.enabled === true, availability: state.availability || manifest.availability,
      compatible: this.compatible(manifest), noyau: manifest.noyau,
      permissions: manifest.permissions.map(permissionInfo),
      contributes: summarizeContributes(manifest.contributes), features: contributionFeatures(manifest.contributes),
      settings: bundled ? [] : this.settingsView(id),
      runtime: bundled || !manifest.server ? null : { ...this.runtime.status(id), disabledReason: state.disabledReason || null },
      requests: this.requestsFor(id),
      ai: manifest.permissions.includes("ai:complete") ? { enabled: !state.aiOff } : null,
      installedAt: state.installedAt || null, updatedAt: state.updatedAt || null,
    };
  }

  list() { return { plugins: [...this.bundled.keys(), ...this.thirdParty.keys()].map((id) => this.describe(id)), problems: this.problems }; }

  contributions(role) {
    const plugins = [];
    for (const [id, { manifest, icon }] of [...this.bundled, ...this.thirdParty]) {
      if (!this.availableTo(id, role)) continue;
      const { views = [], widgets = [], commands = [], slashCommands = [], offline = null, connections = [] } = manifest.contributes;
      // Services whose key an agent can create: the page of the plugin may ask Noyau for it (noyau:connect).
      const creates = connections.filter((item) => item.create).map(({ id: connection, title, create }) => ({ id: connection, title, create }));
      const bundled = this.bundled.has(id);
      // Granted permissions travel to the client so the frame bridge enforces them before reading core data.
      plugins.push({
        id, name: manifest.name, version: manifest.version, icon, kind: bundled ? "bundled" : "community", verified: this.verified(id),
        permissions: bundled ? [] : this.granted(id), views: views.map(({ entry: _entry, ...view }) => view),
        widgets, commands, slashCommands, ...(offline ? { offline } : {}), ...(creates.length ? { connections: creates } : {}),
        ...(!bundled && manifest.contributes.devices && this.granted(id).includes("devices") ? { devices: true } : {}),
      });
    }
    return { plugins };
  }

  catalog(role, profileId) {
    const out = [];
    for (const [id, { manifest, icon }] of [...this.bundled, ...this.thirdParty]) {
      const state = this.state(id);
      if (!state?.installed || !this.compatible(manifest)) continue;
      const bundled = this.bundled.has(id);
      out.push({
        id, name: manifest.name, description: manifest.description, version: manifest.version, icon, kind: bundled ? "bundled" : "community", verified: this.verified(id),
        source: { kind: bundled ? "bundled" : state.source?.kind || "unknown" }, contributes: summarizeContributes(manifest.contributes || {}),
        available: this.availableTo(id, role), requested: Boolean(this.requests.get(`${id}:${profileId}`)),
      });
    }
    return { plugins: out };
  }

  require(id) { const entry = this.entry(id); if (!entry) throw fail("Plugin not found.", 404); return entry; }

  async update(id, changes) {
    const { manifest } = this.require(id);
    const current = this.state(id);
    if (!current?.installed) throw fail("Plugin not installed.", 409);
    const next = { ...current, updatedAt: now() };
    if (typeof changes.enabled === "boolean") {
      if (changes.enabled && !this.compatible(manifest)) throw fail(`Ce plugin demande Noyau ${manifest.noyau}.`, 409);
      next.enabled = changes.enabled;
      if (changes.enabled) { delete next.disabledReason; this.runtime.reset(id); }
      else this.runtime.stop(id);
    }
    if (changes.availability !== undefined) {
      if (!["admins", "members"].includes(changes.availability)) throw fail("Invalid availability.");
      next.availability = changes.availability;
    }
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
    for (const adminId of this.adminIds()) {
      await this.notify(adminId, { kind: "plugin", level: "alert", title: `Plugin ${this.entry(id)?.manifest.name || id} disabled`, body: "It crashed 5 times in a row. Re-enable it in Administration > Plugins.", tag: `plugin-crash-${id}` }).catch(() => {});
    }
  }

  async install(id, { accepted = [] } = {}) {
    const { manifest } = this.require(id);
    if (!this.bundled.has(id)) throw fail("A third-party plugin must be reinstalled from its source.", 409);
    if (this.state(id)?.installed) throw fail("Plugin already installed.", 409);
    if (!this.compatible(manifest)) throw fail(`Ce plugin demande Noyau ${manifest.noyau}.`, 409);
    const missing = manifest.permissions.filter((permission) => !accepted.includes(permission));
    if (missing.length) throw fail(`Permissions to accept: ${missing.join(", ")}.`, 422);
    const previous = this.state(id) || {};
    await this.store.set(id, { ...previous, installed: true, enabled: true, availability: previous.availability || manifest.availability, granted: manifest.permissions, version: manifest.version, source: { kind: "bundled" }, installedAt: now(), updatedAt: now() });
    await this.syncLegacy(id);
    return this.describe(id);
  }

  async registryCatalog() {
    const { index, signature } = await this.registry.fetchIndex();
    const verified = verifyRegistryIndex(index, signature, { publicKey: this.registry.publicKey });
    // The whole index is signature-checked above, so every listed release is signed.
    const listing = registryListing(verified).map((plugin) => {
      const installed = this.state(plugin.id)?.installed ? this.state(plugin.id).version : null;
      const compatible = !plugin.noyau || satisfies(this.version, plugin.noyau);
      return {
        ...plugin, signed: true, compatible, installed,
        update: Boolean(installed && compatible && parseVersion(installed) && parseVersion(plugin.version) && compareVersions(plugin.version, installed) > 0),
        permissions: plugin.permissions.map((permission) => permissionInfo(permission) || { id: permission, label: permission, risk: "high" }),
      };
    });
    this.onCatalogue?.(listing);
    return { plugins: listing };
  }

  stage(source) { return stageThirdPartyPlugin(this, source); }
  confirm(token, options) { return confirmThirdPartyPlugin(this, token, options); }
  discard(token) { return discardStagedPlugin(this, token); }
  uninstall(id, options) { return uninstallPlugin(this, id, options); }

  async syncLegacy(id) { const module = LEGACY_MODULES[id]?.module; if (module) await this.onLegacyChange(module, this.active(id)); }

  async setLegacy(module, enabled) {
    const id = Object.keys(LEGACY_MODULES).find((key) => LEGACY_MODULES[key].module === module);
    if (!id || !this.bundled.has(id)) return false;
    if (!this.state(id)?.installed) return true;
    await this.update(id, { enabled });
    return true;
  }

  secretKey() { return this.storageStore.secretKey(); }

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
    if (this.bundled.has(id)) throw fail("This plugin has no settings here.", 409);
    const current = this.state(id);
    const settings = { ...(current.settings || {}) }, secrets = { ...(current.secrets || {}) };
    for (const setting of manifest.contributes.settings || []) {
      if (!(setting.key in input)) continue;
      const value = input[setting.key];
      if (setting.type === "secret") {
        if (value === null || value === "") delete secrets[setting.key];
        else if (typeof value === "string" && value.length <= 4000) secrets[setting.key] = seal(await this.secretKey(), value);
        else throw fail(`${setting.label}: invalid value.`);
        continue;
      }
      if (value === null) { delete settings[setting.key]; continue; }
      if (setting.type === "number" && !Number.isFinite(Number(value))) throw fail(`${setting.label} : nombre attendu.`);
      if (setting.type === "boolean" && typeof value !== "boolean") throw fail(`${setting.label}: expected yes or no.`);
      if (setting.type === "select" && !setting.options.includes(String(value))) throw fail(`${setting.label}: invalid choice.`);
      settings[setting.key] = setting.type === "number" ? Number(value) : setting.type === "boolean" ? value : String(value).slice(0, 2000);
    }
    await this.store.set(id, { ...current, settings, secrets, updatedAt: now() });
    return this.settingsView(id);
  }

  requestsFor(id) {
    return Object.values(this.requests.all()).filter((item) => item.pluginId === id).sort((a, b) => a.at.localeCompare(b.at));
  }

  async request(id, { profileId, name, admin }, message = "") {
    const { manifest } = this.require(id);
    if (!this.state(id)?.installed) throw fail("Plugin not installed.", 404);
    if (this.availableTo(id, { admin })) throw fail("This plugin is already available to you.", 409);
    const key = `${id}:${profileId}`;
    if (this.requests.get(key)) return { requested: true };
    await this.requests.set(key, { pluginId: id, profileId, name: String(name || "").slice(0, 80), message: String(message || "").slice(0, 300), at: now() });
    for (const adminId of this.adminIds()) {
      await this.notify(adminId, { kind: "plugin", title: `${name || "A member"} requested ${manifest.name}`, body: message ? String(message).slice(0, 200) : "Open in Administration > Plugins.", url: "/?view=settings&section=administration", tag: `plugin-request-${key}` }).catch(() => {});
    }
    return { requested: true };
  }

  async clearRequests(id, profileId = null) {
    for (const key of Object.keys(this.requests.all())) {
      if (key.startsWith(`${id}:`) && (!profileId || key === `${id}:${profileId}`)) await this.requests.remove(key);
    }
  }

  runnable(id, role) {
    const entry = this.thirdParty.get(id);
    if (!entry || !this.availableTo(id, role)) throw fail("Plugin unavailable.", 404, "plugin-disabled");
    if (!entry.manifest.server) throw fail("This plugin has no server code.", 404);
    return entry;
  }

  async invoke(id, kind, name, input, { profileId, admin, device = null, interactive = false, isChange = false }) {
    const { manifest, dir } = this.runnable(id, { admin });
    if (!profileId) throw fail("Unknown account.", 401);
    if (kind === "route" && !isChange && isChangeRoute(manifest, input?.path)) throw fail("Only Noyau calls this route, once the owner allowed the change on its card.", 403, "noyau-only");
    const check = CONTRIBUTION_CHECKS[kind];
    if (check && !check(manifest, name)) throw fail(`Unknown ${kind === "tool" ? "tool" : kind === "view" ? "view" : kind === "widget" ? "widget" : "offline collection"}.`, 404);
    if (kind === "route") this.claimReturnState(id, input?.method, input?.path, input?.query, profileId);
    const plugin = { id, version: manifest.version, codeDir: dir, entry: path.join(dir, manifest.server) };
    try {
      const result = await this.runtime.invoke(plugin, kind, name, input, { pluginId: id, profileId, admin: admin === true, interactive: interactive === true && kind === "route" && !device, settings: this.settingValues(id), ...(device ? { device } : {}) });
      if (kind === "route") this.announceConnection(manifest, input, result, profileId);
      return kind === "view" || kind === "widget" ? sanitizeBlocks(result) : result;
    } catch (error) {
      const status = { "plugin-timeout": 504, "plugin-backoff": 503, "plugin-disabled": 503, "plugin-exit": 502 }[error.code] || 500;
      throw fail(error.message, status, error.code);
    }
  }

  // One step ("plan" or "apply") of a change this plugin declares, for a plugin of the signed catalogue only (change-requests.js).
  async callChange(id, changeId, step, body, { profileId, admin }) {
    const { manifest } = this.runnable(id, { admin });
    if (this.state(id)?.source?.kind !== "registry") throw fail("This plugin does not come from the Noyau catalogue.", 403, "not-catalogue");
    const change = (manifest.contributes.changes || []).find((item) => item.id === changeId);
    if (!change) throw fail(`This version of ${manifest.name} does not let agents ask for this change. Update it first.`, 409, "not-available");
    const [method, routePath] = change[step].split(" ");
    return this.invoke(id, "route", null, { method, path: routePath, query: {}, body }, { profileId, admin, isChange: true });
  }

  // A service connected by any path (the plugin's page, an agent's card, a key Noyau delivers) is told to who waits for it.
  announceConnection({ id, contributes }, { method, path, body }, reply, profileId) {
    if (reply?.status >= 300) return;
    const connection = (contributes.connections || []).find((item) => item.route === `${method} ${path}`);
    if (!connection || !body?.[connection.field]) return;
    const project = connection.field === "project" ? body.project || body[connection.field] : body.project;
    // Not awaited: the route's own caller may hold what the listener needs.
    void Promise.resolve(this.onConnection?.({ plugin: id, connection, projectId: typeof project === "string" ? project : null, profileId })).catch(() => {});
  }

  // What the voice assistant may do with plugins: the deep links and read-only queries a plugin declares in contributes.voice,
  // for plugins the account may use and that were granted voice:read (built-ins are trusted).
  voiceDeclarations(role) {
    const out = [];
    for (const [id, { manifest }] of [...this.bundled, ...this.thirdParty]) {
      const voice = manifest.contributes?.voice;
      if (!voice || !this.availableTo(id, role)) continue;
      if (!this.bundled.has(id) && !this.granted(id).includes("voice:read")) continue;
      out.push({ id, name: manifest.name, links: voice.links || [], queries: (voice.queries || []).filter(() => Boolean(manifest.server)) });
    }
    return out;
  }

  // One declared query, called as GET with a query string the host already checked; the reply body is JSON for the model.
  async voiceQuery(id, queryId, query, { profileId, admin }) {
    const { manifest } = this.runnable(id, { admin });
    if (!this.bundled.has(id)) this.need(id, "voice:read");
    const declared = (manifest.contributes?.voice?.queries || []).find((item) => item.id === queryId);
    if (!declared) throw fail("Unknown voice query.", 404);
    const [, routePath] = declared.route.split(" ");
    const reply = await this.invoke(id, "route", null, { method: "GET", path: routePath, query, body: null }, { profileId, admin });
    if (Number.isInteger(reply?.status) && (reply.status < 200 || reply.status >= 300)) throw fail(`The plugin answered ${reply.status}.`, 502);
    return reply?.body ?? null;
  }

  // Hands one secret to the route a connection declares. Only says whether the plugin took it: its answer could quote the value.
  async connectService(id, connectionId, value, options) {
    return (await this.offerSecret(id, connectionId, value, options)).ok;
  }

  // Same, with the plugin's reason when it refuses, the value masked: for the account's owner, never for an agent.
  async offerSecret(id, connectionId, value, { profileId, admin, projectId = null }) {
    const { manifest, dir } = this.runnable(id, { admin });
    this.need(id, "secrets:account");
    const connection = (manifest.contributes.connections || []).find((item) => item.id === connectionId);
    if (!connection) throw fail("Unknown service.", 404);
    this.runtime.hide({ id, version: manifest.version, codeDir: dir, entry: path.join(dir, manifest.server) }, value);
    try {
      const reply = await this.invoke(id, "route", null, { ...connectionRoute(connection), query: {}, body: { ...(projectId ? { project: projectId } : {}), [connection.field]: value } }, { profileId, admin });
      if (reply?.status === undefined || (reply.status >= 200 && reply.status < 300)) return { ok: true };
      const code = reply.body?.code || null;
      // The caller just verified this key: the plugin's advice to make another would be wrong.
      const error = code === "key" ? `${manifest.name} did not accept this key, which Noyau had just checked. Update ${manifest.name}, then try again.` : typeof reply.body?.error === "string" ? maskText(reply.body.error, [value]).slice(0, 300) : null;
      return { ok: false, code, error };
    } catch { return { ok: false, error: null }; }
  }

  // A photo or a video picked in a page of the plugin. The page then gives its id to the plugin's own route.
  async receiveFile(id, stream, { name, length }, { profileId, admin }) {
    this.runnable(id, { admin });
    if (!profileId) throw fail("Unknown account.", 401);
    this.need(id, "files:device");
    return this.files.receive(id, profileId, stream, { name, length });
  }

  // A copy of a file of the project's shared Files: from there on it is used, limited and removed like a picked one.
  async projectFile(pluginId, profileId, { projectId, name } = {}) {
    this.need(pluginId, "projects:files");
    if (!profileId) throw fail("No account in a background task.", 400);
    const { stream, size } = await this.openProjectFile(String(projectId || ""), profileId, String(name || ""));
    try { return await this.files.receive(pluginId, profileId, stream, { name, length: size }); } finally { stream.destroy(); }
  }

  deviceFile(pluginId, profileId, id) {
    this.needFiles(pluginId);
    const entry = this.files.get(pluginId, profileId, id);
    if (!entry) throw fail("This file is no longer available. Choose it again.", 404, "file-gone");
    return this.files.outgoing(entry);
  }

  mcpTools(role) {
    const out = [];
    for (const [id, { manifest }] of this.thirdParty) {
      if (!manifest.server || !this.availableTo(id, role)) continue;
      for (const tool of manifest.contributes.tools || []) {
        out.push({ name: `p_${id.replace(/-/g, "_")}__${tool.name}`.slice(0, 64), description: `[${manifest.name}] ${tool.description}`, inputSchema: tool.inputSchema, pluginId: id, tool: tool.name });
      }
    }
    return out;
  }

  async callTool(name, args, { profileId, admin }) {
    const tool = this.mcpTools({ admin }).find((item) => item.name === name);
    return tool ? { result: await this.invoke(tool.pluginId, "tool", tool.tool, { arguments: args || {} }, { profileId, admin }) } : null;
  }

  // --- Scheduled background tasks: one concurrent run per task, without account unless the task has scope "account" ---

  startSchedules({ tickMs = SCHEDULE_TICK_MS } = {}) {
    this.stopSchedules();
    this.scheduleTimer = setInterval(() => { this.runDueSchedules(); }, tickMs);
    this.scheduleTimer.unref?.();
  }

  stopSchedules() { clearInterval(this.scheduleTimer); this.scheduleTimer = null; }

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

  // profileId: the account that asks. A task with scope "account" then runs for that account only.
  runScheduleNow(pluginId, scheduleId, profileId = null) {
    const entry = this.thirdParty.get(pluginId);
    const schedule = (entry?.manifest.contributes.schedules || []).find((item) => item.id === scheduleId);
    if (!schedule) throw fail("Unknown background task.", 404);
    if (!this.active(pluginId)) throw fail("Plugin unavailable.", 404, "plugin-disabled");
    const run = schedule.scope === "account" && profileId
      ? this.startAccountSchedule(pluginId, scheduleId, { id: profileId, admin: this.adminIds().includes(profileId) })
      : this.startSchedule(pluginId, scheduleId);
    run?.catch(() => {});
    return { started: Boolean(run) };
  }

  async runSchedule(id, scheduleId) {
    if (this.outgoingHeld()) return;
    const startedAt = this.clock();
    let outcome;
    try {
      const schedule = this.thirdParty.get(id).manifest.contributes.schedules.find((item) => item.id === scheduleId);
      if (schedule.scope === "account") await this.runForAccounts(id, scheduleId);
      else await this.invokeSchedule(id, scheduleId, { id: null, admin: false });
      outcome = { lastRunAt: startedAt, ok: true };
    } catch (error) {
      outcome = { lastRunAt: startedAt, ok: false, error: String(error?.message || error).slice(0, 300) };
    }
    await this.scheduleRuns.set(`${id}/${scheduleId}`, { ...outcome, durationMs: this.clock() - startedAt });
    return outcome;
  }

  invokeSchedule(id, scheduleId, account) {
    const { manifest, dir } = this.thirdParty.get(id);
    return this.runtime.invoke({ id, version: manifest.version, codeDir: dir, entry: path.join(dir, manifest.server) }, "schedule", scheduleId, {}, { pluginId: id, profileId: account.id, admin: account.admin, settings: this.settingValues(id) });
  }

  startAccountSchedule(id, scheduleId, account) {
    const key = `${id}/${scheduleId}/${account.id}`;
    if (this.scheduleRunning.has(key)) return null;
    const run = this.invokeSchedule(id, scheduleId, account).finally(() => this.scheduleRunning.delete(key));
    this.scheduleRunning.set(key, run);
    return run;
  }

  // One account after the other; a failure never keeps the next accounts from running.
  async runForAccounts(id, scheduleId) {
    const errors = [];
    for (const account of this.accounts()) {
      if (!this.availableTo(id, account) || !await this.storageStore.hasData(id, account.id)) continue;
      try { await this.startAccountSchedule(id, scheduleId, account); }
      catch (error) { errors.push(error); }
    }
    if (errors.length) throw errors[0];
  }

  // --- Paired devices ---

  deviceCapable(id, role) {
    const entry = this.runnable(id, role);
    if (!entry.manifest.contributes.devices || !this.granted(id).includes("devices")) throw fail("Ce plugin n'accepte pas d'appareils.", 404);
    return entry;
  }

  async addDevice(id, { profileId, admin }, label) { this.deviceCapable(id, { admin }); return this.devices.add(id, profileId, label); }
  listDevices(id, { profileId, admin }) { this.deviceCapable(id, { admin }); return this.devices.list(id, profileId); }
  async revokeDevice(id, { profileId, admin }, deviceId) { this.deviceCapable(id, { admin }); if (!await this.devices.revoke(id, profileId, deviceId)) throw fail("Device not found.", 404); return { revoked: true }; }

  async deviceRoute(id, token, { method, path: routePath, query, body }) {
    const entry = this.thirdParty.get(id);
    if (!entry?.manifest.contributes.devices || !this.active(id) || !this.granted(id).includes("devices")) throw fail("Plugin unavailable.", 404, "plugin-disabled");
    const device = this.devices.authenticate(id, token);
    // A pairing outlives neither its account nor a suspension: a disabled account gets it back only once enabled again.
    if (!device || !this.accounts().some((account) => account.id === device.profileId)) throw fail("Device not paired, expired, or revoked.", 401, "device-unknown");
    const verb = String(method || "GET").toUpperCase();
    if (!entry.manifest.contributes.devices.routes.some((route) => deviceRouteMatches(route, verb, routePath))) throw fail("This route is not available to devices.", 404);
    const admin = this.adminIds().includes(device.profileId);
    if (!this.availableTo(id, { admin })) throw fail("Plugin unavailable.", 404, "plugin-disabled");
    return this.invoke(id, "route", null, { method: verb, path: routePath, query, body: body ?? null }, { profileId: device.profileId, admin, device });
  }

  // --- Frames and package assets ---

  frameToken(id, viewId, { profileId, admin }) {
    const { manifest } = this.require(id);
    const view = (manifest.contributes.views || []).find((item) => item.id === viewId && item.kind === "frame");
    if (!view || this.bundled.has(id) || !this.availableTo(id, { admin })) throw fail("View unavailable.", 404);
    return createFrameToken({ id, view, profileId, admin, frameKey: this.frameKey, clock: this.clock });
  }

  frameFile(token, relative) { return this.frameTarget(token, relative).file; }

  frameTarget(token, relative) {
    return resolveFrameTarget({
      token, relative, frameKey: this.frameKey, clock: this.clock,
      resolveView: (pluginId, viewId, admin) => {
        const entry = this.thirdParty.get(pluginId);
        const view = entry?.manifest.contributes.views?.find((item) => item.id === viewId && item.kind === "frame");
        return view && this.availableTo(pluginId, { admin }) ? { entry, view, permissions: this.granted(pluginId) } : null;
      },
    });
  }

  async asset(id, name, { admin }) {
    const entry = this.thirdParty.get(id);
    if (!entry || !this.availableTo(id, { admin })) throw fail("Plugin unavailable.", 404);
    return { ...(await readAsset(entry.dir, name)), version: entry.manifest.version };
  }

  async assetList(id, { admin }) {
    const entry = this.thirdParty.get(id);
    if (!entry || !this.availableTo(id, { admin })) throw fail("Plugin unavailable.", 404);
    return { version: entry.manifest.version, assets: (await packageImages(entry.dir)).map((file) => ({ path: file.path, bytes: file.bytes })) };
  }

  async frameDocument(id, viewId, { admin }) {
    const entry = this.thirdParty.get(id);
    const view = entry?.manifest.contributes.views?.find((item) => item.id === viewId && item.kind === "frame");
    if (!view || !this.availableTo(id, { admin })) throw fail("View unavailable.", 404);
    return buildFrameDocument({ entry, view, permissions: this.granted(id) });
  }

  // --- Host call dispatcher for sandboxed plugin workers ---

  async hostCall(method, params, context) {
    const { pluginId, profileId } = context;
    if (method.startsWith("storage.") && !profileId) throw fail("No account in a background task: use ctx.sharedStorage.", 400);
    if (method.startsWith("storage.") || method.startsWith("shared.")) {
      const isShared = method.startsWith("shared.");
      if (isShared) this.need(pluginId, "storage:shared");
      const segment = isShared ? SHARED_SEGMENT : profileId;
      const op = method.slice(method.indexOf(".") + 1);
      if (op === "get") return (await this.storage(pluginId, segment))[storageKey(params.key)] ?? null;
      if (op === "list") return Object.keys(await this.storage(pluginId, segment));
      if (op === "set") return this.writeStorage(pluginId, segment, (data) => { data[storageKey(params.key)] = params.value ?? null; });
      if (op === "delete") return this.writeStorage(pluginId, segment, (data) => { delete data[storageKey(params.key)]; });
    }
    const deps = { granted: this.granted(pluginId), lookup: this.lookup, pinnedFetch: this.pinnedFetch, robots: this.robots, budgets: this.budgets, clock: this.clock, videoReader: this.videoReader };
    switch (method) {
      case "secrets.get": {
        const setting = this.require(pluginId).manifest.contributes.settings?.find((item) => item.key === params.name && item.type === "secret");
        const box = setting ? this.state(pluginId)?.secrets?.[setting.key] : null;
        return box ? openBox(await this.secretKey(), box) : null;
      }
      case "accountSecrets.get": case "accountSecrets.set": case "accountSecrets.delete":
        return this.accountSecret(pluginId, profileId, method.slice(15), params);
      case "returns.state": return this.newReturnState(pluginId, profileId);
      case "fetch": return relayFetch(deps, { ...params, file: params.file ? this.deviceFile(pluginId, profileId, params.file) : null });
      case "files.fromProject": return this.projectFile(pluginId, profileId, params);
      case "files.get": this.needFiles(pluginId); return this.files.describe(this.files.get(pluginId, profileId, params.id));
      case "files.delete": this.needFiles(pluginId); return this.files.delete(pluginId, profileId, params.id);
      case "media.thumbnail": this.need(pluginId, "media:thumbnail"); return fetchThumbnail(deps, params);
      case "web.read": this.need(pluginId, "web:read"); return webRead(deps, pluginId, params);
      case "web.capture": this.need(pluginId, "web:capture"); return this.webCapture(pluginId, params);
      case "media.video": this.need(pluginId, "media:video"); return mediaVideo(deps, pluginId, params);
      case "ai.complete":
        this.need(pluginId, "ai:complete");
        if (params?.web === true) this.need(pluginId, "ai:web");
        return completeAi({ aiOff: this.state(pluginId)?.aiOff, aiComplete: this.aiComplete, aiEngines: this.aiEngines, primaryProfileId: this.primaryProfileId, budgets: this.budgets, clock: this.clock, audit: this.audit }, pluginId, profileId, params);
      case "ai.engines": this.need(pluginId, "ai:complete"); return this.state(pluginId)?.aiOff ? [] : this.aiEngines();
      case "schedules.run": this.need(pluginId, "schedules"); return this.runScheduleNow(pluginId, String(params.id || ""), profileId);
      case "noyau": return runNoyauCall({ pluginId, pluginName: this.entry(pluginId).manifest.name, views: (this.entry(pluginId).manifest.contributes?.views || []).map((view) => view.id), profileId, interactive: context.interactive === true, granted: this.granted(pluginId), notify: this.notify, noyauApi: this.noyauApi }, params);
      default: throw fail(`Unknown call: ${method}.`);
    }
  }

  async webCapture(pluginId, { url, responses, html = false } = {}) {
    const patterns = capturePatterns(responses);
    if (this.capturing) throw fail("A capture is already in progress. Try again shortly.", 429, "capture-busy");
    this.capturing = true;
    try {
      const granted = this.granted(pluginId);
      return await this.capture({ url, patterns, html: html === true, check: (target) => relayAddress(granted, this.lookup, target, { allowPrivate: false }), fetchPinned: (target, init) => this.pinnedFetch(target, init) });
    } finally {
      this.capturing = false;
    }
  }

  need(pluginId, permission) { if (!this.granted(pluginId).includes(permission)) throw fail(`${permission} permission not granted.`, 403, "permission-denied"); }
  // The files a plugin holds came from the device or from a project: either permission lets it use them.
  needFiles(pluginId) { if (!this.granted(pluginId).includes("projects:files")) this.need(pluginId, "files:device"); }
  storage(pluginId, profileId) { return this.storageStore.read(pluginId, profileId); }
  writeStorage(pluginId, profileId, change) { return this.storageStore.write(pluginId, profileId, change); }
  writeAccountSecret(pluginId, profileId, name, value) { return this.storageStore.writeAccountSecret(pluginId, profileId, name, value); }
  purgeAccountSecrets(pluginId) { return this.storageStore.purgeAccountSecrets(pluginId); }
  accountSecret(pluginId, profileId, op, params = {}) { this.need(pluginId, "secrets:account"); return this.storageStore.accountSecret(pluginId, profileId, op, params); }
  stopAll() { this.stopSchedules(); this.runtime.stopAll(); }
}

export function deviceRouteMatches(route, method, routePath) {
  const [verb, pattern] = route.split(" ");
  if (verb !== method) return false;
  const regex = new RegExp(`^${pattern.replace(/\/+$/, "").replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/:[a-zA-Z_]\w*/g, "[^/]+")}/?$`);
  return regex.test(routePath || "/");
}
