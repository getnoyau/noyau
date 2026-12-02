// SPDX-License-Identifier: AGPL-3.0-only
// Plugins (docs/plugins.md) : manifests, état d'installation, disponibilité par rôle, contributions servies aux clients,
// et plugins tiers isolés (lot 2) : installation, stockage par compte, secrets scellés, relais réseau, API Noyau filtrée.
import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HOOKS, HOOK_PERMISSION, MANIFEST_FILE, NETWORK_PREFIX, permissionInfo, satisfies, validateManifest } from "../shared/plugin-manifest.js";
import { sanitizeBlocks } from "../shared/plugin-blocks.js";
import { isPublicAddress, stagePackage } from "./plugin-package.js";
import { fetchRegistryIndex, registryListing, stageRegistryPlugin, verifyRegistryIndex } from "./plugin-registry.js";
import { REGISTRY_PUBLIC_KEY } from "./plugin-registry-key.js";
import { pinnedHttpsRequest } from "./public-url-fetch.js";
import { PluginRuntime } from "./plugin-runtime.js";
import { SessionStore } from "./session-store.js";
import { open as openBox, seal } from "./vault.js";

// Plugins intégrés issus des anciens modules : leurs routes, leurs outils MCP et leur interrupteur historique.
export const LEGACY_MODULES = {
  "noyau-calendar": { module: "calendar", routes: [/^\/api\/calendar(?:\/|$)/], tools: ["calendar"] },
  "noyau-groceries": { module: "groceries", routes: [/^\/api\/(?:mobile\/)?groceries(?:\/|$)/], tools: [] },
  "noyau-budget": { module: "budget", routes: [/^\/api\/finance(?:\/|$)/], tools: [] },
};

