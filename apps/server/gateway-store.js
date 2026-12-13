// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { SessionStore } from "./session-store.js";
import { SecretBox, writePrivate } from "./secret-box.js";
import { HOURLY, swallow } from "./observability.js";
import { keepsStoredKey } from "../../packages/shared/stored-key.js";

// Model gateway: users' ny_ keys, upstream providers (encrypted key), access rules and usage log.
// Everything lives under <dataDir>/gateway, mode 0600. The upstream key never leaves this module in clear, except to upstream().

const DAY_MS = 86_400_000;
const KEY_RE = /^ny_([a-f0-9]{16})_([A-Za-z0-9_-]{43})$/;
const MAX_KEYS_PER_PROFILE = 25;
const TOUCH_INTERVAL_MS = 60_000;
const GATEWAY_KEY_LIFETIMES = [7, 30, 90, 365, 0];

const sha256 = (value) => crypto.createHash("sha256").update(value).digest();
const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const cleanText = (value, max) => String(value ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

export class GatewayKeyService {
  constructor({ dir, profiles, now = () => Date.now() }) {
    this.store = new SessionStore(path.join(dir, "keys.json"));
    Object.assign(this, { profiles, now });
    this.queue = Promise.resolve();
  }

  load() { return this.store.load(); }

  enqueue(work) {
    const run = this.queue.catch(() => {}).then(work);
    this.queue = run.catch(() => {});
    return run;
  }

  view(id, key) {
    const now = this.now();
    return { id, profileId: key.profileId, name: key.name, prefix: `ny_${id.slice(0, 6)}…`, createdAt: key.createdAt, expiresAt: key.expiresAt ?? null, expired: Boolean(key.expiresAt && key.expiresAt <= now), lastUsedAt: key.lastUsedAt ?? null };
  }

  list(profileId) {
    return Object.entries(this.store.all()).filter(([, key]) => key.profileId === profileId).map(([id, key]) => this.view(id, key)).sort((a, b) => b.createdAt - a.createdAt);
  }

  listAll() {
    return Object.entries(this.store.all()).map(([id, key]) => this.view(id, key)).sort((a, b) => b.createdAt - a.createdAt);
  }

  nameOf(id) { return this.store.get(id)?.name || null; }

  // days ∈ GATEWAY_KEY_LIFETIMES, or expiresAt (date) between tomorrow and five years.
  async create(profileId, { name, days = 90, expiresAt } = {}) {
    if (!this.profiles.isActive(profileId)) throw fail("Inactive account.", 403);
    const label = cleanText(name, 80);
    if (!label) throw fail("Key name required.");
    const createdAt = this.now();
    let expiry;
    if (expiresAt !== undefined && expiresAt !== null && expiresAt !== "") {
      const at = typeof expiresAt === "number" ? expiresAt : Date.parse(String(expiresAt));
      if (!Number.isFinite(at) || at <= createdAt + 3_600_000 || at > createdAt + 5 * 365 * DAY_MS) throw fail("Invalid expiration date.");
      expiry = at;
    } else {
      const lifetime = Number(days);
      if (!GATEWAY_KEY_LIFETIMES.includes(lifetime)) throw fail("Unknown validity duration.");
      expiry = lifetime ? createdAt + lifetime * DAY_MS : null;
    }
    return this.enqueue(async () => {
      if (this.list(profileId).length >= MAX_KEYS_PER_PROFILE) throw fail(`At most ${MAX_KEYS_PER_PROFILE} keys; revoke one first.`);
      const id = crypto.randomBytes(8).toString("hex");
      const secret = crypto.randomBytes(32).toString("base64url");
      const entry = { profileId, name: label, createdAt, expiresAt: expiry, hash: sha256(secret).toString("hex") };
      await this.store.set(id, entry);
      return { ...this.view(id, entry), key: `ny_${id}_${secret}` };
    });
  }

  // The profile is the one set at creation: no header can change it.
  authenticate(raw) {
    const match = KEY_RE.exec(String(raw || ""));
    if (!match) return null;
    const [, id, secret] = match;
    const entry = this.store.get(id);
    const expected = Buffer.from(String(entry?.hash || "0".repeat(64)), "hex");
    const valid = expected.length === 32 && crypto.timingSafeEqual(expected, sha256(secret));
    if (!entry || !valid) return null;
    if (entry.expiresAt && entry.expiresAt <= this.now()) return null;
    if (!this.profiles.isActive(entry.profileId)) return null;
    this.touch(id, entry);
    return { keyId: id, profileId: entry.profileId, name: entry.name };
  }

  touch(id, entry) {
    const now = this.now();
    if (entry.lastUsedAt && now - entry.lastUsedAt < TOUCH_INTERVAL_MS) return;
    entry.lastUsedAt = now;
    this.enqueue(() => (this.store.get(id) ? this.store.set(id, { ...this.store.get(id), lastUsedAt: now }) : undefined)).catch(swallow("gateway.key.last-used", { repeatMs: HOURLY }));
  }

  // profileId null: revocation by an administrator.
  revoke(profileId, id) {
    return this.enqueue(async () => {
      const entry = this.store.get(id);
      if (!entry || (profileId && entry.profileId !== profileId)) return false;
      await this.store.remove(id);
      return true;
    });
  }

  revokeProfile(profileId) {
    return this.enqueue(async () => {
      const ids = Object.entries(this.store.all()).filter(([, key]) => key.profileId === profileId).map(([id]) => id);
      for (const id of ids) await this.store.remove(id);
      return ids.length;
    });
  }
}

const PROVIDER_KINDS = ["ollama", "openai"];
const PREFIX_RE = /^[a-z0-9][a-z0-9._-]{0,30}\/$/;
const MODEL_ID_RE = /^[^\s\u0000-\u001f]{1,200}$/;

export function cleanBaseUrl(value) {
  let url;
  try { url = new URL(String(value || "").trim()); } catch { throw fail("Invalid provider URL."); }
  if (!["http:", "https:"].includes(url.protocol)) throw fail("http:// or https:// URL required.");
  if (url.username || url.password) throw fail("Put the key in the API Key field, not in the URL.");
  if (url.search || url.hash) throw fail("URL must not contain query parameters or a fragment.");
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

function cleanModels(value, fallback = []) {
  if (!Array.isArray(value)) return fallback;
  const seen = new Set();
  const out = [];
  for (const entry of value.slice(0, 500)) {
    const id = String(typeof entry === "string" ? entry : entry?.id || "").trim();
    if (!MODEL_ID_RE.test(id) || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, enabled: typeof entry === "object" && entry ? entry.enabled !== false : true });
  }
  return out;
}

const INSTANCE_PROVIDER_ID = "noyau-ollama";
const INSTANCE_TTL_MS = 30_000;

// ollama (optional): the instance's Ollama configured in Administration > Engines, with config(), listModels(), request(path, init).
// engineEnabled('ollama') false: this virtual provider disappears from the gateway.
export class GatewayProviderService {
  constructor({ dir, fetchFn = (...args) => fetch(...args), now = () => Date.now(), ollama = null, engineEnabled = () => true }) {
    this.file = path.join(dir, "providers.json");
    this.box = new SecretBox(path.join(dir, "secret.key"));
    Object.assign(this, { fetchFn, now, ollama, engineEnabled });
    this.providers = [];
    this.instanceSettings = { enabled: true, prefix: "" };
    this.instanceModels = [];
    this.instanceCheckedAt = 0;
    this.queue = Promise.resolve();
  }

  async load() {
    await this.box.load();
    try {
      const saved = JSON.parse(await fs.readFile(this.file, "utf8"));
      this.providers = saved.providers || [];
      if (saved.instance) this.instanceSettings = { enabled: saved.instance.enabled !== false, prefix: saved.instance.prefix || "" };
    } catch (error) { if (error.code !== "ENOENT") throw error; }
  }

  instanceAvailable() {
    try { return Boolean(this.ollama) && this.engineEnabled("ollama") !== false; } catch { return false; }
  }

  instance() {
    if (!this.instanceAvailable()) return null;
    return { id: INSTANCE_PROVIDER_ID, name: "Noyau's Ollama", kind: "instance", virtual: true, baseUrl: this.ollama.config?.()?.baseUrl || "", prefix: this.instanceSettings.prefix, timeoutMs: 300_000, enabled: this.instanceSettings.enabled, models: this.instanceModels.map((id) => ({ id, enabled: true })), createdAt: 0 };
  }

  // Model list of the instance's Ollama, reread at most every 30 s.
  async refresh({ force = false } = {}) {
    if (!this.instanceAvailable() || (!force && this.now() - this.instanceCheckedAt < INSTANCE_TTL_MS)) return;
    this.instanceCheckedAt = this.now();
    try { this.instanceModels = (await this.ollama.listModels()).map((model) => String(model?.name || "")).filter(Boolean).sort(); } catch { /* keep the last known list */ }
  }

  all() {
    const instance = this.instance();
    return instance ? [instance, ...this.providers] : this.providers;
  }

  persist() {
    const run = this.queue.catch(() => {}).then(() => writePrivate(this.file, `${JSON.stringify({ providers: this.providers, instance: this.instanceSettings }, null, 2)}\n`));
    this.queue = run.catch(() => {});
    return run;
  }

  view(provider) {
    const { apiKeySealed, ...rest } = provider;
    return { ...rest, hasApiKey: Boolean(apiKeySealed) };
  }

  list() { return this.all().map((provider) => this.view(provider)); }
  get(id) { return this.all().find((provider) => provider.id === id) || null; }

  normalize(input, current = null) {
    const name = input.name === undefined && current ? current.name : cleanText(input.name, 60);
    if (!name) throw fail("Provider name required.");
    const kind = input.kind === undefined && current ? current.kind : input.kind;
    if (!PROVIDER_KINDS.includes(kind)) throw fail("Unknown provider type.");
    const baseUrl = input.baseUrl === undefined && current ? current.baseUrl : cleanBaseUrl(input.baseUrl);
    const rawPrefix = input.prefix === undefined ? current?.prefix || "" : String(input.prefix || "").trim().toLowerCase();
    const prefix = rawPrefix && !rawPrefix.endsWith("/") ? `${rawPrefix}/` : rawPrefix;
    if (prefix && !PREFIX_RE.test(prefix)) throw fail("Invalid prefix (letters, digits, . _ -).");
    const timeout = input.timeoutMs === undefined ? current?.timeoutMs ?? 300_000 : Number(input.timeoutMs);
    if (!Number.isFinite(timeout) || timeout < 5_000 || timeout > 1_800_000) throw fail("Timeout must be between 5 s and 30 min.");
    let apiKeySealed = current?.apiKeySealed && keepsStoredKey(current.baseUrl, baseUrl) ? current.apiKeySealed : null;
    if (input.apiKey !== undefined) {
      const key = String(input.apiKey || "").trim();
      if (key.length > 4096 || /[\r\n]/.test(key)) throw fail("Invalid API key.");
      apiKeySealed = key ? this.box.seal(key) : null;
    }
    return {
      name, kind, baseUrl, prefix, timeoutMs: Math.round(timeout), apiKeySealed,
      enabled: input.enabled === undefined ? current?.enabled ?? true : Boolean(input.enabled),
      models: cleanModels(input.models, current?.models || []),
    };
  }

  async create(input = {}) {
    if (this.providers.length >= 20) throw fail("Vingt fournisseurs maximum.");
    const provider = { id: crypto.randomBytes(4).toString("hex"), ...this.normalize(input), createdAt: this.now() };
    this.providers.push(provider);
    await this.persist();
    // Saved without "Test": model list imported here, otherwise /v1 would see no model.
    if (!Array.isArray(input.models) && provider.enabled) {
      try { return await this.importModels(provider.id); } catch { /* unreachable for now: "Import" stays possible */ }
    }
    return this.view(provider);
  }

  async update(id, input = {}) {
    if (id === INSTANCE_PROVIDER_ID) {
      if (!this.instanceAvailable()) throw fail("Provider not found.", 404);
      const prefix = input.prefix === undefined ? this.instanceSettings.prefix : String(input.prefix || "").trim().toLowerCase().replace(/^(.+?)\/?$/, "$1/");
      if (prefix && !PREFIX_RE.test(prefix)) throw fail("Invalid prefix (letters, digits, . _ -).");
      this.instanceSettings = { enabled: input.enabled === undefined ? this.instanceSettings.enabled : Boolean(input.enabled), prefix };
      await this.persist();
      return this.view(this.instance());
    }
    const index = this.providers.findIndex((provider) => provider.id === id);
    if (index < 0) throw fail("Provider not found.", 404);
    this.providers[index] = { ...this.providers[index], ...this.normalize(input, this.providers[index]), updatedAt: this.now() };
    await this.persist();
    return this.view(this.providers[index]);
  }

  async remove(id) {
    if (id === INSTANCE_PROVIDER_ID) throw fail("Noyau's Ollama is disabled in Administration > Engines.");
    const before = this.providers.length;
    this.providers = this.providers.filter((provider) => provider.id !== id);
    if (this.providers.length === before) return false;
    await this.persist();
    return true;
  }

  // Upstream call; path relative to the provider's /v1 root.
  send(provider, apiPath, init = {}) {
    if (provider.kind === "instance") return this.ollama.request(`/v1${apiPath}`, init);
    const { base, headers } = this.upstream(provider);
    return this.fetchFn(`${base}${apiPath}`, { ...init, headers: { ...(init.headers || {}), ...headers } });
  }

  // Only place the upstream key leaves in clear: the HTTP call to the provider.
  upstream(provider) {
    if (provider.kind === "instance") return { base: "", root: "", apiKey: "", headers: {} };
    const root = provider.baseUrl;
    const base = provider.kind === "ollama" && !/\/v1$/.test(root) ? `${root}/v1` : root;
    const apiKey = this.box.open(provider.apiKeySealed);
    return { base, root, apiKey, headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {} };
  }

  // Masks anything that could reveal the upstream in text returned to the client.
  scrub(provider, text) {
    let out = String(text ?? "");
    const { apiKey, base, root } = this.upstream(provider);
    for (const secret of [apiKey, base, root].filter((value) => value && value.length >= 4)) out = out.split(secret).join("[upstream]");
    return out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/g, "Bearer [redacted]");
  }

  exposed() {
    const out = [];
    const seen = new Set();
    for (const provider of this.all()) {
      if (!provider.enabled) continue;
      for (const model of provider.models) {
        const id = `${provider.prefix}${model.id}`;
        if (!model.enabled || seen.has(id)) continue;
        seen.add(id);
        out.push({ id, upstreamModel: model.id, providerId: provider.id, providerName: provider.name, createdAt: provider.createdAt });
      }
    }
    return out;
  }

  resolve(modelId) {
    const model = this.exposed().find((entry) => entry.id === modelId);
    return model ? { ...model, provider: this.get(model.providerId) } : null;
  }

  // Draft (unsaved) or existing provider; an empty key reuses the one already saved for the same host.
  async test(input = {}) {
    const current = input.id ? this.get(input.id) : null;
    if (input.id && !current) throw fail("Provider not found.", 404);
    if (current?.kind === "instance") {
      const started = this.now();
      try { return { ok: true, models: await this.fetchModels(current), latencyMs: this.now() - started }; } catch (error) { return { ok: false, models: [], latencyMs: this.now() - started, error: this.scrub(current, error.message) }; }
    }
    const draft = { ...(current || {}), ...this.normalize({ ...input, apiKey: input.apiKey ? input.apiKey : undefined }, current), id: current?.id || "draft" };
    const started = this.now();
    try {
      const models = await this.fetchModels(draft);
      return { ok: true, models, latencyMs: this.now() - started };
    } catch (error) {
      return { ok: false, models: [], latencyMs: this.now() - started, error: this.scrub(draft, error.message) };
    }
  }

  async fetchModels(provider) {
    if (provider.kind === "instance") { await this.refresh({ force: true }); return this.instanceModels; }
    const { base, root, headers } = this.upstream(provider);
    const get = async (url) => {
      const response = await this.fetchFn(url, { headers: { accept: "application/json", ...headers }, signal: AbortSignal.timeout(10_000) });
      if (response.status === 401 || response.status === 403) throw new Error(`Key rejected by provider (HTTP ${response.status}).`);
      if (!response.ok) throw new Error(`Provider responded with HTTP ${response.status}.`);
      return response.json();
    };
    const fromOpenAi = (data) => (Array.isArray(data?.data) ? data.data.map((entry) => String(entry?.id || "")).filter(Boolean) : null);
    try {
      if (provider.kind === "ollama") {
        try {
          const tags = await get(`${root.replace(/\/v1$/, "")}/api/tags`);
          if (Array.isArray(tags?.models)) return tags.models.map((entry) => String(entry?.name || entry?.model || "")).filter(Boolean).sort();
        } catch (error) { if (/Key rejected/.test(error.message)) throw error; }
      }
      const ids = fromOpenAi(await get(`${base}/models`));
      if (!ids) throw new Error("Unexpected /models response.");
      return ids.sort();
    } catch (error) {
      if (error.name === "TimeoutError") throw new Error("No response from provider within 10 s.");
      if (error.cause?.code === "ECONNREFUSED" || /fetch failed/i.test(error.message)) throw new Error("Provider unreachable: check the URL and that it is running.");
      throw error;
    }
  }

  // Imports the upstream list: already known models keep their state, new ones arrive enabled.
  async importModels(id) {
    if (id === INSTANCE_PROVIDER_ID && this.instanceAvailable()) { await this.refresh({ force: true }); return this.view(this.instance()); }
    const provider = this.get(id);
    if (!provider) throw fail("Provider not found.", 404);
    let ids;
    try { ids = await this.fetchModels(provider); } catch (error) { throw fail(this.scrub(provider, error.message), 502); }
    const known = new Map(provider.models.map((model) => [model.id, model]));
    provider.models = cleanModels(ids.map((modelId) => known.get(modelId) || { id: modelId, enabled: true }));
    provider.updatedAt = this.now();
    await this.persist();
    return this.view(provider);
  }
}

