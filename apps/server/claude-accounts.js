// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { CLAUDE_ACCOUNT_PROVIDER_ENV } from "./claude-account-env.js";
import { claudePlan } from "./subscription-plan.js";
import { readToken, tokenFile } from "./claude-long-token.js";
import { swallow } from "./observability.js";
import { keepsStoredKey } from "../../packages/shared/stored-key.js";

const exec = promisify(execFile);

// Subscription type shown next to the account: { id: "max_5x", label: "Max 5x" } (see subscription-plan.js).
const claudeAccountPlan = (status = {}, profile = null) => claudePlan({ status, profile });

const identityOf = (email, organization) => crypto.createHash("sha256").update(`${email}\0${organization}`).digest("hex");

async function readJson(file) {
  try { const value = JSON.parse(await fs.readFile(file, "utf8")); return value && typeof value === "object" && !Array.isArray(value) ? value : {}; }
  catch { return {}; }
}

// Adds missing keys without touching the others; unreadable file = left as is.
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

// Providers compatible with the Anthropic API (OpenRouter, local router to an OpenAI API…).
const CLAUDE_ROUTER_PRESETS = {
  openrouter: { label: "OpenRouter", baseUrl: "https://openrouter.ai/api" },
  custom: { label: "API compatible", baseUrl: null },
};

// HTTPS required, except toward a local router (claude-code-router, LiteLLM…).
export function routerBaseUrl(preset, value) {
  const known = CLAUDE_ROUTER_PRESETS[preset];
  if (!known) throw new Error("Unknown provider.");
  if (known.baseUrl) return known.baseUrl;
  let url;
  try { url = new URL(String(value || "").trim()); } catch { throw new Error("Invalid provider address."); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) throw new Error("An https:// address is required (http:// is only allowed on this computer).");
  if (url.username || url.password || url.search || url.hash) throw new Error("Invalid provider address: no credentials or parameters allowed in the URL.");
  return url.href.replace(/\/$/, "");
}

const ROUTER_MODEL = /^[\w.:/@-]{1,120}$/;
const ROUTER_TOKEN = /^[\x21-\x7e]{8,512}$/;

// Store labels only. Claude Code owns the ordinary sign-in and its isolated directory; a long-lived token is the one
// credential Noyau keeps, sealed (claude-long-token.js). Never print, log or return either.
export class ClaudeAccounts {
  constructor({ store, root = path.join(os.homedir(), ".local", "share", "noyau", "claude-accounts"), sharedRoot = path.join(os.homedir(), ".claude"), binary = "claude", run = exec } = {}) {
    this.store = store;
    this.root = path.resolve(root);
    this.binary = binary;
    this.sharedRoot = path.resolve(sharedRoot);
    this.run = run;
    this.isEnabled = () => true;
    this.renewals = new Map();
  }

  directory(id) {
    if (!ID.test(String(id))) throw new Error("Claude account not found.");
    return path.join(this.root, id);
  }

  configFor(id) {
    if (!id) return null;
    if (!this.store.get(id)) throw new Error("Claude account not found.");
    return this.directory(id);
  }

  // profileId: the person who added it and decides whom to share it with (none = the primary profile).
  async add(name, profileId = null) {
    name = String(name || "").trim();
    if (!name || name.length > 60 || /[\x00-\x1f\x7f]/.test(name)) throw new Error("Invalid account name.");
    const id = `claude-${crypto.randomBytes(12).toString("hex")}`;
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    await fs.mkdir(this.directory(id), { mode: 0o700 });
    try { await this.store.set(id, { name, ...(profileId ? { profileId } : {}), createdAt: new Date().toISOString() }); }
    catch (error) { await fs.rmdir(this.directory(id)).catch(() => {}); throw error; }
    return { id, name, profileId };
  }

  isRouter(id) { return Boolean(this.store.get(id)?.router); }

  // "Provider" account: Claude Code reads the address and key from the account's settings.json (0600),
  // like its own credentials; the key is never returned nor logged.
  async addRouter({ name, preset, baseUrl, token, model = "", profileId = null } = {}) {
    const router = this.routerConfig({ preset, baseUrl, model });
    if (!ROUTER_TOKEN.test(String(token || ""))) throw new Error("Invalid API key.");
    const account = await this.add(name, profileId);
    try {
      await this.store.set(account.id, { ...this.store.get(account.id), router });
      await this.writeRouterSettings(account.id, { ...router, token: String(token) });
    } catch (error) { await this.store.remove(account.id).catch(() => {}); throw error; }
    return { ...account, router };
  }

