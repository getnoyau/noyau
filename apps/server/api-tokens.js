// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import crypto from "node:crypto";
import { SessionStore } from "./session-store.js";
import { httpError as fail } from "./http-error.js";

// Long-lived, revocable bearer tokens for outside clients (MCP, scripts, webhooks tooling).
// Format: nyk_<id>_<secret>. Only a SHA-256 of the 256-bit secret is stored, the token is shown once.
// A token acts as its profile, never as the master token, and only within its scope.
const PREFIX = "nyk_";
const TOKEN_RE = /^nyk_([a-f0-9]{16})_([A-Za-z0-9_-]{43})$/;
const MAX_PER_PROFILE = 20;
const TOUCH_INTERVAL_MS = 60_000;
const DAY_MS = 86_400_000;

const API_TOKEN_SCOPES = ["read", "agents", "full"];
// Issued only by browser-extension pairing (chrome-extension.js), never from the generic token form.
export const EXTENSION_SCOPE = "extension";
const EXTENSION_LIFETIME_DAYS = 365;
const API_TOKEN_LIFETIMES = [30, 90, 365, 0];
const DEFAULT_LIFETIME_DAYS = 90;
// Tokens created before scopes existed get the middle scope: they keep working without full rights.
const LEGACY_SCOPE = "agents";

const digest = (value) => crypto.createHash("sha256").update(value).digest();

export class ApiTokenService {
  /** @param {{ file: string, profiles: any, now?: () => number, onRevoke?: (id: string) => void }} options */
  constructor({ file, profiles, now = () => Date.now(), onRevoke = () => {} }) {
    this.store = new SessionStore(file);
    this.profiles = profiles;
    this.now = now;
    this.onRevoke = onRevoke;
    this.queue = Promise.resolve();
  }

  async load() {
    await this.store.load();
  }