// Rule: models null = all; rpm / tokensPerDay null = unlimited. A profile override only writes what it changes.
const DEFAULT_POLICY = Object.freeze({
  enabled: false,
  maxBodyMb: 8,
  roles: { admin: { models: null, rpm: null, tokensPerDay: null }, user: { models: null, rpm: 60, tokensPerDay: 1_000_000 } },
  profiles: {},
});
const RULE_KEYS = ["models", "rpm", "tokensPerDay"];

function cleanLimit(value, max) {
  if (value === null || value === "" || value === undefined) return null;
  const number = Math.floor(Number(value));
  if (!Number.isFinite(number) || number < 0) throw fail("Invalid limit.");
  return Math.min(number, max);
}

function cleanRule(input, { partial = false } = {}) {
  const rule = {};
  const source = input && typeof input === "object" ? input : {};
  for (const key of RULE_KEYS) {
    if (partial && !Object.hasOwn(source, key)) continue;
    const value = source[key];
    if (key === "models") rule.models = Array.isArray(value) ? [...new Set(value.map((entry) => String(entry).trim()).filter((entry) => MODEL_ID_RE.test(entry)))].slice(0, 500) : null;
    else rule[key] = cleanLimit(value, key === "rpm" ? 100_000 : 1_000_000_000_000);
  }
  return rule;
}

