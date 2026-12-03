// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { CLAUDE_ACCOUNT_PROVIDER_ENV } from "./claude-account-env.js";
import { claudePlan } from "./subscription-plan.js";
import { swallow } from "./observability.js";

const exec = promisify(execFile);

// Type d'abonnement affiché à côté du compte : { id: "max_5x", label: "Max 5x" } (voir subscription-plan.js).
export const claudeAccountPlan = (status = {}, profile = null) => claudePlan({ status, profile });
export const claudePlanLabel = (status = {}, profile = null) => claudeAccountPlan(status, profile)?.label || null;

async function readJson(file) {
  try { const value = JSON.parse(await fs.readFile(file, "utf8")); return value && typeof value === "object" && !Array.isArray(value) ? value : {}; }
  catch { return {}; }
}

// Ajoute les clés manquantes sans toucher aux autres; fichier illisible = laissé tel quel.
async function mergeJson(file, defaults) {
  let current = {};
  try { current = JSON.parse(await fs.readFile(file, "utf8")); }
  catch (error) { if (error.code !== "ENOENT") return; }
  if (!current || typeof current !== "object" || Array.isArray(current)) return;
  const missing = Object.entries(defaults).filter(([key]) => !Object.hasOwn(current, key));
  if (!missing.length) return;
  const temporary = `${file}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try { await fs.writeFile(temporary, JSON.stringify({ ...current, ...Object.fromEntries(missing) }, null, 2), { mode: 0o600 }); await fs.rename(temporary, file); }
  catch (error) { await fs.rm(temporary, { force: true }).catch(() => {}); throw error; }
}
const ID = /^claude-[a-f0-9]{24}$/;

// Fournisseurs compatibles avec l'API Anthropic (OpenRouter, routeur local vers une API OpenAI…).
export const CLAUDE_ROUTER_PRESETS = {
  openrouter: { label: "OpenRouter", baseUrl: "https://openrouter.ai/api" },
  custom: { label: "API compatible", baseUrl: null },
};

// HTTPS obligatoire, sauf vers un routeur local (claude-code-router, LiteLLM…).
export function routerBaseUrl(preset, value) {
  const known = CLAUDE_ROUTER_PRESETS[preset];
  if (!known) throw new Error("Fournisseur inconnu.");
  if (known.baseUrl) return known.baseUrl;
  let url;
  try { url = new URL(String(value || "").trim()); } catch { throw new Error("Adresse du fournisseur invalide."); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) throw new Error("Adresse en https:// requise (http:// seulement vers ce PC).");
  if (url.username || url.password || url.search || url.hash) throw new Error("Adresse du fournisseur invalide : pas d'identifiant ni de paramètre dans l'URL.");
  return url.href.replace(/\/$/, "");
}

const ROUTER_MODEL = /^[\w.:/@-]{1,120}$/;
const ROUTER_TOKEN = /^[\x21-\x7e]{8,512}$/;

// Store labels only. Claude Code owns authentication and its isolated directory;
// Noyau must never import, export, print or receive OAuth credentials.
export class ClaudeAccounts {
  constructor({ store, root = path.join(os.homedir(), ".local", "share", "noyau", "claude-accounts"), sharedRoot = path.join(os.homedir(), ".claude"), binary = "claude", run = exec } = {}) {
    this.store = store;
    this.root = path.resolve(root);
    this.binary = binary;
    this.sharedRoot = path.resolve(sharedRoot);
    this.run = run;
    this.isEnabled = () => true;
  }

  directory(id) {
    if (!ID.test(String(id))) throw new Error("Compte Claude introuvable.");
    return path.join(this.root, id);
  }

  configFor(id) {
    if (!id) return null;
    if (!this.store.get(id)) throw new Error("Compte Claude introuvable.");
    return this.directory(id);
  }

  async add(name) {
    name = String(name || "").trim();
    if (!name || name.length > 60 || /[\x00-\x1f\x7f]/.test(name)) throw new Error("Nom de compte invalide.");
    const id = `claude-${crypto.randomBytes(12).toString("hex")}`;
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    await fs.mkdir(this.directory(id), { mode: 0o700 });
    try { await this.store.set(id, { name, createdAt: new Date().toISOString() }); }
    catch (error) { await fs.rmdir(this.directory(id)).catch(() => {}); throw error; }
    return { id, name };
  }

  isRouter(id) { return Boolean(this.store.get(id)?.router); }

  // Compte « fournisseur » : Claude Code lit l'adresse et la clé dans le settings.json du compte (0600),
  // comme ses propres identifiants ; la clé n'est jamais renvoyée ni journalisée.
  async addRouter({ name, preset, baseUrl, token, model = "" } = {}) {
    const router = this.routerConfig({ preset, baseUrl, model });
    if (!ROUTER_TOKEN.test(String(token || ""))) throw new Error("Clé d'API invalide.");
    const account = await this.add(name);
    try {
      await this.store.set(account.id, { ...this.store.get(account.id), router });
      await this.writeRouterSettings(account.id, { ...router, token: String(token) });
    } catch (error) { await this.store.remove(account.id).catch(() => {}); throw error; }
    return { ...account, router };
  }

  async updateRouter(id, { preset, baseUrl, token = "", model = "" } = {}) {
    const existing = this.store.get(id);
    if (!ID.test(String(id)) || !existing?.router) throw new Error("Fournisseur introuvable.");
    const router = this.routerConfig({ preset: preset || existing.router.preset, baseUrl: baseUrl ?? existing.router.baseUrl, model });
    if (token && !ROUTER_TOKEN.test(String(token))) throw new Error("Clé d'API invalide.");
    await this.writeRouterSettings(id, { ...router, token: token ? String(token) : undefined });
    await this.store.set(id, { ...existing, router });
    return { id, name: existing.name, router };
  }

  routerConfig({ preset, baseUrl, model }) {
    const cleanModel = String(model || "").trim();
    if (cleanModel && !ROUTER_MODEL.test(cleanModel)) throw new Error("Nom de modèle invalide.");
    return { preset, baseUrl: routerBaseUrl(preset, baseUrl), model: cleanModel || null };
  }

  async writeRouterSettings(id, { baseUrl, token, model }) {
    const file = path.join(this.directory(id), "settings.json");
    let current = {};
    try { current = JSON.parse(await fs.readFile(file, "utf8")); }
    catch (error) { if (error.code !== "ENOENT") throw new Error("Réglages du fournisseur illisibles."); }
    if (!current || typeof current !== "object" || Array.isArray(current)) current = {};
    const env = { ...(current.env || {}) };
    if (baseUrl === null) for (const key of ["ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY", "ANTHROPIC_MODEL"]) delete env[key];
    else {
      env.ANTHROPIC_BASE_URL = baseUrl;
      if (token !== undefined) env.ANTHROPIC_AUTH_TOKEN = token;
      // Vide exprès : une clé Anthropic de l'environnement ne doit pas passer avant celle du fournisseur.
      env.ANTHROPIC_API_KEY = "";
      if (model) env.ANTHROPIC_MODEL = model; else delete env.ANTHROPIC_MODEL;
    }
    const next = { ...current, env };
    if (!Object.keys(env).length) delete next.env;
    const temporary = `${file}.${crypto.randomBytes(6).toString("hex")}.tmp`;
    try { await fs.writeFile(temporary, JSON.stringify(next, null, 2), { mode: 0o600 }); await fs.rename(temporary, file); }
    catch (error) { await fs.rm(temporary, { force: true }).catch(() => {}); throw error; }
  }

  async routerTokenSet(id) {
    const settings = await readJson(path.join(this.directory(id), "settings.json"));
    return typeof settings.env?.ANTHROPIC_AUTH_TOKEN === "string" && settings.env.ANTHROPIC_AUTH_TOKEN.length > 0;
  }

  async rename(id, name) {
    const existing = this.store.get(id);
    if (!ID.test(String(id)) || !existing) throw new Error("Compte Claude introuvable.");
    name = String(name || "").trim();
    if (!name || name.length > 60 || /[\x00-\x1f\x7f]/.test(name)) throw new Error("Nom de compte invalide.");
    await this.store.set(id, { ...existing, name });
    return { id, name };
  }

  async remove(id, sessions) {
    if (!ID.test(String(id)) || !this.store.get(id)) throw new Error("Compte Claude introuvable.");
    if (Object.values(sessions).some((session) => session?.claudeAccountId === id)) throw new Error("Compte utilisé par un agent : change d'abord son compte.");
    // Keep authentication and conversation files on disk for recovery; a provider key is erased.
    if (this.isRouter(id)) await this.writeRouterSettings(id, { baseUrl: null }).catch(swallow("claude-accounts.router.reset", { ignore: ["ENOENT"] }));
    await this.store.remove(id);
  }

  // Share instructions and skills, not credentials, settings or account data.
  // Never overwrite files the account already owns.
  async prepare(id, { autoCompactWindow } = {}) {
    const directory = this.configFor(id);
    const stat = await fs.lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Répertoire du compte Claude invalide.");
    for (const name of ["CLAUDE.md", "skills"]) {
      const source = path.join(this.sharedRoot, name), target = path.join(directory, name);
      if (!await fs.stat(source).then(() => true, () => false)) continue;
      try { await fs.symlink(source, target); } catch (error) { if (error.code !== "EEXIST") throw error; }
    }
    // Sans ces réglages, un compte neuf affiche l'accueil (thème) et la confirmation du mode sans permission:
    // les agents lancés en arrière-plan restent figés dessus. On complète seulement les clés absentes.
    const sharedSettings = await readJson(path.join(this.sharedRoot, "settings.json"));
    const sharedConfig = await readJson(path.join(path.dirname(this.sharedRoot), ".claude.json"));
    await mergeJson(path.join(directory, "settings.json"), {
      theme: sharedSettings.theme || "dark",
      ...(sharedSettings.skipDangerousModePermissionPrompt ? { skipDangerousModePermissionPrompt: true } : {}),
    });
    await mergeJson(path.join(directory, ".claude.json"), {
      hasCompletedOnboarding: true,
      ...(sharedConfig.lastOnboardingVersion ? { lastOnboardingVersion: sharedConfig.lastOnboardingVersion } : {}),
    });
    if (autoCompactWindow !== undefined) await this.applyAutoCompact(id, autoCompactWindow);
  }

  // Fenêtre de compactage native de Claude Code, réglée pour toute l'instance: le réglage global remplace
  // les choix par modèle (/autocompact), sinon ceux-ci l'emporteraient en silence. null = défaut de Claude.
  async applyAutoCompact(id, tokens) {
    const file = path.join(this.configFor(id), "settings.json");
    let current;
    try { current = JSON.parse(await fs.readFile(file, "utf8")); }
    catch (error) { if (error.code !== "ENOENT") return false; current = {}; }
    if (!current || typeof current !== "object" || Array.isArray(current)) return false;
    const next = { ...current };
    if (Number.isFinite(tokens) && tokens > 0) next.autoCompactWindow = Math.round(tokens); else delete next.autoCompactWindow;
    if (next.modelSettings && typeof next.modelSettings === "object") {
      next.modelSettings = Object.fromEntries(Object.entries(next.modelSettings).map(([model, value]) => {
        if (!value || typeof value !== "object" || !Object.hasOwn(value, "autoCompactWindow")) return [model, value];
        const { autoCompactWindow: _drop, ...rest } = value;
        return [model, rest];
      }).filter(([, value]) => !value || typeof value !== "object" || Object.keys(value).length));
      if (!Object.keys(next.modelSettings).length) delete next.modelSettings;
    }
    if (JSON.stringify(next) === JSON.stringify(current)) return false;
    const temporary = `${file}.${crypto.randomBytes(6).toString("hex")}.tmp`;
    try { await fs.writeFile(temporary, JSON.stringify(next, null, 2), { mode: 0o600 }); await fs.rename(temporary, file); }
    catch (error) { await fs.rm(temporary, { force: true }).catch(() => {}); throw error; }
    return true;
  }

  async applyAutoCompactAll(tokens) {
    for (const { id } of this.list()) await this.applyAutoCompact(id, tokens).catch(() => {});
  }

  async assertCompatible(id, cwd) {
    // Le settings.json d'un compte fournisseur porte justement son adresse : seuls les réglages du projet comptent.
    const paths = this.isRouter(id) ? [] : [path.join(this.configFor(id), "settings.json")];
    let current;
    try { current = await fs.realpath(cwd); }
    catch { throw new Error("Dossier de l'agent illisible : changement de compte annulé."); }
    for (;;) {
      paths.push(path.join(current, ".claude", "settings.json"), path.join(current, ".claude", "settings.local.json"));
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
    for (const file of paths) {
      let settings;
      try { settings = JSON.parse(await fs.readFile(file, "utf8")); }
      catch (error) { if (error.code === "ENOENT") continue; throw new Error("Réglages Claude illisibles : changement de compte annulé."); }
      if (!settings || typeof settings !== "object" || settings.apiKeyHelper || CLAUDE_ACCOUNT_PROVIDER_ENV.some((key) => Object.hasOwn(settings.env || {}, key))) throw new Error("Ce projet impose un autre fournisseur : changement de compte annulé.");
    }
  }

  list() {
    return Object.entries(this.store.all()).filter(([id, entry]) => ID.test(id) && typeof entry?.name === "string").map(([id, entry]) => ({ id, name: entry.name, enabled: this.isEnabled(id) !== false, ...(entry.router ? { router: { preset: entry.router.preset, label: CLAUDE_ROUTER_PRESETS[entry.router.preset]?.label || "API", baseUrl: entry.router.baseUrl, model: entry.router.model || null } } : {}) }));
  }

  loginCommand(id) {
    if (!this.store.get(id)) throw new Error("Compte Claude introuvable.");
    if (this.isRouter(id)) return null;
    const quote = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;
    return `env ${CLAUDE_ACCOUNT_PROVIDER_ENV.map((key) => `-u ${key}`).join(" ")} CLAUDE_CONFIG_DIR=${quote(this.directory(id))} ${quote(this.binary)} auth login --claudeai`;
  }

  // Only a one-way, in-memory identity comparison leaves this method; never
  // return account details or authentication output to the browser or logs.
  async inspect(id = null) {
    if (id && !this.store.get(id)) throw new Error("Compte Claude introuvable.");
    // Fournisseur : « connecté » = clé enregistrée ; pas d'identité, donc jamais choisi par la bascule automatique.
    if (id && this.isRouter(id)) return { connected: await this.routerTokenSet(id), identity: null, plan: null };
    const env = { ...process.env, ...(id ? { CLAUDE_CONFIG_DIR: this.directory(id) } : {}) };
    if (!id) delete env.CLAUDE_CONFIG_DIR;
    for (const key of CLAUDE_ACCOUNT_PROVIDER_ENV) delete env[key];
    try {
      const { stdout } = await this.run(this.binary, ["auth", "status", "--json"], { env, timeout: 10_000, maxBuffer: 64 * 1024 });
      const status = JSON.parse(stdout);
      const connected = status.loggedIn === true && status.authMethod === "claude.ai";
      const email = typeof status.email === "string" ? status.email.trim().toLowerCase() : "";
      const organization = typeof status.orgId === "string" ? status.orgId.trim() : "";
      const identity = connected && email && organization ? crypto.createHash("sha256").update(`${email}\0${organization}`).digest("hex") : null;
      const config = await readJson(path.join(id ? this.directory(id) : os.homedir(), ".claude.json"));
      const profile = String(config.oauthAccount?.emailAddress || "").trim().toLowerCase() === email ? config.oauthAccount : null;
      return { connected, identity, plan: connected ? claudeAccountPlan(status, profile) : null };
    } catch { return { connected: false, identity: null, plan: null }; }
  }

  // An idle account's access token lapses after a few hours. Claude Code renews it on its next request, so
  // the cheapest documented request is sent: one word to Haiku, no tools, MCP, settings hooks or saved session.
  async renewToken(id) {
    if (!id || this.isRouter(id)) throw new Error("Compte Claude introuvable.");
    const env = { ...process.env, CLAUDE_CONFIG_DIR: this.configFor(id) };
    for (const key of CLAUDE_ACCOUNT_PROVIDER_ENV) delete env[key];
    const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-claude-renew-"));
    try {
      await this.run(this.binary, ["-p", "ok", "--model", "haiku", "--max-turns", "1", "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--disable-slash-commands", "--setting-sources", "project", "--output-format", "json"], { env, cwd, timeout: 90_000, maxBuffer: 256 * 1024 });
    } finally {
      await fs.rm(cwd, { recursive: true, force: true });
    }
  }

  async connected(id = null) {
    return (await this.inspect(id)).connected;
  }
}