  list(profileId) {
    const now = this.now();
    return Object.entries(this.store.all())
      .filter(([, token]) => token.profileId === profileId)
      .map(([id, token]) => ({
        id,
        name: token.name,
        scope: token.scope || LEGACY_SCOPE,
        createdAt: token.createdAt,
        expiresAt: token.expiresAt ?? null,
        expired: Boolean(token.expiresAt && token.expiresAt <= now),
        lastUsedAt: token.lastUsedAt ?? null,
      }))
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  enqueue(work) {
    const write = this.queue.catch(() => {}).then(work);
    this.queue = write.catch(() => {});
    return write;
  }

  /**
   * @param {string} profileId
   * @param {{ name?: string, scope?: string, days?: number }} [options]
   */
  async create(profileId, { name, scope = "agents", days = DEFAULT_LIFETIME_DAYS } = {}, { deviceId = null } = {}) {
    if (!this.profiles.get(profileId)) throw fail("Unknown profile.", 404);
    const label = String(name || "").trim().replace(/\s+/g, " ").slice(0, 80);
    if (!label) throw fail("Token name is required.");
    if (!API_TOKEN_SCOPES.includes(scope)) throw fail("Unknown scope.");
    const lifetime = Number(days);
    if (!API_TOKEN_LIFETIMES.includes(lifetime)) throw fail("Unknown token lifetime.");
    return this.enqueue(async () => {
      if (this.list(profileId).length >= MAX_PER_PROFILE) throw fail("You can have up to 20 tokens. Revoke one first.");
      const id = crypto.randomBytes(8).toString("hex");
      const secret = crypto.randomBytes(32).toString("base64url");
      const createdAt = this.now();
      const expiresAt = lifetime ? createdAt + lifetime * DAY_MS : null;
      await this.store.set(id, { profileId, name: label, scope, createdAt, expiresAt, hash: digest(secret).toString("hex"), ...(deviceId ? { deviceId } : {}) });
      return { id, name: label, profileId, scope, createdAt, expiresAt, token: `${PREFIX}${id}_${secret}` };
    });
  }

  // A paired browser extension: same storage and revocation, a narrower allowlist of its own.
  async createExtension(profileId, { name, deviceId = null }) {
    if (!this.profiles.get(profileId)) throw fail("Unknown profile.", 404);
    const label = String(name || "").trim().replace(/\s+/g, " ").slice(0, 80) || "Chrome extension";
    return this.enqueue(async () => {
      if (this.list(profileId).length >= MAX_PER_PROFILE) throw fail("You can have up to 20 tokens. Revoke one first.");
      const id = crypto.randomBytes(8).toString("hex");
      const secret = crypto.randomBytes(32).toString("base64url");
      const createdAt = this.now();
      const expiresAt = createdAt + EXTENSION_LIFETIME_DAYS * DAY_MS;
      await this.store.set(id, { profileId, name: label, scope: EXTENSION_SCOPE, createdAt, expiresAt, hash: digest(secret).toString("hex"), ...(deviceId ? { deviceId } : {}) });
      return { id, name: label, profileId, scope: EXTENSION_SCOPE, createdAt, expiresAt, token: `${PREFIX}${id}_${secret}` };
    });
  }

  authenticate(bearer) {
    if (typeof bearer !== "string" || !bearer.startsWith(PREFIX)) return null;
    const match = TOKEN_RE.exec(bearer);
    if (!match) return null;
    const [, id, secret] = match;
    const entry = this.store.get(id);
    if (!entry || !this.profiles.get(entry.profileId)) return null;
    const expected = Buffer.from(String(entry.hash || ""), "hex");
    if (expected.length !== 32 || !crypto.timingSafeEqual(expected, digest(secret))) return null;
    if (entry.expiresAt && entry.expiresAt <= this.now()) return null;
    this.touch(id, entry);
    return { tokenId: id, profileId: entry.profileId, name: entry.name, scope: entry.scope || LEGACY_SCOPE };
  }

  touch(id, entry) {
    const now = this.now();
    if (entry.lastUsedAt && now - entry.lastUsedAt < TOUCH_INTERVAL_MS) return;
    entry.lastUsedAt = now;
    this.enqueue(() => {
      const current = this.store.get(id);
      return current ? this.store.set(id, { ...current, lastUsedAt: now }) : undefined;
    }).catch(() => {});
  }

  async revoke(profileId, id) {
    return this.enqueue(async () => {
      if (this.store.get(id)?.profileId !== profileId) return false;
      await this.store.remove(id);
      this.onRevoke(id);
      return true;
    });
  }

  deviceIdOf(profileId, id) { const entry = this.store.get(id); return entry?.profileId === profileId ? entry.deviceId || null : null; }
  async revokeFrom(profileId, deviceIds) { for (const [id, token] of Object.entries(this.store.all())) if (token.profileId === profileId && deviceIds.has(token.deviceId)) await this.revoke(profileId, id); }

  active(id) {
    const entry = this.store.get(id);
    return Boolean(entry && (!entry.expiresAt || entry.expiresAt > this.now()));
  }

  // Password changed, forced sign-out or profile deleted: every token of the account ends, paired extensions included.
  async revokeProfile(profileId) {
    return this.enqueue(async () => {
      const ids = Object.entries(this.store.all()).filter(([, token]) => token.profileId === profileId).map(([id]) => id);
      for (const id of ids) { await this.store.remove(id); this.onRevoke(id); }
      return ids.length;
    });
  }
}

// Allowlist, not denylist: a new route stays closed to tokens until it is listed here.
// Each rule: [methods, pattern, minimum scope]. Paths are normalised before matching.
const RANK = { read: 0, agents: 1, full: 2 };
const READ = ["GET", "HEAD"];
/** @type {Array<[string[], RegExp, string]>} */
const RULES = [
  [["POST"], /^\/api\/mcp$/, "read"],
  [READ, /^\/api\/(?:projects|inbox|sessions|engines|quotas|quota-stats)$/, "read"],
  [READ, /^\/api\/sessions\/[^/]+\/(?:conversation|changes)$/, "read"],
  [READ, /^\/api\/agent-tools\/agents(?:\/[^/]+\/context)?$/, "read"],
  [READ, /^\/api\/threads(?:\/[^/]+(?:\/wait)?)?$/, "read"],
  [READ, /^\/api\/todos$/, "read"],
  [READ, /^\/api\/calendar\/events$/, "read"],
  [READ, /^\/api\/system\/(?:hardware|resources|power|storage)$/, "read"],
  [READ, /^\/api\/usage(?:\/[a-z-]+)?$/, "read"],
  [READ, /^\/api\/search\/conversations$/, "read"],
  [READ, /^\/api\/notes(?:\/[^/]+)?$/, "read"],
  [["POST"], /^\/api\/threads(?:\/[^/]+\/(?:messages|stop))?$/, "agents"],
  [["POST"], /^\/api\/todos$/, "agents"],
  [["POST"], /^\/api\/notes$/, "agents"],
  [["PATCH"], /^\/api\/notes\/[^/]+$/, "agents"],
  [["PATCH"], /^\/api\/todos\/[^/]+$/, "agents"],
  [["POST"], /^\/api\/todos\/[^/]+\/comments$/, "agents"],
  [["POST"], /^\/api\/voice\/say$/, "agents"],
  [READ, /^\/api\/runners(?:\/mcp\/tools)?$/, "read"],
  [["POST"], /^\/api\/runners\/(?:mcp\/call|[a-f0-9]{16}\/mcp\/[a-z0-9-]+)$/, "agents"],
  // Google tools of the token's member (writes still wait for the member's approval in Noyau).
  [READ, /^\/api\/google\/(?:tools|calls\/[^/]+)$/, "agents"],
  [["POST"], /^\/api\/google\/tools\/[a-z_]+$/, "agents"],
  [["POST"], /^\/api\/system\/power\/(?:sleep|wake)$/, "full"],
  // Third-party plugins' own routes: called on behalf of the token's account, in the plugin's isolated process.
  [["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"], /^\/api\/plugins\/[a-z0-9][a-z0-9-]*\/routes(?:\/.*)?$/, "agents"],
];

// The side panel's needs only: agents, their conversations and questions, starting one, attaching a page. Never settings or tokens.
/** @type {Array<[string[], RegExp]>} */
const EXTENSION_RULES = [
  [READ, /^\/api\/(?:sessions|inbox|projects|engines)$/],
  [READ, /^\/api\/sessions\/[^/]+\/(?:conversation|prompt)$/],
  [["POST"], /^\/api\/sessions$/],
  [["POST"], /^\/api\/sessions\/[^/]+\/(?:message|prompt-answer|interrupt)$/],
  [READ, /^\/api\/extension\/me$/],
  [["DELETE"], /^\/api\/extension\/me$/],
  [["POST"], /^\/api\/extension\/attachments$/],
  // Lending a tab: start, pull the next action, post its result, take over, stop.
  [["POST"], /^\/api\/extension\/lend$/],
  [READ, /^\/api\/extension\/(?:lend|handover)\/[^/]+(?:\/next)?$/],
  [["POST"], /^\/api\/extension\/(?:lend|handover)\/[^/]+\/(?:result|control|frame|remote)$/],
  [["DELETE"], /^\/api\/extension\/(?:lend|handover)\/[^/]+$/],
  [READ, /^\/api\/extension\/handovers\/next$/],
  [READ, /^\/api\/extension\/version$/],
  // Sites allowed once for every agent: read, and added after the user's Allow.
  [[...READ, "POST"], /^\/api\/extension\/sites$/],
];

// Judged as Express will match it: dot segments and encoded separators are refused, never resolved.
function normalizeApiPath(url = "") {
  try {
    const raw = String(url).split(/[?#]/)[0];
    if (/%2f|%5c|\\/i.test(raw)) return null;
    const decoded = decodeURIComponent(raw);
    if (decoded.split("/").some((segment) => segment === "." || segment === "..")) return null;
    return decoded.replace(/\/{2,}/g, "/").replace(/\/+$/, "") || "/";
  } catch {
    return null;
  }
}

export function apiTokenAllows({ method = "GET", url = "", scope = LEGACY_SCOPE } = {}) {
  const pathname = normalizeApiPath(url);
  if (!pathname) return false;
  const verb = String(method).toUpperCase();
  if (scope === EXTENSION_SCOPE) return EXTENSION_RULES.some(([methods, pattern]) => methods.includes(verb) && pattern.test(pathname));
  const rank = RANK[scope] ?? -1;
  return RULES.some(([methods, pattern, needed]) => methods.includes(verb) && pattern.test(pathname) && rank >= RANK[needed]);
}

export const apiTokenScopeAtLeast = (scope, needed) => (RANK[scope] ?? -1) >= RANK[needed];