export function modelAllowed(rule, modelId) {
  if (!Array.isArray(rule?.models)) return true;
  return rule.models.some((pattern) => (pattern.endsWith("*") ? modelId.startsWith(pattern.slice(0, -1)) : pattern === modelId));
}

export class GatewayPolicyService {
  constructor({ dir, profiles }) {
    this.file = path.join(dir, "policy.json");
    this.profiles = profiles;
    this.policy = structuredClone(DEFAULT_POLICY);
  }

  async load() {
    try { this.policy = this.clean(JSON.parse(await fs.readFile(this.file, "utf8"))); } catch (error) { if (error.code !== "ENOENT") throw error; }
  }

  clean(input = {}) {
    const base = this.policy || DEFAULT_POLICY;
    const roles = {};
    for (const role of ["admin", "user"]) roles[role] = { ...base.roles[role], ...cleanRule(input.roles?.[role] ?? base.roles[role]) };
    const profiles = {};
    const source = input.profiles && typeof input.profiles === "object" ? input.profiles : base.profiles;
    for (const [id, rule] of Object.entries(source || {})) {
      if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(id)) continue;
      const cleaned = cleanRule(rule, { partial: true });
      if (Object.keys(cleaned).length) profiles[id] = cleaned;
    }
    const maxBodyMb = input.maxBodyMb === undefined ? base.maxBodyMb : Math.min(64, Math.max(1, Math.floor(Number(input.maxBodyMb) || 8)));
    return { enabled: input.enabled === undefined ? Boolean(base.enabled) : Boolean(input.enabled), maxBodyMb, roles, profiles };
  }

  get() { return structuredClone(this.policy); }

  async set(input) {
    this.policy = this.clean(input);
    await writePrivate(this.file, `${JSON.stringify(this.policy, null, 2)}\n`);
    return this.get();
  }

  async forgetProfile(id) {
    if (!this.policy.profiles[id]) return;
    delete this.policy.profiles[id];
    await writePrivate(this.file, `${JSON.stringify(this.policy, null, 2)}\n`);
  }

  roleOf(profileId) { return this.profiles.isAdmin(profileId) ? "admin" : "user"; }

  effective(profileId) {
    const role = this.roleOf(profileId);
    return { role, ...this.policy.roles[role], ...(this.policy.profiles[profileId] || {}) };
  }
}

