// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import { cleanAutoArchive } from "./sessions/agent-auto-archive.js";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { hashPassword, validatePasswordStrength, verifyPassword, verifyPasswordAsync } from "./security.js";
import { readJsonFile, writeJsonAtomic } from "./json-file.js";
import { cleanHomeWidgets, HOME_WIDGETS_ON } from "../../packages/shared/home-widgets.js";

const PROFILE_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const THEMES = new Set(["noyau", "light", "moving-castle"]);
const ROLES = new Set(["admin", "user"]);
// theme: the chosen theme as is; system: light when the device is light, the chosen dark theme otherwise.
const APPEARANCE_MODES = new Set(["theme", "system"]);
const DENSITIES = new Set(["compact", "comfortable", "spacious"]);
const FONTS = new Set(["default", "system", "serif", "mono"]);
const THREAD_WIDTHS = new Set(["comfort", "wide", "full"]);
const THREAD_TEXTS = new Set(["small", "default", "large"]);
// Setup profile: non-developer personas get the same views without git jargon or raw tool names.
const PERSONAS = new Set(["developer", "builder", "team"]);
const ACCENT = /^#[0-9a-f]{6}$/i;
const DEFAULT_APPEARANCE = Object.freeze({ mode: "theme", accent: null, density: "comfortable", font: "default", threadWidth: "comfort", threadText: "default", persona: "developer" });

// accent null = the theme's own accent colour.
function cleanAppearance(value, fallback = DEFAULT_APPEARANCE) {
  const input = value && typeof value === "object" ? value : {};
  const base = fallback && typeof fallback === "object" ? fallback : DEFAULT_APPEARANCE;
  const pick = (key, allowed) => (allowed.has(input[key]) ? input[key] : allowed.has(base[key]) ? base[key] : DEFAULT_APPEARANCE[key]);
  const accent = input.accent === null ? null : ACCENT.test(String(input.accent || "")) ? String(input.accent).toLowerCase() : ACCENT.test(String(base.accent || "")) ? base.accent : null;
  return { mode: pick("mode", APPEARANCE_MODES), accent, density: pick("density", DENSITIES), font: pick("font", FONTS), threadWidth: pick("threadWidth", THREAD_WIDTHS), threadText: pick("threadText", THREAD_TEXTS), persona: pick("persona", PERSONAS) };
}

function cleanName(value) {
  return String(value || "").replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 50);
}