  async updateRouter(id, { preset, baseUrl, token = "", model = "" } = {}) {
    const existing = this.store.get(id);
    if (!ID.test(String(id)) || !existing?.router) throw new Error("Provider not found.");
    const router = this.routerConfig({ preset: preset || existing.router.preset, baseUrl: baseUrl ?? existing.router.baseUrl, model });
    if (token && !ROUTER_TOKEN.test(String(token))) throw new Error("Invalid API key.");
    const keep = keepsStoredKey(existing.router.baseUrl, router.baseUrl);
    await this.writeRouterSettings(id, { ...router, token: token ? String(token) : keep ? undefined : "" });
    await this.store.set(id, { ...existing, router });
    return { id, name: existing.name, router };
  }

  routerConfig({ preset, baseUrl, model }) {
    const cleanModel = String(model || "").trim();
    if (cleanModel && !ROUTER_MODEL.test(cleanModel)) throw new Error("Invalid model name.");
    return { preset, baseUrl: routerBaseUrl(preset, baseUrl), model: cleanModel || null };
  }

  async writeRouterSettings(id, { baseUrl, token, model }) {
    const file = path.join(this.directory(id), "settings.json");
    let current = {};
    try { current = JSON.parse(await fs.readFile(file, "utf8")); }
    catch (error) { if (error.code !== "ENOENT") throw new Error("Provider settings are unreadable."); }
    if (!current || typeof current !== "object" || Array.isArray(current)) current = {};
    const env = { ...(current.env || {}) };
    if (baseUrl === null) for (const key of ["ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY", "ANTHROPIC_MODEL"]) delete env[key];
    else {
      env.ANTHROPIC_BASE_URL = baseUrl;
      if (token !== undefined) env.ANTHROPIC_AUTH_TOKEN = token;
      // Empty on purpose: an Anthropic key from the environment must not take precedence over the provider's.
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
    if (!ID.test(String(id)) || !existing) throw new Error("Claude account not found.");
    name = String(name || "").trim();
    if (!name || name.length > 60 || /[\x00-\x1f\x7f]/.test(name)) throw new Error("Invalid account name.");
    await this.store.set(id, { ...existing, name });
    return { id, name };
  }

  async remove(id, sessions) {
    if (!ID.test(String(id)) || !this.store.get(id)) throw new Error("Claude account not found.");
    if (Object.values(sessions).some((session) => session?.claudeAccountId === id)) throw new Error("This account is used by an agent. Change that agent's account first.");
    // Keep authentication and conversation files on disk for recovery; a provider key is erased.
    if (this.isRouter(id)) await this.writeRouterSettings(id, { baseUrl: null }).catch(swallow("claude-accounts.router.reset", { ignore: ["ENOENT"] }));
    await fs.rm(tokenFile(this.directory(id)), { force: true });
    await this.store.remove(id);
  }

  // Share instructions and skills, not credentials, settings or account data.
  // Never overwrite files the account already owns.
  async prepare(id, { autoCompactWindow } = {}) {
    const directory = this.configFor(id);
    const stat = await fs.lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Invalid Claude account directory.");
    for (const name of ["CLAUDE.md", "skills"]) {
      const source = path.join(this.sharedRoot, name), target = path.join(directory, name);
      if (!await fs.stat(source).then(() => true, () => false)) continue;
      try { await fs.symlink(source, target); } catch (error) { if (error.code !== "EEXIST") throw error; }
    }
    // Without these settings, a new account shows the welcome screen (theme) and the no-permission mode confirmation:
    // agents launched in the background stay stuck on them. Only the missing keys are filled in.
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

  // Claude Code's native compaction window, set for the whole instance: the global setting replaces
  // the per-model choices (/autocompact), otherwise those would silently win. null = Claude default.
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
    // A provider account's settings.json carries its address precisely: only the project settings count.
    const paths = this.isRouter(id) ? [] : [path.join(this.configFor(id), "settings.json")];
    let current;
    try { current = await fs.realpath(cwd); }
    catch { throw new Error("Agent folder unreadable: account switch canceled."); }
    for (;;) {
      paths.push(path.join(current, ".claude", "settings.json"), path.join(current, ".claude", "settings.local.json"));
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
    for (const file of paths) {
      let settings;
      try { settings = JSON.parse(await fs.readFile(file, "utf8")); }
      catch (error) { if (error.code === "ENOENT") continue; throw new Error("Claude settings unreadable: account switch canceled."); }
      if (!settings || typeof settings !== "object" || settings.apiKeyHelper || CLAUDE_ACCOUNT_PROVIDER_ENV.some((key) => Object.hasOwn(settings.env || {}, key))) throw new Error("This project enforces another provider: account switch canceled.");
    }
  }

  list() {
    return Object.entries(this.store.all()).filter(([id, entry]) => ID.test(id) && typeof entry?.name === "string").map(([id, entry]) => ({ id, name: entry.name, profileId: entry.profileId || null, enabled: this.isEnabled(id) !== false, ...(entry.router ? { router: { preset: entry.router.preset, label: CLAUDE_ROUTER_PRESETS[entry.router.preset]?.label || "API", baseUrl: entry.router.baseUrl, model: entry.router.model || null } } : {}) }));
  }

  loginCommand(id) {
    if (!this.store.get(id)) throw new Error("Claude account not found.");
    if (this.isRouter(id)) return null;
    const quote = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;
    return `env ${CLAUDE_ACCOUNT_PROVIDER_ENV.map((key) => `-u ${key}`).join(" ")} CLAUDE_CONFIG_DIR=${quote(this.directory(id))} ${quote(this.binary)} auth login --claudeai`;
  }

  // Changes whenever a login, logout or switch rewrites the account's credentials: lets callers skip `claude auth status`
  // (a Node start, ~130 ms of CPU) while nothing changed. Hashed, so no account detail is held in clear.
  async credentialStamp(id = null) {
    if (id && (!this.store.get(id) || this.isRouter(id))) return null;
    const directory = id ? this.directory(id) : path.join(os.homedir(), ".claude");
    const files = await Promise.all([path.join(directory, ".credentials.json"), tokenFile(directory)].map((file) => fs.stat(file).catch(() => null)));
    const account = (await readJson(path.join(id ? this.directory(id) : os.homedir(), ".claude.json"))).oauthAccount || {};
    const parts = [...files.map((stat) => (stat ? `${stat.mtimeMs}:${stat.size}` : "-")), account.accountUuid, account.emailAddress, account.organizationUuid];
    return crypto.createHash("sha256").update(parts.map((part) => String(part ?? "")).join("\0")).digest("hex");
  }

  // Only a one-way, in-memory identity comparison leaves this method; never
  // return account details or authentication output to the browser or logs.
  async inspect(id = null) {
    if (id && !this.store.get(id)) throw new Error("Claude account not found.");
    // Provider: "connected" = key saved; no identity, hence never chosen by the automatic switch.
    if (id && this.isRouter(id)) return { connected: await this.routerTokenSet(id), identity: null, plan: null };
    const setup = id && await readToken(this.directory(id));
    if (setup) return { connected: true, ...await this.longLivedIdentity(id, setup), loginExpiresAt: setup.expiresAt };
    const env = { ...process.env, ...(id ? { CLAUDE_CONFIG_DIR: this.directory(id) } : {}) };
    if (!id) delete env.CLAUDE_CONFIG_DIR;
    for (const key of CLAUDE_ACCOUNT_PROVIDER_ENV) delete env[key];
    try {
      // Signed out, Claude Code answers too, with exit code 1. Without an answer nothing is known: "unchecked".
      const { stdout } = await this.run(this.binary, ["auth", "status", "--json"], { env, timeout: 10_000, maxBuffer: 64 * 1024 }).catch((error) => error);
      const status = JSON.parse(stdout);
      if (typeof status?.loggedIn !== "boolean") throw new Error("Claude Code did not say whether it is signed in.");
      const connected = status.loggedIn === true && status.authMethod === "claude.ai";
      const email = typeof status.email === "string" ? status.email.trim().toLowerCase() : "";
      const organization = typeof status.orgId === "string" ? status.orgId.trim() : "";
      const identity = connected && email && organization ? identityOf(email, organization) : null;
      const config = await readJson(path.join(id ? this.directory(id) : os.homedir(), ".claude.json"));
      const profile = String(config.oauthAccount?.emailAddress || "").trim().toLowerCase() === email ? config.oauthAccount : null;
      const nameMatchesEmail = connected && this.namedAfter(id, email);
      const loginExpiresAt = connected ? Date.parse(status.loginExpiresAt || "") : NaN;
      return { connected, identity, ...(nameMatchesEmail ? { nameMatchesEmail: true } : {}), plan: connected ? claudeAccountPlan(status, profile) : null, ...(Number.isFinite(loginExpiresAt) ? { loginExpiresAt } : {}), ...(!connected && await this.sessionErased(id) ? { sessionLost: true } : {}) };
    } catch { return { connected: false, unchecked: true, identity: null, plan: null, ...(await this.sessionErased(id) ? { sessionLost: true } : {}) }; }
  }

  namedAfter(id, email) {
    return Boolean(id && email && String(this.store.get(id)?.name || "").toLowerCase().includes(email));
  }

  // `auth status` names nobody for a setup token. The organization Anthropic answered is looked up in the profiles of the
  // ordinary sign-ins on this machine, so that the account keeps the identity it had, and a wrong login shows as a duplicate.
  async longLivedIdentity(id, { organizationId }) {
    const directories = [this.directory(id), os.homedir(), ...this.list().map((account) => this.directory(account.id))];
    const profiles = (await Promise.all(directories.map((directory) => readJson(path.join(directory, ".claude.json"))))).map((config) => config.oauthAccount || {});
    const profile = organizationId ? profiles.find((item) => item.organizationUuid === organizationId) : profiles[0];
    const email = String(profile?.emailAddress || "").trim().toLowerCase();
    const organization = organizationId || profile?.organizationUuid || "";
    return {
      identity: organization ? identityOf(email, organization) : null,
      plan: claudeAccountPlan({}, profile || null),
      ...(this.namedAfter(id, email) ? { nameMatchesEmail: true } : {}),
    };
  }

  // Claude Code blanks the tokens but keeps the file when Anthropic refuses a renewal: the account was signed in and needs a new login.
  async sessionErased(id = null) {
    const oauth = (await readJson(path.join(id ? this.directory(id) : path.join(os.homedir(), ".claude"), ".credentials.json"))).claudeAiOauth;
    return Boolean(oauth && typeof oauth === "object" && !oauth.accessToken && !oauth.refreshToken);
  }

  // An idle account's access token lapses after a few hours. Claude Code renews it on its next request, so
  // the cheapest documented request is sent: one word to Haiku, no tools, MCP, settings hooks or saved session.
  async renewToken(id) {
    if (!id || this.isRouter(id)) throw new Error("Claude account not found.");
    return this.renewWith({ ...process.env, CLAUDE_CONFIG_DIR: this.configFor(id) });
  }

  /** The machine's own sign-in (~/.claude), when every agent using it is isolated and cannot renew it. */
  async renewDefaultToken() {
    const env = { ...process.env };
    delete env.CLAUDE_CONFIG_DIR;
    return this.renewWith(env);
  }

  // One renewal at a time per sign-in: two Claude Code processes refreshing the same rotating refresh token
  // make Anthropic refuse the second, and Claude Code then blanks the account's tokens (a new login is needed).
  renewWith(env) {
    const key = env.CLAUDE_CONFIG_DIR || "default";
    if (!this.renewals.has(key)) this.renewals.set(key, this.runRenewal(env).finally(() => this.renewals.delete(key)));
    return this.renewals.get(key);
  }

  async runRenewal(env) {
    for (const key of CLAUDE_ACCOUNT_PROVIDER_ENV) delete env[key];
    const setup = env.CLAUDE_CONFIG_DIR && await readToken(env.CLAUDE_CONFIG_DIR);
    if (setup) env.CLAUDE_CODE_OAUTH_TOKEN = setup.accessToken;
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