// One-minute sliding window, in memory: a restart resets the counters, which is acceptable.
export class RateLimiter {
  constructor({ now = () => Date.now() } = {}) { this.now = now; this.hits = new Map(); }
  take(id, perMinute) {
    if (perMinute === null || perMinute === undefined) return { ok: true };
    const now = this.now();
    const recent = (this.hits.get(id) || []).filter((at) => now - at < 60_000);
    if (recent.length >= perMinute) {
      this.hits.set(id, recent);
      return { ok: false, retryAfter: Math.max(1, Math.ceil((60_000 - (now - recent[0])) / 1000)) };
    }
    recent.push(now);
    this.hits.set(id, recent);
    return { ok: true };
  }
}

const localDay = (at) => { const date = new Date(at); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; };
const KEPT_ENTRIES = 50_000;

// Append-only JSONL log; compacted to the last KEPT_ENTRIES lines when it doubles.
export class GatewayUsageService {
  constructor({ dir, now = () => Date.now() }) {
    this.file = path.join(dir, "usage.jsonl");
    this.now = now;
    this.entries = [];
    this.daily = new Map();
    this.appended = 0;
    this.queue = Promise.resolve();
  }

  async load() {
    let text = "";
    try { text = await fs.readFile(this.file, "utf8"); } catch (error) { if (error.code !== "ENOENT") throw error; }
    for (const line of text.split("\n").slice(-KEPT_ENTRIES)) {
      if (!line) continue;
      try { this.add(JSON.parse(line)); } catch {}
    }
  }