function slug(value) {
  return cleanName(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "profil";
}

function todoFile(value, fallback) {
  const raw = String(value || "").trim();
  if (!raw) return fallback;
  if (raw.length > 1000 || !path.isAbsolute(raw)) throw new Error("Absolute Obsidian Todo path required.");
  return path.resolve(raw);
}

function mountUri(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  if (raw.length > 1000 || !/^smb:\/\//i.test(raw)) throw new Error("Invalid Todo mount URI.");
  return raw;
}

const DEFAULT_QUOTA_RESET_NOTIFY = { codex: true, claude: true, antigravity: false };

function cleanQuotaResetNotify(value, fallback = DEFAULT_QUOTA_RESET_NOTIFY) {
  const current = value && typeof value === "object" ? value : fallback;
  return {
    codex: typeof current?.codex === "boolean" ? current.codex : Boolean(fallback?.codex),
    claude: typeof current?.claude === "boolean" ? current.claude : Boolean(fallback?.claude),
    antigravity: typeof current?.antigravity === "boolean" ? current.antigravity : Boolean(fallback?.antigravity),
  };
}

export function sanitizeProfile(profile) {
  if (!profile || typeof profile !== "object") return null;
  const { passwordHash, passwordSalt, ...safe } = profile;
  return {
    ...safe,
    hasPassword: Boolean(passwordHash),
    avatarUrl: avatarUrl(profile.id, profile.avatarVersion),
  };
}

// The version busts caches on change; the server picks the size from s.
export function avatarUrl(id, version, size = 128) {
  return id && version ? `/api/profiles/${encodeURIComponent(id)}/avatar?s=${size}&v=${encodeURIComponent(version)}` : null;
}

const FIRST_ADMIN_ID = "admin";
const ENGINES = Object.freeze(["claude", "codex", "antigravity"]);
const EMAIL = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,190}\.[a-z0-9-]{2,24}$/i;

function cleanEmail(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  if (!raw) return null;
  if (!EMAIL.test(raw)) throw Object.assign(new Error("Invalid email address."), { statusCode: 400 });
  return raw;
}

// engines null = all installed engines; maxAgents null = unlimited.
function cleanLimits(value, fallback = null) {
  const input = value && typeof value === "object" ? value : {};
  const base = fallback && typeof fallback === "object" ? fallback : { engines: null, maxAgents: null };
  const engines = input.engines === undefined ? base.engines ?? null : Array.isArray(input.engines) ? ENGINES.filter((engine) => input.engines.includes(engine)) : null;
  const rawMax = input.maxAgents === undefined ? base.maxAgents : input.maxAgents;
  const maxAgents = rawMax === null || rawMax === "" || rawMax === undefined ? null : Math.max(0, Math.min(500, Math.floor(Number(rawMax))));
  return { engines, maxAgents: Number.isFinite(maxAgents) ? maxAgents : null };
}

// Rights granted by an admin to a member (an admin has them all). Without a sandbox, an agent sees the whole machine:
// "agents" makes the account a trusted account. Accounts predating these rights: everything stays open (nothing breaks).
const GRANTS = Object.freeze(["agents", "fullAccess", "terminal", "agentTools", "vault", "chrome"]);

export function cleanGrants(value, fallback = false) {
  const input = value && typeof value === "object" ? value : null;
  const base = typeof fallback === "object" && fallback ? fallback : null;
  return Object.fromEntries(GRANTS.map((key) => [key, input && typeof input[key] === "boolean" ? input[key] : base ? Boolean(base[key]) : Boolean(fallback)]));
}

// Tolerant identifier comparison: "Élise" = "elise".
function fold(value) {
  return cleanName(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

export class ProfileService {
  constructor({ store, dataDir, primaryTodoFile, primaryTodoMountUri = null, primaryName = "Admin" }) {
    this.store = store;
    this.dataDir = path.resolve(dataDir);
    this.primaryTodoFile = path.resolve(primaryTodoFile);
    this.primaryTodoMountUri = primaryTodoMountUri || null;
    this.primaryName = cleanName(primaryName) || "Admin";
    this.retiredFile = path.join(this.dataDir, "retired-profiles.json");
    this.retiring = Promise.resolve();
  }

  // The default place follows the data folder: it is stored as null and resolved when read.
  defaultTodoFile(id, primary = false) {
    return primary ? path.join(this.dataDir, "TO DO.md") : this.profileTodoFile(id);
  }

  #stored(id, profile) {
    return { ...profile, todoFile: profile.todoFile === this.defaultTodoFile(id, profile.primary) ? null : profile.todoFile };
  }

  #save(id, profile) {
    return this.store.set(id, this.#stored(id, profile));
  }

  // A default place saved by an older version, from before the data folder moved.
  #formerDefault(id, profile) {
    const file = String(profile.todoFile || "");
    const tail = profile.primary ? "/TO DO.md" : `/profiles/${id}/TO DO.md`;
    if (profile.todoMountUri || !file.endsWith(tail)) return false;
    // "TO DO.md" alone could be a file someone chose: the administrator's must sit in a Noyau data folder.
    if (profile.primary && !/\/(?:\.data|\.noyau\/data)\/TO DO\.md$/.test(file)) return false;
    return !existsSync(file) && existsSync(this.defaultTodoFile(id, profile.primary));
  }

  // An id is never given twice: agents, projects, shares and kept files still name the account that had it.
  async #retire(id) {
    const write = this.retiring.catch(() => {}).then(async () => {
      const retired = (await readJsonFile(this.retiredFile, null)) || [];
      if (!retired.includes(id)) await writeJsonAtomic(this.retiredFile, [...retired, id]);
    });
    this.retiring = write;
    return write;
  }

  async #freeId(name) {
    const base = slug(name);
    await this.retiring.catch(() => {});
    const retired = new Set((await readJsonFile(this.retiredFile, null)) || []);
    for (let suffix = 1; ; suffix += 1) {
      const id = suffix === 1 ? base : `${base.slice(0, 27)}-${suffix}`;
      // Accounts removed before the list existed left their folder behind.
      const used = retired.has(id) || await fs.access(path.join(this.dataDir, "profiles", id)).then(() => true, () => false);
      if (!used && !this.store.get(id)) return id;
    }
  }

  profileTodoFile(id) {
    return path.join(this.dataDir, "profiles", id, "TO DO.md");
  }

  async initialize() {
    const entries = Object.entries(this.store.all());
    if (!entries.length) {
      const now = new Date().toISOString();
      // Fresh install: one admin, named and secured by whoever holds the setup code.
      await this.#save(FIRST_ADMIN_ID, { name: this.primaryName, theme: "noyau", primary: true, role: "admin", disabled: false, appearance: cleanAppearance(), setupPending: true, todoFile: this.primaryTodoFile, todoMountUri: this.primaryTodoMountUri, quotaResetNotify: cleanQuotaResetNotify(), homeWidgets: cleanHomeWidgets(), passwordHash: null, passwordSalt: null, passwordUpdatedAt: null, createdAt: now, updatedAt: now });
      return { created: 1, migrated: 0 };
    }
    const primaryId = entries.find(([, profile]) => profile.primary)?.[0] || entries[0][0];
    const updates = entries.map(([id, profile]) => [id, this.#stored(id, {
      ...profile,
      name: cleanName(profile.name) || id,
      theme: THEMES.has(profile.theme) ? profile.theme : "noyau",
      primary: id === primaryId,
      // The primary profile is always an admin and can never be switched off.
      role: id === primaryId || profile.role === "admin" ? "admin" : "user",
      disabled: id === primaryId ? false : Boolean(profile.disabled),
      appearance: cleanAppearance(profile.appearance),
      todoFile: this.#formerDefault(id, { ...profile, primary: id === primaryId }) ? null : todoFile(profile.todoFile, this.defaultTodoFile(id, id === primaryId)),
      todoMountUri: mountUri(profile.todoMountUri),
      quotaResetNotify: cleanQuotaResetNotify(profile.quotaResetNotify),
      email: (() => { try { return cleanEmail(profile.email); } catch { return null; } })(),
      pending: id === primaryId ? false : Boolean(profile.pending),
      limits: cleanLimits(profile.limits),
      // Profile predating the setting: it keeps the weather, sensors and resources it used to see.
      homeWidgets: cleanHomeWidgets(profile.homeWidgets, HOME_WIDGETS_ON),
      grants: cleanGrants(profile.grants, true),
      passwordHash: profile.passwordHash || null,
      passwordSalt: profile.passwordSalt || null,
      passwordUpdatedAt: profile.passwordUpdatedAt || null,
      updatedAt: profile.updatedAt || new Date().toISOString(),
    })]);
    await this.store.setMany(updates);
    return { created: 0, migrated: updates.length };
  }

  setupNeeded() {
    return Object.values(this.store.all()).some((profile) => profile.primary && profile.setupPending);
  }

  // Only ever runs once: it clears the flag that allowed it.
  async completeSetup({ name, password, email } = {}) {
    const id = this.primaryId();
    const current = this.store.get(id);
    if (!current?.setupPending) throw new Error("Setup already completed.");
    const cleanedName = cleanName(name);
    if (!cleanedName) throw new Error("Name required.");
    const cleanedEmail = cleanEmail(email);
    const clean = String(password || "").trim();
    validatePasswordStrength(clean);
    const hashed = hashPassword(clean);
    const now = new Date().toISOString();
    const { setupPending, ...rest } = current;
    const next = { ...rest, name: cleanedName, email: cleanedEmail, passwordHash: hashed.hash, passwordSalt: hashed.salt, passwordUpdatedAt: now, updatedAt: now };
    await this.#save(id, next);
    return this.#public(id, next);
  }

  // Keeps the profile's folder on disk: removing an account must not destroy its data.
  async remove(id) {
    const current = this.get(id);
    if (!current) throw new Error("Profile not found.");
    if (current.primary) throw new Error("The administrator profile cannot be deleted.");
    if (current.role === "admin" && !this.activeAdminIds(id).length) throw new Error("Il faut garder au moins un administrateur actif.");
    await this.#retire(id);
    await this.store.remove(id);
  }

  isAdmin(id) {
    const profile = this.get(id);
    return Boolean(profile && !profile.disabled && !profile.pending && (profile.primary || profile.role === "admin"));
  }

  isActive(id) {
    const profile = this.get(id);
    return Boolean(profile && !profile.disabled && !profile.pending);
  }

  activeAdminIds(except = null) {
    return Object.entries(this.store.all()).filter(([id, profile]) => id !== except && !profile.disabled && !profile.pending && (profile.primary || profile.role === "admin")).map(([id]) => id);
  }

  // Signup approved (or refused by deleting the account) by an administrator.
  async approve(id) {
    const current = this.get(id);
    if (!current) throw new Error("Profile not found.");
    const next = { ...current, pending: false, approvedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    await this.#save(id, next);
    return this.#public(id, next);
  }

  async setLimits(id, limits) {
    const current = this.get(id);
    if (!current) throw new Error("Profile not found.");
    const next = { ...current, limits: cleanLimits(limits, current.limits), updatedAt: new Date().toISOString() };
    await this.#save(id, next);
    return this.#public(id, next);
  }

  async setEmail(id, email) {
    const current = this.get(id);
    if (!current) throw new Error("Profile not found.");
    const clean = cleanEmail(email);
    if (clean && this.emailTaken(clean, id)) throw Object.assign(new Error("This email address is already in use."), { statusCode: 400 });
    const next = { ...current, email: clean, updatedAt: new Date().toISOString() };
    await this.#save(id, next);
    return this.#public(id, next);
  }

  emailTaken(email, except = null) {
    const clean = String(email || "").trim().toLowerCase();
    return Boolean(clean) && Object.entries(this.store.all()).some(([id, profile]) => id !== except && profile.email === clean);
  }

  async setGrants(id, grants) {
    const current = this.get(id);
    if (!current) throw new Error("Profile not found.");
    const next = { ...current, grants: cleanGrants(grants, cleanGrants(current.grants, true)), updatedAt: new Date().toISOString() };
    await this.#save(id, next);
    return this.#public(id, next);
  }

  // An active admin has all rights; an active member only those granted. Unknown, disabled or pending account: none.
  can(id, grant) {
    if (!GRANTS.includes(grant)) return false;
    if (this.isAdmin(id)) return true;
    if (!this.isActive(id)) return false;
    return Boolean(cleanGrants(this.get(id)?.grants, true)[grant]);
  }

  engineAllowed(id, engine) {
    const engines = this.get(id)?.limits?.engines;
    return !Array.isArray(engines) || !ENGINES.includes(engine) || engines.includes(engine);
  }

  // Tokens issued before this instant are refused: "log out everywhere" also covers passkeys, biometrics and old tokens.
  async revokeTokens(id, at = Date.now()) {
    const current = this.get(id);
    if (!current) throw new Error("Profile not found.");
    await this.#save(id, { ...current, sessionsValidAfter: at });
  }

  tokenValid(id, issuedAt) {
    const profile = this.get(id);
    return Boolean(profile) && Number(issuedAt) >= Number(profile.sessionsValidAfter || 0);
  }

  // Login identifier: the account id, its e-mail, or its name if only it carries it.
  findByIdentifier(identifier) {
    const raw = String(identifier || "").trim();
    if (!raw || raw.length > 254) return null;
    const all = Object.entries(this.store.all());
    const lower = raw.toLowerCase();
    const byId = all.find(([id]) => id === lower);
    if (byId) return byId[0];
    if (raw.includes("@")) return all.find(([, profile]) => profile.email && profile.email === lower)?.[0] || null;
    const folded = fold(raw);
    const byName = all.filter(([, profile]) => fold(profile.name) === folded);
    return byName.length === 1 ? byName[0][0] : null;
  }

  // Checks identifier + password. status: ok, invalid, pending or disabled (revealed only if the password is right).
  login(identifier, password) {
    const { id, profile, candidate } = this.#loginTarget(identifier, password);
    // Same cost as a real attempt: the response time does not reveal whether the account exists.
    const ok = profile?.passwordHash && candidate ? verifyPassword(candidate, profile.passwordHash, profile.passwordSalt) : (verifyPassword(candidate || "x", "0".repeat(64), "0".repeat(32)), false);
    return this.#loginStatus(id, profile, ok);
  }

  /** HTTP routes version: the scrypt computation runs in libuv's pool and does not block the event loop. */
  async loginAsync(identifier, password) {
    const { id, profile, candidate } = this.#loginTarget(identifier, password);
    const ok = profile?.passwordHash && candidate ? await verifyPasswordAsync(candidate, profile.passwordHash, profile.passwordSalt) : (await verifyPasswordAsync(candidate || "x", "0".repeat(64), "0".repeat(32)), false);
    return this.#loginStatus(id, profile, ok);
  }

  #loginTarget(identifier, password) {
    const id = this.findByIdentifier(identifier);
    return { id, profile: id ? this.get(id) : null, candidate: String(password || "").trim() };
  }

  #loginStatus(id, profile, ok) {
    if (!ok) return { status: "invalid" };
    if (profile.disabled) return { status: "disabled" };
    if (profile.pending) return { status: "pending" };
    return { status: "ok", profile: this.#public(id, profile) };
  }

  async setRole(id, role) {
    const current = this.get(id);
    if (!current) throw new Error("Profile not found.");
    if (!ROLES.has(role)) throw new Error("Invalid role.");
    if (current.primary && role !== "admin") throw new Error("The primary profile always stays an administrator.");
    if (role !== "admin" && !this.activeAdminIds(id).length) throw new Error("Il faut garder au moins un administrateur actif.");
    const next = { ...current, role, updatedAt: new Date().toISOString() };
    await this.#save(id, next);
    return this.#public(id, next);
  }

  async setDisabled(id, disabled) {
    const current = this.get(id);
    if (!current) throw new Error("Profile not found.");
    if (current.primary && disabled) throw new Error("The primary profile cannot be disabled.");
    if (disabled && current.role === "admin" && !this.activeAdminIds(id).length) throw new Error("Il faut garder au moins un administrateur actif.");
    const next = { ...current, disabled: Boolean(disabled), disabledAt: disabled ? new Date().toISOString() : null, updatedAt: new Date().toISOString() };
    await this.#save(id, next);
    return this.#public(id, next);
  }

  primaryId() {
    return Object.entries(this.store.all()).find(([, profile]) => profile.primary)?.[0] || Object.keys(this.store.all())[0] || FIRST_ADMIN_ID;
  }

  get(id) {
    const profile = PROFILE_ID.test(String(id || "")) ? this.store.get(id) : null;
    return profile ? this.#resolved(id, profile) : null;
  }

  #resolved(id, profile) {
    return { ...profile, todoFile: profile.todoFile || this.defaultTodoFile(id, profile.primary) };
  }

  getPublic(id) {
    const profile = this.get(id);
    return profile ? this.#public(id, profile) : null;
  }

  #public(id, profile) {
    return sanitizeProfile({ id, ...this.#resolved(id, profile) });
  }

  // Only the avatar routes set it, after the file is written or removed: PATCH never copies it from the body.
  async setAvatarVersion(id, version) {
    const current = this.get(id);
    if (!current) throw new Error("Profile not found.");
    const next = { ...current, avatarVersion: version || null, updatedAt: new Date().toISOString() };
    await this.#save(id, next);
    return this.#public(id, next);
  }

  resolve(id) {
    const profileId = this.get(id) ? id : this.primaryId();
    return this.#public(profileId, this.store.get(profileId));
  }

  list() {
    return Object.entries(this.store.all())
      .map(([id, profile]) => this.#public(id, profile))
      .sort((a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name, "fr"));
  }

  async setPassword(id, password) {
    const current = this.get(id);
    if (!current) throw new Error("Profile not found.");
    const now = new Date().toISOString();
    let passwordHash = null;
    let passwordSalt = null;
    if (password !== null && password !== undefined && String(password).trim() !== "") {
      const clean = String(password).trim();
      validatePasswordStrength(clean);
      const hashed = hashPassword(clean);
      passwordHash = hashed.hash;
      passwordSalt = hashed.salt;
    }
    const next = {
      ...current,
      passwordHash,
      passwordSalt,
      passwordUpdatedAt: now,
      updatedAt: now,
    };
    await this.#save(id, next);
    return this.#public(id, next);
  }

  authenticate(credential, profileId = null, masterToken = "") {
    const candidate = String(credential || "").trim();
    if (!candidate) return null;

    let masterMatches = false;
    if (masterToken) {
      try {
        const expected = crypto.createHash("sha256").update(masterToken).digest();
        const actual = crypto.createHash("sha256").update(candidate).digest();
        masterMatches = crypto.timingSafeEqual(expected, actual);
      } catch {
        masterMatches = false;
      }
    }

    if (profileId) {
      const profile = this.get(profileId);
      if (!profile || profile.disabled || profile.pending) return null;
      if (profile.passwordHash && profile.passwordSalt) {
        if (verifyPassword(candidate, profile.passwordHash, profile.passwordSalt)) {
          return this.#public(profileId, profile);
        }
      }
      if (masterMatches) {
        return this.#public(profileId, profile);
      }
      return null;
    }

    // Without profileId: test the profiles that have a password
    const all = this.store.all();
    for (const [id, profile] of Object.entries(all)) {
      if (profile.disabled || profile.pending) continue;
      if (profile.passwordHash && profile.passwordSalt) {
        if (verifyPassword(candidate, profile.passwordHash, profile.passwordSalt)) {
          return this.#public(id, profile);
        }
      }
    }

    // Fallback master key -> main profile
    if (masterMatches) {
      const primaryId = this.primaryId();
      return this.#public(primaryId, all[primaryId]);
    }

    return null;
  }

  async create(input = {}) {
    const name = cleanName(input.name);
    if (!name) throw Object.assign(new Error("Profile name required."), { statusCode: 400 });
    const email = cleanEmail(input.email);
    // Nothing is awaited after this: two accounts created at once never share an id or an address.
    const id = await this.#freeId(name);
    if (email && this.emailTaken(email)) throw Object.assign(new Error("This email address is already in use."), { statusCode: 400 });
    const now = new Date().toISOString();
    let passwordHash = null;
    let passwordSalt = null;
    let passwordUpdatedAt = null;
    if (input.password !== null && input.password !== undefined && String(input.password).trim() !== "") {
      const clean = String(input.password).trim();
      validatePasswordStrength(clean);
      const hashed = hashPassword(clean);
      passwordHash = hashed.hash;
      passwordSalt = hashed.salt;
      passwordUpdatedAt = now;
    }
    const profile = {
      name,
      theme: THEMES.has(input.theme) ? input.theme : "noyau",
      primary: false,
      role: input.role === "admin" ? "admin" : "user",
      disabled: false,
      appearance: cleanAppearance(input.appearance),
      todoFile: todoFile(input.todoFile, this.profileTodoFile(id)),
      todoMountUri: mountUri(input.todoMountUri),
      quotaResetNotify: cleanQuotaResetNotify(input.quotaResetNotify),
      email,
      pending: Boolean(input.pending),
      limits: cleanLimits(input.limits),
      homeWidgets: cleanHomeWidgets(input.homeWidgets),
      grants: cleanGrants(input.grants, false),
      passwordHash,
      passwordSalt,
      passwordUpdatedAt,
      createdAt: now,
      updatedAt: now,
    };
    await this.#save(id, profile);
    return this.#public(id, profile);
  }

  async update(id, input = {}) {
    const current = this.get(id);
    if (!current) throw new Error("Profile not found.");
    const name = input.name === undefined ? current.name : cleanName(input.name);
    if (!name) throw Object.assign(new Error("Profile name required."), { statusCode: 400 });
    const rawTheme = input.theme === undefined ? current.theme : String(input.theme);
    if (!THEMES.has(rawTheme)) throw new Error("Invalid profile theme.");
    const theme = rawTheme;
    let passwordHash = current.passwordHash || null;
    let passwordSalt = current.passwordSalt || null;
    let passwordUpdatedAt = current.passwordUpdatedAt || null;
    if (input.password !== undefined) {
      if (input.password !== null && String(input.password).trim() !== "") {
        const clean = String(input.password).trim();
        validatePasswordStrength(clean);
        const hashed = hashPassword(clean);
        passwordHash = hashed.hash;
        passwordSalt = hashed.salt;
        passwordUpdatedAt = new Date().toISOString();
      } else {
        passwordHash = null;
        passwordSalt = null;
        passwordUpdatedAt = new Date().toISOString();
      }
    }
    const next = {
      ...current,
      name,
      theme,
      appearance: input.appearance === undefined ? cleanAppearance(current.appearance) : cleanAppearance(input.appearance, current.appearance),
      todoFile: input.todoFile === undefined ? current.todoFile : todoFile(input.todoFile, this.defaultTodoFile(id, current.primary)),
      todoMountUri: input.todoMountUri === undefined ? current.todoMountUri : mountUri(input.todoMountUri),
      quotaResetNotify: input.quotaResetNotify === undefined ? cleanQuotaResetNotify(current.quotaResetNotify) : cleanQuotaResetNotify(input.quotaResetNotify, current.quotaResetNotify),
      homeWidgets: input.homeWidgets === undefined ? cleanHomeWidgets(current.homeWidgets) : cleanHomeWidgets(input.homeWidgets, current.homeWidgets),
      privateNotifications: input.privateNotifications === undefined ? current.privateNotifications === true : input.privateNotifications === true,
      agentAutoArchive: cleanAutoArchive(input.agentAutoArchive === undefined ? current.agentAutoArchive : input.agentAutoArchive),
      passwordHash,
      passwordSalt,
      passwordUpdatedAt,
      updatedAt: new Date().toISOString(),
    };
    await this.#save(id, next);
    return this.#public(id, next);
  }
}