export const SDK_DIR = fileURLToPath(new URL("../packages/plugin-sdk/", import.meta.url));
const TRASH_DAYS = 30;
const STAGING_MS = 60 * 60_000;
const STORAGE_MAX = 1024 * 1024;
const FETCH_MAX = 5 * 1024 * 1024;
const FRAME_TTL = 60 * 60_000;
const MAX_REDIRECTS = 5;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const CREDENTIAL_HEADERS = /^(authorization|proxy-authorization|cookie)$/i;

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
  constructor({ pluginsDir, dataDir, version, legacyModules = () => ({}), onLegacyChange = async () => {}, noyauApi = null, notify = async () => {}, adminIds = () => [], runtime = null, sdkDir = SDK_DIR, pinnedFetch = pinnedHttpsRequest, lookup = (host) => dns.lookup(host, { all: true }), clock = () => Date.now(), audit = async () => {}, registry = {} }) {
    Object.assign(this, { pluginsDir, version, legacyModules, onLegacyChange, noyauApi, notify, adminIds, sdkDir, pinnedFetch, lookup, clock, audit });
    this.registry = { fetchIndex: fetchRegistryIndex, publicKey: REGISTRY_PUBLIC_KEY, stage: stagePackage, ...registry };
    this.root = path.join(dataDir, "plugins");
    this.store = new SessionStore(path.join(this.root, "state.json"));
    this.requests = new SessionStore(path.join(this.root, "requests.json"));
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
        const { ok, errors, manifest } = validateManifest(JSON.parse(await fs.readFile(path.join(dir, MANIFEST_FILE), "utf8")));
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
    if (changes.length) await this.store.setMany(changes);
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
      if (legacy.routes.some((pattern) => pattern.test(pathname))) return this.bundled.has(id) ? this.availableTo(id, role) : true;
    }
    return true;
  }

  toolAllowed(name, role) {
    for (const [id, legacy] of Object.entries(LEGACY_MODULES)) if (legacy.tools.includes(name)) return this.bundled.has(id) ? this.availableTo(id, role) : true;
    return true;
  }

  // Interrupteurs historiques (Réglages > Modules, client app-modules.js) vus par ce profil.
  legacyFlags(role) {
    return Object.fromEntries(Object.entries(LEGACY_MODULES).filter(([id]) => this.bundled.has(id)).map(([id, { module }]) => [module, this.availableTo(id, role)]));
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
      plugins.push({ id, name: manifest.name, icon, kind: bundled ? "bundled" : "community", verified: this.verified(id), views: views.map(({ entry: _entry, ...view }) => view), widgets, commands, slashCommands, ...(offline ? { offline } : {}) });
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
      installedAt: previous?.installedAt || now(), updatedAt: now(),
    });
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
    for (const file of ["package.json", "index.js", "blocks.js", "offline.js"]) await fs.copyFile(path.join(this.sdkDir, file), path.join(target, file)).catch(() => {});
  }

  // Désinstaller : un intégré garde ses données ; un tiers part du disque, ses données vont à la corbeille (30 jours) si demandé.
  async uninstall(id, { purge = false } = {}) {
    this.require(id);
    const current = this.state(id);
    if (!current?.installed) throw fail("Plugin non installé.", 409);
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

  async invoke(id, kind, name, input, { profileId, admin }) {
    const { manifest, dir } = this.runnable(id, { admin });
    if (!profileId) throw fail("Compte inconnu.", 401);
    if (kind === "tool" && !(manifest.contributes.tools || []).some((tool) => tool.name === name)) throw fail("Outil inconnu.", 404);
    if (kind === "view" && !(manifest.contributes.views || []).some((view) => view.id === name && view.kind === "blocks")) throw fail("Vue inconnue.", 404);
    if (kind === "widget" && !(manifest.contributes.widgets || []).some((widget) => widget.id === name)) throw fail("Widget inconnu.", 404);
    if (kind === "offline" && !(manifest.contributes.offline?.collections || []).some((collection) => collection.name === name)) throw fail("Collection hors ligne inconnue.", 404);
    const plugin = { id, version: manifest.version, codeDir: dir, entry: path.join(dir, manifest.server) };
    try {
      const result = await this.runtime.invoke(plugin, kind, name, input, { pluginId: id, profileId, admin: admin === true, settings: this.settingValues(id) });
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

  frameToken(id, viewId, { profileId, admin }) {
    const { manifest } = this.require(id);
    const view = (manifest.contributes.views || []).find((item) => item.id === viewId && item.kind === "frame");
    if (!view || this.bundled.has(id) || !this.availableTo(id, { admin })) throw fail("Vue indisponible.", 404);
    const body = Buffer.from(JSON.stringify({ p: id, v: viewId, u: profileId, a: admin === true, e: this.clock() + FRAME_TTL })).toString("base64url");
    const token = `${body}.${crypto.createHmac("sha256", this.frameKey).update(body).digest("base64url")}`;
    return { token, url: `/plugin-frame/${token}/${path.posix.basename(view.entry)}` };
  }

  frameFile(token, relative) {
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
    return file;
  }

  // --- Côté serveur des appels du plugin (ctx.storage, ctx.secrets, ctx.fetch, ctx.noyau) ---

  async hostCall(method, params, context) {
    const { pluginId, profileId } = context;
    switch (method) {
      case "storage.get": return (await this.storage(pluginId, profileId))[storageKey(params.key)] ?? null;
      case "storage.list": return Object.keys(await this.storage(pluginId, profileId));
      case "storage.set": return this.writeStorage(pluginId, profileId, (data) => { data[storageKey(params.key)] = params.value ?? null; });
      case "storage.delete": return this.writeStorage(pluginId, profileId, (data) => { delete data[storageKey(params.key)]; });
      case "secrets.get": {
        const setting = this.require(pluginId).manifest.contributes.settings?.find((item) => item.key === params.name && item.type === "secret");
        const box = setting ? this.state(pluginId)?.secrets?.[setting.key] : null;
        return box ? openBox(await this.secretKey(), box) : null;
      }
      case "fetch": return this.relayFetch(pluginId, params);
      case "noyau": return this.noyauCall(pluginId, profileId, params);
      default: throw fail(`Appel inconnu : ${method}.`);
    }
  }

  storageFile(pluginId, profileId) { return this.dir("data", pluginId, safeSegment(profileId), "storage.json"); }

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
      if (Buffer.byteLength(text) > STORAGE_MAX) throw fail("Stockage du plugin plein (1 Mo par compte).", 413);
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
  async relayFetch(pluginId, { url, method = "GET", headers = {}, body }) {
    let target;
    try { target = new URL(url); } catch { throw fail("Adresse invalide."); }
    let verb = String(method).toUpperCase();
    let payload = ["GET", "HEAD"].includes(verb) ? undefined : body;
    let sent = Object.fromEntries(Object.entries(headers || {}).filter(([name]) => !/^(cookie|host|connection|content-length|transfer-encoding)$/i.test(name)).slice(0, 30).map(([name, value]) => [name, String(value).slice(0, 4000)]));
    const signal = AbortSignal.timeout(15_000);
    for (let hop = 0; ; hop += 1) {
      const address = await this.relayAddress(pluginId, target);
      const response = await this.pinnedFetch(target, { address, method: verb, headers: sent, body: payload, signal, maxBytes: FETCH_MAX, tooLarge: "Réponse trop grande (5 Mo au plus)." });
      const location = response.headers.get("location");
      if (!REDIRECTS.has(response.status) || !location) {
        const buffer = Buffer.from(await response.arrayBuffer());
        if (buffer.length > FETCH_MAX) throw fail("Réponse trop grande (5 Mo au plus).", 502);
        const keep = ["content-type", "etag", "last-modified", "cache-control"];
        return { status: response.status, url: target.href, headers: Object.fromEntries(keep.map((name) => [name, response.headers.get(name)]).filter(([, value]) => value)), body: buffer.toString("utf8") };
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
  async relayAddress(pluginId, target) {
    if (target.protocol !== "https:") throw fail("Seul https:// est permis.", 403, "network-denied");
    if (target.username || target.password) throw fail("Identifiants dans l'adresse refusés.", 403, "network-denied");
    const host = target.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    const hosts = this.granted(pluginId).filter((permission) => permission.startsWith(NETWORK_PREFIX)).map((permission) => permission.slice(NETWORK_PREFIX.length));
    const explicit = hosts.includes(host);
    if (!explicit && !hosts.some((pattern) => pattern === "*" || (pattern.startsWith("*.") && host.endsWith(pattern.slice(1))))) throw fail(`Réseau refusé : ${host} n'est pas dans les permissions du plugin.`, 403, "network-denied");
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