  add(entry) {
    this.entries.push(entry);
    if (this.entries.length > KEPT_ENTRIES * 1.2) this.entries = this.entries.slice(-KEPT_ENTRIES);
    const key = `${entry.profileId}|${localDay(entry.at)}`;
    this.daily.set(key, (this.daily.get(key) || 0) + (entry.totalTokens || 0));
  }

  tokensToday(profileId) { return this.daily.get(`${profileId}|${localDay(this.now())}`) || 0; }

  record(input) {
    const entry = {
      at: input.at ?? this.now(), profileId: input.profileId, keyId: input.keyId, keyName: input.keyName, model: input.model || null, providerId: input.providerId || null,
      endpoint: input.endpoint, stream: Boolean(input.stream), status: input.status, error: input.error || null, cancelled: Boolean(input.cancelled),
      promptTokens: input.promptTokens || 0, completionTokens: input.completionTokens || 0, totalTokens: (input.promptTokens || 0) + (input.completionTokens || 0),
      estimated: Boolean(input.estimated), durationMs: input.durationMs || 0,
    };
    this.add(entry);
    this.appended += 1;
    const line = `${JSON.stringify(entry)}\n`;
    const compact = this.appended >= KEPT_ENTRIES;
    if (compact) this.appended = 0;
    const run = this.queue.catch(() => {}).then(async () => {
      await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
      if (compact) await writePrivate(this.file, this.entries.slice(-KEPT_ENTRIES).map((item) => JSON.stringify(item)).join("\n") + "\n");
      else await fs.appendFile(this.file, line, { mode: 0o600 });
    });
    this.queue = run.catch(() => {});
    return entry;
  }

  flush() { return this.queue; }

  // price(model) -> { rate, estimate } (resolvePrice) : API-equivalent cost, estimated and flagged for a model without a price.
  summary({ profileId = null, days = 7, keyNames = () => null, profileNames = () => null, price = null } = {}) {
    const since = this.now() - Math.min(Math.max(Number(days) || 7, 1), 90) * DAY_MS;
    const rows = this.entries.filter((entry) => entry.at >= since && (!profileId || entry.profileId === profileId));
    const blank = () => ({ requests: 0, errors: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0, durationMs: 0, cost: price ? 0 : null, estimated: false, estimatedFrom: [] });
    const prices = new Map();
    const costOf = (entry) => {
      if (!price || !entry.model) return null;
      if (!prices.has(entry.model)) prices.set(entry.model, price(entry.model));
      const { rate, estimate } = prices.get(entry.model);
      return { cost: (entry.promptTokens * rate.input + entry.completionTokens * rate.output) / 1e6, estimate };
    };
    const addTo = (bucket, entry) => {
      bucket.requests += 1;
      const priced = costOf(entry);
      if (priced && bucket.cost !== null) {
        bucket.cost += priced.cost;
        if (priced.estimate && priced.cost > 0) {
          bucket.estimated = true;
          if (!bucket.estimatedFrom.includes(entry.model)) bucket.estimatedFrom.push(entry.model);
        }
      }
      if (entry.status >= 400 || entry.error) bucket.errors += 1;
      bucket.promptTokens += entry.promptTokens; bucket.completionTokens += entry.completionTokens; bucket.totalTokens += entry.totalTokens; bucket.durationMs += entry.durationMs;
    };
    const totals = blank();
    const groups = { profile: new Map(), model: new Map(), key: new Map() };
    for (const entry of rows) {
      addTo(totals, entry);
      for (const [name, id] of [["profile", entry.profileId], ["model", entry.model || "—"], ["key", entry.keyId]]) {
        if (!groups[name].has(id)) groups[name].set(id, { id, ...blank() });
        addTo(groups[name].get(id), entry);
      }
    }
    const sorted = (map, label) => [...map.values()].map((row) => ({ ...row, label: label(row) })).sort((a, b) => b.totalTokens - a.totalTokens || b.requests - a.requests);
    const keyLabel = (id) => keyNames(id) || rows.find((entry) => entry.keyId === id)?.keyName || id;
    return {
      days: Math.round((this.now() - since) / DAY_MS),
      totals,
      byProfile: profileId ? [] : sorted(groups.profile, (row) => profileNames(row.id) || row.id),
      byModel: sorted(groups.model, (row) => row.id),
      byKey: sorted(groups.key, (row) => keyLabel(row.id)),
      recent: rows.slice(-50).reverse().map((entry) => {
        const priced = costOf(entry);
        return { ...entry, keyName: keyLabel(entry.keyId), profileName: profileNames(entry.profileId) || entry.profileId, cost: priced ? priced.cost : null, priceEstimate: priced?.estimate || null };
      }),
    };
  }
}
