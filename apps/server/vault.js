// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { isPasswordName, siteOfEntry } from "./mission-browser/fill-site.js";
import { projectExecFile } from "./project-exec.js";
import { openConfined } from "./safe-file.js";
import { writeJsonAtomic } from "./json-file.js";
import { inboxKeys, inboxPrivateKey, isErased, locked, open, openErased, openInbox, seal, sealToInbox, sealWithMaster, vaultError } from "./vault-crypto.js";
import { STAY_DEFAULT, isStayOver, stayEndsAt, validStay } from "./vault-stay.js";
import { KeptValues, dropKept, expireKept, freeName, keepReplaced, keptInput, keptView, makeRoom, newStage } from "./vault-kept.js";

export { open, seal, sealToInbox };

// Credential vault of a project (one file, one master password and one journal per project): AES-256-GCM, key derived from the master password (scrypt), never stored.
// Labels (service, secret names) stay readable so agents can list them;
// identifier, URL, notes and values are encrypted. Only the interface, with the token issued at unlock,
// reads or edits these fields; an agent can only inject a value into a git-ignored .env.

const KDF = { N: 2 ** 16, r: 8, p: 1, keyLen: 32, maxmem: 160 * 1024 * 1024 };
const CHECK = "noyau-vault-v1";
const VAULT_IDLE_MS = 15 * 60_000;
const MIN_PASSWORD = 8;
const ENV_FILE = /^\.env(\.[\w.-]+)?$/;
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SECRET_NAME = /^[\w .@:/+-]{1,64}$/;
const FILE_NAME = /^[^\\/\x00-\x1f]{1,120}$/;
const MAX_VAULT_FILE_BYTES = 2 * 1024 * 1024;
const MAX_VAULT_FILES = 20;
// How a revealed value leaves the vault, as the audit log names it; anything else logs as "reveal".
const REVEAL_ACTIONS = new Set(["reveal", "copy", "bitwarden"]);

/** @param {{ N: number, r: number, p: number, keyLen?: number }} [params] */
function deriveKey(password, salt, params = KDF) {
  return new Promise((resolve, reject) => crypto.scrypt(String(password).normalize("NFC"), Buffer.from(salt, "base64"), params.keyLen || 32, { N: params.N, r: params.r, p: params.p, maxmem: KDF.maxmem }, (error, key) => error ? reject(error) : resolve(key)));
}

// An entry sealed with a dead key by an earlier version: named, and never written over.
const unreadable = (entry) => vaultError(`The entry "${entry.service}" cannot be read: it cannot be used or changed. Noyau keeps its data as it is until its owner deletes it.`, 422);

function openEntry(key, entry) {
  try { return entry.data ? open(key, entry.data) : {}; } catch { throw unreadable(entry); }
}

function readable(key, entry) {
  if (isErased(key)) throw locked();
  try { return openEntry(key, entry); } catch { return null; }
}

function opensVault(key, vault) {
  try { return open(key, vault.check) === CHECK; } catch { return false; }
}

const cleanText = (value, max) => String(value ?? "").trim().slice(0, max);

// .env value: double quotes as soon as a character could be misread.
function envLine(key, value) {
  const text = String(value);
  return /^[\w@%+=:,./-]*$/.test(text) ? `${key}=${text}` : `${key}="${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r")}"`;
}

export function upsertEnv(content, key, value) {
  const lines = String(content || "").split("\n");
  const pattern = new RegExp(`^\\s*(export\\s+)?${key}\\s*=`);
  const index = lines.findIndex((line) => pattern.test(line));
  const line = envLine(key, value);
  if (index >= 0) { lines[index] = line; return { content: lines.join("\n"), updated: true }; }
  const body = lines.join("\n");
  return { content: `${body}${body && !body.endsWith("\n") ? "\n" : ""}${line}\n`, updated: false };
}

// 0 = ignored, 1 = tracked or trackable, 128 = not a git repository.
function gitIgnored(dir, file) {
  return projectExecFile("git", ["-C", dir, "check-ignore", "-q", "--", file], { timeout: 5000 }).then(() => "ignored", (error) => (error.code === 1 ? "tracked" : "no-repo"));
}

// A value is typed on the entry's site alone (mission-browser/fill-site.js), so an agent gives an address only to the entry it
// creates with its password: in any other, the owner could later add a password without seeing where it would go.
function depositedUrl(existing, { url, notes, values }) {
  if (existing || !url) return {};
  if (Object.keys(values || {}).some((name) => values[name] && isPasswordName(name))) return { url };
  return { url: "", notes: [notes, `Saved by an agent on ${url}`].filter(Boolean).join("\n") };
}

export class VaultService {
  constructor({ dataDir, now = () => Date.now(), idleMs = VAULT_IDLE_MS, kdf = KDF }) {
    this.dir = path.join(dataDir, "vault");
    this.now = now;
    this.idleMs = idleMs;
    this.kdf = kdf;
    this.unlocked = new Map();
    this.failures = new Map();
    this.chains = new Map();
    this.kept = new KeptValues(this.dir);
    /** @type {((scope: string) => void) | null} */
    this.onWrite = null;
    /** @type {((scope: string) => void) | null} */
    this.onUnlock = null;
  }

  scopeName(profileId) { return String(profileId).replace(/[^\w-]/g, "_"); }
  file(profileId) { return path.join(this.dir, `${this.scopeName(profileId)}.json`); }
  logFile(profileId) { return path.join(this.dir, `${this.scopeName(profileId)}.log.jsonl`); }

  async read(profileId) {
    try { return JSON.parse(await fs.readFile(this.file(profileId), "utf8")); }
    catch (error) { if (error.code === "ENOENT") return null; throw error; }
  }

  async write(profileId, vault) {
    await writeJsonAtomic(this.file(profileId), vault, { newline: false, dirMode: 0o700 });
    // Set by whoever shows vault names (playbooks): a deposit or an unlock must reach them.
    this.onWrite?.(profileId);
  }

  // Writes of the same profile one after another.
  serial(profileId, work) {
    const run = (this.chains.get(profileId) || Promise.resolve()).then(work, work);
    this.chains.set(profileId, run.catch(() => {}));
    return run;
  }

  async log(profileId, event) {
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
    await fs.appendFile(this.logFile(profileId), `${JSON.stringify({ at: new Date(this.now()).toISOString(), ...event })}\n`, { mode: 0o600 });
  }

  async history(profileId, limit = 200) {
    const text = await fs.readFile(this.logFile(profileId), "utf8").catch(() => "");
    return text.trim().split("\n").filter(Boolean).slice(-limit).map((line) => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean).reverse();
  }

  session(profileId) {
    const state = this.unlocked.get(profileId);
    if (!state) return null;
    if (isStayOver(state, this.now(), this.idleMs)) { this.lock(profileId); return null; }
    return state;
  }

  lock(profileId) {
    const state = this.unlocked.get(profileId);
    if (state) state.key.fill(0);
    this.unlocked.delete(profileId);
  }

  // Token given to the interface only: without it, no call (even with the agents' Noyau token) reads a value.
  requireUi(profileId, token) {
    const state = this.session(profileId);
    if (!state) throw locked();
    const given = Buffer.from(String(token || ""));
    const expected = Buffer.from(state.uiToken);
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) throw vaultError("Vault session expired: unlock it again.", 423);
    state.touchedAt = this.now();
    return state;
  }

  // The key is checked after the last wait: a lock erases it and a password change replaces it, and an entry sealed with a dead key is lost.
  keyOf(profileId, vault, state) {
    if (opensVault(state.key, vault)) return state.key;
    if (this.unlocked.get(profileId) === state) this.lock(profileId);
    throw locked();
  }

  // `work` is synchronous and gets the key in the very step that checks it: handing the key back would leave a turn for a lock to erase it.
  async opened(profileId, token, work) {
    this.requireUi(profileId, token);
    const vault = await this.read(profileId);
    return work(vault, this.keyOf(profileId, vault, this.requireUi(profileId, token)));
  }

  openedEntry(profileId, token, id) {
    return this.opened(profileId, token, (vault, key) => {
      const entry = vault.entries.find((item) => item.id === id);
      if (!entry) throw vaultError("Entry not found.", 404);
      return { entry, data: openEntry(key, entry) };
    });
  }

  async status(profileId, token) {
    const vault = await this.read(profileId);
    const state = this.session(profileId);
    let unlocked = false;
    if (state && token) { try { this.requireUi(profileId, token); unlocked = true; } catch {} }
    const end = state ? stayEndsAt(state, this.idleMs) : null;
    return {
      initialized: Boolean(vault), unlocked, idleMs: this.idleMs, lockAt: unlocked && end !== null ? new Date(end).toISOString() : null,
      // Open in memory, whether or not this page holds the token.
      isOpen: Boolean(state), openUntil: end !== null ? new Date(end).toISOString() : null,
      stay: state?.stay || validStay(vault?.stayHint) || STAY_DEFAULT, isApart: Boolean(vault?.isApart),
    };
  }

  // keepToken: a vault opened along with another one must not sign out the pages that already read it.
  open(profileId, key, { stay = STAY_DEFAULT, keepToken = false } = {}) {
    const current = keepToken ? this.session(profileId) : null;
    const uiToken = current?.key.equals(key) ? current.uiToken : crypto.randomBytes(32).toString("base64url");
    this.unlocked.set(profileId, { key, uiToken, stay, openedAt: this.now(), touchedAt: this.now() });
    return { token: uiToken, idleMs: this.idleMs, stay };
  }

  // The choice is sealed with the master key: an edited file cannot make the next unlock last longer. The clear copy only preselects.
  savedStay(key, vault) {
    try { return validStay(open(key, vault.stay)); } catch { return null; }
  }

  async saveStay(profileId, key, stay) {
    const vault = await this.currentVault(profileId, key);
    if (this.savedStay(key, vault) === stay && vault.stayHint === stay) return;
    await this.write(profileId, { ...vault, stay: sealWithMaster(key, stay), stayHint: stay });
  }

  // Set apart from the other vaults. Only a sealed "no" lets a vault open along with another: erasing it closes, never opens.
  // The clear copy only lists the vault before any password is typed.
  savedApart(key, vault) {
    try { return open(key, vault.apart) !== false; } catch { return true; }
  }

  // The first time a vault is opened by itself, or named, writes its setting.
  async saveApartOnce(profileId, key) {
    const vault = await this.currentVault(profileId, key);
    try { if (typeof open(key, vault.apart) === "boolean") return; } catch {}
    const isApart = Boolean(vault.isApart);
    await this.write(profileId, { ...vault, isApart, apart: sealWithMaster(key, isApart) });
  }

  // From an unlocked page: how long this vault stays open, and whether other vaults may open it.
  /** @param {string} profileId @param {string} token @param {{ stay?: string, isApart?: boolean }} [choice] */
  async updateStay(profileId, token, { stay, isApart } = {}) {
    this.requireUi(profileId, token);
    return this.serial(profileId, async () => {
      const state = this.requireUi(profileId, token);
      if (validStay(stay)) {
        await this.saveStay(profileId, state.key, stay);
        Object.assign(state, { stay, openedAt: this.now() });
      }
      if (typeof isApart === "boolean") {
        const vault = await this.currentVault(profileId, state.key);
        if (Boolean(vault.isApart) !== isApart || this.savedApart(state.key, vault) !== isApart) await this.write(profileId, { ...vault, isApart, apart: sealWithMaster(state.key, isApart) });
      }
      await this.log(profileId, { action: "settings", actor: "fondateur" });
      return this.status(profileId, token);
    });
  }

  // Tries a password given for another vault: no throttle and no log line when it simply is not this vault's.
  async openAlong(profileId, password, { stay = null, isNamed = false } = {}) {
    const vault = await this.read(profileId);
    const key = await deriveKey(String(password || ""), vault.kdf.salt, vault.kdf);
    if (!opensVault(key, vault)) { key.fill(0); return null; }
    if (!isNamed && this.savedApart(key, vault)) {
      key.fill(0);
      // The file said otherwise: put it back, so that the unlock window offers its box again.
      if (!vault.isApart) await this.serial(profileId, async () => this.write(profileId, { ...await this.read(profileId), isApart: true }));
      return { isApart: true };
    }
    return this.openWith(profileId, key, { stay, keepToken: true });
  }

  async setup(profileId, password) {
    if (String(password || "").length < MIN_PASSWORD) throw vaultError(`Master password too short (${MIN_PASSWORD} characters minimum).`);
    return this.serial(profileId, async () => {
      if (await this.read(profileId)) throw vaultError("Vault already exists.", 409);
      const salt = crypto.randomBytes(16).toString("base64");
      const kdf = { name: "scrypt", salt, N: this.kdf.N, r: this.kdf.r, p: this.kdf.p, keyLen: 32 };
      const key = await deriveKey(password, salt, kdf);
      await this.write(profileId, { version: 1, kdf, check: sealWithMaster(key, CHECK), apart: sealWithMaster(key, false), inbox: inboxKeys(key), entries: [], createdAt: new Date(this.now()).toISOString() });
      await this.log(profileId, { action: "setup", actor: "fondateur" });
      return this.open(profileId, key);
    });
  }

  // The key of a correct master password. Counted before the slow derivation, so parallel attempts share the same budget.
  async masterKey(profileId, vault, password, { action, message = "Incorrect master password." }) {
    const fail = this.failures.get(profileId);
    const recent = fail && this.now() - fail.at < 60_000 ? fail.count : 0;
    if (recent >= 5) throw vaultError("Too many attempts: try again in a minute.", 429);
    this.failures.set(profileId, { count: recent + 1, at: this.now() });
    const key = await deriveKey(String(password || ""), vault.kdf.salt, vault.kdf);
    if (!opensVault(key, vault)) {
      key.fill(0);
      await this.log(profileId, { action, actor: "fondateur" });
      throw vaultError(message, 403);
    }
    this.failures.delete(profileId);
    return key;
  }

  async unlock(profileId, password, { stay = null } = {}) {
    const vault = await this.read(profileId);
    if (!vault) throw vaultError("No vault: create one first.", 404);
    const key = await this.masterKey(profileId, vault, password, { action: "unlock-failed" });
    return this.openWith(profileId, key, { stay });
  }

  openWith(profileId, key, { stay = null, keepToken = false } = {}) {
    // One step, from the check of the key to the session: the password may have been replaced while this waited for its turn.
    return this.serial(profileId, async () => {
      await this.currentVault(profileId, key);
      await this.log(profileId, { action: "unlock", actor: "fondateur" });
      // Before the inbox: what was sent to a recovered entry can then join it. A failed write leaves the vault as it was.
      await this.recoverEntries(profileId, key).catch(() => this.log(profileId, { action: "recover-failed", actor: "Noyau" }));
      // A damaged inbox never keeps the founder out: its entries stay pending.
      await this.openInboxOf(profileId, key).catch(() => this.log(profileId, { action: "pending-merge-failed", actor: "fondateur" }));
      const chosen = validStay(stay) || this.savedStay(key, await this.currentVault(profileId, key)) || STAY_DEFAULT;
      if (validStay(stay)) await this.saveStay(profileId, key, chosen);
      await this.saveApartOnce(profileId, key);
      return this.open(profileId, key, { stay: chosen, keepToken });
    }).catch((error) => { key.fill(0); throw error; }).then(async (opened) => {
      // The vault is open and its session holds the key: what waited for it must not undo that.
      await Promise.resolve().then(() => this.onUnlock?.(profileId)).catch((error) => console.warn("vault: resuming after an unlock failed:", error?.message));
      return opened;
    });
  }

  // The vault as it is now, for a key computed earlier: nothing is written nor opened with one that was replaced since.
  async currentVault(profileId, key) {
    const vault = await this.read(profileId);
    if (!opensVault(key, vault)) throw vaultError("The master password has just been changed: unlock with the new one.", 423);
    return vault;
  }

  async changePassword(profileId, token, current, next) {
    this.requireUi(profileId, token);
    if (String(next || "").length < MIN_PASSWORD) throw vaultError(`Master password too short (${MIN_PASSWORD} characters minimum).`);
    return this.serial(profileId, async () => {
      const vault = await this.read(profileId);
      const oldKey = await this.masterKey(profileId, vault, current, { action: "reauth-failed", message: "Incorrect current master password." });
      const salt = crypto.randomBytes(16).toString("base64");
      const kdf = { ...vault.kdf, salt };
      const key = await deriveKey(next, salt, kdf);
      const entries = vault.entries.map((entry) => {
        const data = entry.data ? readable(oldKey, entry) : null;
        return data ? { ...entry, data: sealWithMaster(key, data) } : entry;
      });
      const stay = this.savedStay(oldKey, vault) || STAY_DEFAULT;
      // A vault never opened by itself or by name stays without a setting.
      const isApart = Boolean(vault.isApart) || (Boolean(vault.apart) && this.savedApart(oldKey, vault));
      const apart = vault.apart || vault.isApart ? { isApart, apart: sealWithMaster(key, isApart) } : {};
      await this.write(profileId, { ...vault, ...this.resealInbox(vault, oldKey, key), kdf, check: sealWithMaster(key, CHECK), entries, stay: sealWithMaster(key, stay), stayHint: stay, ...apart });
      await this.log(profileId, { action: "password-changed", actor: "fondateur" });
      this.lock(profileId);
      return this.open(profileId, key, { stay });
    });
  }

  // A new inbox pair for the new password, so the old one opens nothing kept from now on. If a box cannot be
  // read, the pair stays as it is: a damaged box must not cost the readable ones.
  resealInbox(vault, oldKey, key) {
    if (!vault.inbox) return { inbox: inboxKeys(key) };
    try {
      const privateKey = inboxPrivateKey(oldKey, vault.inbox);
      const inbox = inboxKeys(key);
      const reseal = (items) => items.map((item) => ({ ...item, box: sealToInbox(inbox.publicKey, openInbox(privateKey, item.box)) }));
      return { inbox, ...(vault.pending ? { pending: reseal(vault.pending) } : {}), ...(vault.kept ? { kept: reseal(vault.kept) } : {}) };
    } catch {
      return { inbox: { ...vault.inbox, privateKey: sealWithMaster(key, open(oldKey, vault.inbox.privateKey)) } };
    }
  }

  // One change of the vault. The key is taken after the last wait: a lock or a password change that came in between
  // erases or replaces it, and an entry sealed with a dead key would make the whole vault unreadable.
  async change(profileId, token, work, { dropOldest = false, prepare = null } = {}) {
    this.requireUi(profileId, token);
    return this.serial(profileId, async () => {
      const vault = await this.read(profileId);
      const prepared = prepare ? await prepare(vault, this.keyOf(profileId, vault, this.requireUi(profileId, token))) : null;
      const key = this.keyOf(profileId, vault, this.requireUi(profileId, token));
      const stage = newStage();
      const result = work({ vault, key, stage, prepared });
      await this.persist(profileId, vault, stage, { dropOldest });
      return result;
    });
  }

  // Kept files are written before the vault that names them and erased after it stops doing so: a crash leaves an unused file at worst.
  async persist(profileId, vault, stage, { dropOldest = false } = {}) {
    makeRoom(vault, stage, { dropOldest });
    await this.kept.write(this.scopeName(profileId), stage.added);
    try { await this.write(profileId, vault); }
    catch (error) { await this.kept.erase(this.scopeName(profileId), stage.added.map((item) => item.blob)); throw error; }
    await this.kept.erase(this.scopeName(profileId), stage.dropped);
  }

  // What an agent can see: labels only.
  async names(profileId) {
    const vault = await this.read(profileId);
    if (!vault) return { initialized: false, entries: [] };
    const state = this.session(profileId);
    // Known while the vault is open only: nothing of such an entry is typed in a page.
    const key = state && opensVault(state.key, vault) ? state.key : null;
    const lacksAddress = (entry) => { const data = key && entry.data ? readable(key, entry) : null; return Boolean(data) && !siteOfEntry(data.url); };
    const entries = vault.entries.map((entry) => ({ id: entry.id, service: entry.service, secrets: entry.secretNames, missing: entry.secretNames.filter((name) => !(entry.filled || []).includes(name)), files: entry.fileNames || [], ...(lacksAddress(entry) ? { noAddress: true } : {}) }));
    // Saved while locked: listed (names only) as soon as it is written, merged into its entry at the next unlock.
    for (const pending of vault.pending || []) {
      const same = entries.find((entry) => entry.service.toLowerCase() === pending.service.toLowerCase());
      if (same) {
        // waiting: names whose value is only in the inbox, unusable until the next unlock.
        const absent = pending.secretNames.filter((name) => !same.secrets.includes(name) || same.missing.includes(name));
        same.waiting = [...new Set([...(same.waiting || []), ...absent])];
        same.secrets = [...new Set([...same.secrets, ...pending.secretNames])]; same.missing = same.missing.filter((name) => !pending.secretNames.includes(name)); same.pending = true;
      } else entries.push({ id: pending.id, service: pending.service, secrets: pending.secretNames, missing: [], files: [], pending: true, waiting: pending.secretNames });
    }
    return { initialized: true, unlocked: Boolean(state), entries };
  }

  async entries(profileId, token) {
    return this.opened(profileId, token, (vault, key) => vault.entries.map((entry) => {
      const data = readable(key, entry);
      if (!data) return { id: entry.id, service: entry.service, username: "", url: "", notes: "", secrets: [], files: [], requestedBy: null, isUnreadable: true, createdAt: entry.createdAt, updatedAt: entry.updatedAt };
      const files = Object.entries(data.files || {}).map(([name, file]) => ({ name, size: Number(file?.size) || 0, mime: file?.mime || "application/octet-stream" }));
      return { id: entry.id, service: entry.service, username: data.username || "", url: data.url || "", notes: data.notes || "", secrets: entry.secretNames.map((name) => ({ name, filled: Object.hasOwn(data.values || {}, name) })), files, requestedBy: entry.requestedBy || null, ...(entry.exposedAt ? { isExposed: true } : {}), createdAt: entry.createdAt, updatedAt: entry.updatedAt };
    }));
  }

  stamp() { return new Date(this.now()).toISOString(); }

  async save(profileId, token, input, { dropOldest = false } = {}) {
    const { entry, created } = await this.change(profileId, token, ({ vault, key, stage }) => this.applyInput(key, vault, input, { stage }), { dropOldest });
    await this.log(profileId, { action: created ? "create" : "update", actor: "fondateur", entryId: entry.id, service: entry.service, changed: Object.keys(input.values || {}).filter((name) => input.values[name]) });
    return { id: entry.id };
  }

  // Imports: every entry in one write and one journal line with counts only.
  async saveMany(profileId, token, inputs, event, { dropOldest = false } = {}) {
    const counts = await this.change(profileId, token, ({ vault, key, stage }) => {
      const created = inputs.filter((input) => this.applyInput(key, vault, input, { stage, action: "import" }).created).length;
      return { created, updated: inputs.length - created };
    }, { dropOldest });
    await this.log(profileId, { ...event, actor: "fondateur", ...counts });
    return counts;
  }

  // Values decrypted for server-side work (import comparison, export): never sent to a client as is. Unreadable entries are left out.
  async decryptedEntries(profileId, token) {
    return this.opened(profileId, token, (vault, key) => vault.entries.flatMap((entry) => {
      const data = readable(key, entry);
      if (!data) return [];
      return { id: entry.id, service: entry.service, username: data.username || "", url: data.url || "", notes: data.notes || "", values: data.values || {}, files: data.files || {} };
    }));
  }

  async settings(profileId) {
    const vault = await this.read(profileId);
    return { serverPull: Boolean(vault?.settings?.serverPull) };
  }

  async updateSettings(profileId, token, patch) {
    this.requireUi(profileId, token);
    return this.serial(profileId, async () => {
      const vault = await this.read(profileId);
      vault.settings = { ...(vault.settings || {}), serverPull: Boolean(patch?.serverPull) };
      await this.write(profileId, vault);
      await this.log(profileId, { action: "settings", actor: "fondateur", serverPull: vault.settings.serverPull });
      return this.settings(profileId);
    });
  }

  // Which version of each key the last export holds. Entries deleted since are forgotten.
  async markExported(profileId, ids) {
    return this.serial(profileId, async () => {
      const vault = await this.read(profileId);
      const kept = new Set(vault.entries.map((entry) => entry.id));
      vault.exported = Object.fromEntries(Object.entries({ ...vault.exported, ...ids }).filter(([id]) => kept.has(id)));
      await this.write(profileId, vault);
      await this.log(profileId, { action: "export", actor: "fondateur", format: "bitwarden-encrypted", entries: Object.keys(ids).length });
    });
  }

  // Re-authentication before a plain export: same throttle as unlock, the session stays open.
  async checkPassword(profileId, token, password) {
    this.requireUi(profileId, token);
    const vault = await this.read(profileId);
    (await this.masterKey(profileId, vault, password, { action: "reauth-failed" })).fill(0);
  }

  // Whatever it replaces is kept for a while (vault-kept.js).
  applyInput(key, vault, input, { stage, action = "update", actor = "fondateur" }) {
    const service = cleanText(input?.service, 80);
    if (!service) throw vaultError("Missing service name.");
    const index = input.id ? vault.entries.findIndex((entry) => entry.id === input.id) : -1;
    if (input.id && index < 0) throw vaultError("Entry not found.", 404);
    const current = index >= 0 ? vault.entries[index] : null;
    const old = current ? openEntry(key, current) : {};
    const values = { ...(old.values || {}) };
    const files = { ...(old.files || {}) };
    const names = new Set(current?.secretNames || []);
    for (const name of input.remove || []) { delete values[name]; names.delete(name); }
    for (const fileName of input.removeFiles || []) delete files[fileName];
    for (const [rawName, value] of Object.entries(input.values || {})) {
      const name = cleanText(rawName, 64);
      if (!SECRET_NAME.test(name)) throw vaultError(`Invalid secret name: ${name || "(empty)"}.`);
      names.add(name);
      if (typeof value === "string" && value.length) values[name] = value.slice(0, 20_000);
    }
    for (const item of Array.isArray(input.files) ? input.files : []) {
      const name = path.basename(cleanText(item?.name, 120));
      if (!FILE_NAME.test(name) || name === "." || name === "..") throw vaultError(`Invalid file name: ${item?.name || "(empty)"}.`);
      const b64 = String(item?.data || "");
      const buf = Buffer.from(b64, "base64");
      if (!buf.length || buf.length > MAX_VAULT_FILE_BYTES) throw vaultError(`Fichier « ${name} » trop volumineux (2 Mo maximum).`);
      files[name] = { mime: cleanText(item?.mime, 120) || "application/octet-stream", size: buf.length, data: buf.toString("base64") };
    }
    if (Object.keys(files).length > MAX_VAULT_FILES) throw vaultError(`Maximum ${MAX_VAULT_FILES} files per entry.`);
    const data = { username: cleanText(input.username ?? old.username, 300), url: cleanText(input.url ?? old.url, 500), notes: String(input.notes ?? old.notes ?? "").slice(0, 5000), values, files };
    const at = this.stamp();
    if (current) keepReplaced(vault, stage, { key, entry: current, before: old, after: { ...data, service }, action, actor, at });
    const entry = { id: current?.id || crypto.randomUUID(), service, secretNames: [...names], filled: Object.keys(values), fileNames: Object.keys(files), data: sealWithMaster(key, data), requestedBy: Object.keys(values).length >= names.size ? null : current?.requestedBy || null, createdAt: current?.createdAt || at, updatedAt: at, ...(current?.exposedAt ? { exposedAt: current.exposedAt } : {}) };
    if (index >= 0) vault.entries[index] = entry; else vault.entries.push(entry);
    return { entry, created: !current };
  }

  // Kept for a while like any replaced value, unless permanent: then its previous values go too.
  // An unreadable entry cannot be kept nor restored: it only leaves for good, when its owner says so.
  async remove(profileId, token, id, { permanent = false, dropOldest = false } = {}) {
    const entry = await this.change(profileId, token, ({ vault, key, stage }) => {
      const found = vault.entries.find((item) => item.id === id);
      if (!found) throw vaultError("Entry not found.", 404);
      if (permanent) dropKept(vault, stage, (record) => record.entryId === id);
      else keepReplaced(vault, stage, { key, entry: found, before: openEntry(key, found), after: null, action: "delete", actor: "fondateur", at: this.stamp() });
      vault.entries = vault.entries.filter((item) => item.id !== id);
      return found;
    }, { dropOldest });
    await this.log(profileId, { action: permanent ? "delete-permanent" : "delete", actor: "fondateur", entryId: id, service: entry.service });
    return { ok: true };
  }

  async keptValues(profileId, token) {
    return this.opened(profileId, token, (vault, key) => keptView(vault, key, this.now()));
  }

  async revealKept(profileId, token, keptId, name) {
    const { record, content } = await this.opened(profileId, token, (vault, key) => keptInput.read(vault, key, keptId, this.now()));
    if (!Object.hasOwn(content.values, name)) throw vaultError("This value is no longer kept.", 404);
    await this.log(profileId, { action: "reveal-previous", actor: "fondateur", entryId: record.entryId, service: record.service, secret: name });
    return { value: content.values[name] };
  }

  // One kept value, field or file ({ secret } | { field } | { file }), or all of them; a deleted entry comes back whole.
  // What it replaces is kept in turn, so a restore can be undone.
  async restoreKept(profileId, token, keptId, pick = {}, { dropOldest = false } = {}) {
    const prepare = async (vault, key) => this.kept.read(this.scopeName(profileId), keptInput.read(vault, key, keptId, this.now()).content.files);
    const result = await this.change(profileId, token, ({ vault, key, stage, prepared }) => {
      const { record, content } = keptInput.read(vault, key, keptId, this.now());
      const current = vault.entries.find((entry) => entry.id === record.entryId);
      const { input, missing } = keptInput.pick(content, prepared, current ? pick : {});
      if (current) return { record, missing, entry: this.applyInput(key, vault, { ...input, id: current.id, service: input.service || current.service }, { stage, action: "restore" }).entry };
      const { entry } = this.applyInput(key, vault, { ...input, service: freeName(vault, record.service) }, { stage, action: "restore" });
      entry.id = record.entryId;
      entry.createdAt = content.createdAt || entry.createdAt;
      entry.secretNames = [...new Set([...(content.secretNames || []), ...entry.secretNames])];
      if (content.requestedBy) entry.requestedBy = content.requestedBy;
      if (content.exposedAt) entry.exposedAt = content.exposedAt;
      dropKept(vault, stage, (item) => item.id === keptId);
      return { record, missing, entry };
    }, { dropOldest, prepare });
    await this.log(profileId, { action: "restore", actor: "fondateur", entryId: result.entry.id, service: result.entry.service, ...(pick.secret ? { secret: pick.secret } : {}), ...(pick.file ? { file: pick.file } : {}) });
    return { id: result.entry.id, service: result.entry.service, missing: result.missing };
  }

  // Erases every previous value of an entry, present or deleted, before their time.
  async forgetKept(profileId, token, entryId) {
    const { present, service } = await this.change(profileId, token, ({ vault, stage }) => {
      const dropped = dropKept(vault, stage, (record) => record.entryId === entryId);
      if (!dropped.length) throw vaultError("Nothing is kept for this entry.", 404);
      return { present: vault.entries.some((entry) => entry.id === entryId), service: dropped.at(-1).service };
    });
    await this.log(profileId, { action: present ? "forget" : "delete-permanent", actor: "fondateur", entryId, service });
    return { ok: true };
  }

  // Runs without the key, locked vaults included: dates are readable. Also clears files a crash left without a vault naming them.
  async sweepKept() {
    const names = (await fs.readdir(this.dir).catch(() => [])).filter((name) => name.endsWith(".json"));
    for (const scope of names.map((name) => name.slice(0, -5))) {
      await this.serial(scope, async () => {
        const vault = await this.read(scope);
        if (!Array.isArray(vault?.entries)) return;
        const stage = newStage();
        const expired = expireKept(vault, stage, this.now());
        if (expired) { await this.persist(scope, vault, stage); await this.log(scope, { action: "kept-expired", actor: "Noyau", entries: expired }); }
        await this.kept.eraseUnnamed(scope, vault);
      }).catch((error) => console.error(`[vault] The previous values of a vault could not be cleaned: ${error?.code || error?.name || "Error"}`));
    }
  }

  async reveal(profileId, token, id, name, { action = "reveal" } = {}) {
    const { entry, data } = await this.openedEntry(profileId, token, id);
    const value = data.values?.[name];
    if (value === undefined) throw vaultError("This value has not been filled in yet.", 404);
    await this.log(profileId, { action: REVEAL_ACTIONS.has(action) ? action : "reveal", actor: "fondateur", entryId: id, service: entry.service, secret: name });
    return { value };
  }

  // Server-side check of a token just pasted (playbook access session): values go to the provider's API, never back to a client.
  async verificationValues(profileId, token, id) {
    const { entry, data } = await this.openedEntry(profileId, token, id);
    const values = { ...(data.values || {}) };
    for (const [name, file] of Object.entries(data.files || {})) values[name] = Buffer.from(file.data, "base64");
    await this.log(profileId, { action: "verify", actor: "fondateur", entryId: id, service: entry.service });
    return values;
  }

  async readFile(profileId, token, id, fileName) {
    const { entry, data } = await this.openedEntry(profileId, token, id);
    const file = data.files?.[fileName];
    if (!file) throw vaultError("File not found in this entry.", 404);
    await this.log(profileId, { action: "download", actor: "fondateur", entryId: id, service: entry.service, file: fileName });
    return { name: fileName, mime: file.mime || "application/octet-stream", size: file.size || 0, data: file.data };
  }

  // A credential made server-side (a generated sign-up password): stored at once, never kept only in memory.
  // Unlocked: written like any entry. Locked: sealed to the inbox and merged at the next unlock.
  async deposit(profileId, input, { agent = null, via = "generated", keepFilled = false } = {}) {
    const service = cleanText(input?.service, 80);
    if (!service) throw vaultError("Missing service name.");
    const secretNames = Object.keys(input.values || {}).filter((name) => input.values[name]);
    for (const name of secretNames) if (!SECRET_NAME.test(name)) throw vaultError(`Invalid secret name: ${name}.`);
    return this.serial(profileId, async () => {
      const vault = await this.read(profileId);
      if (!vault) throw vaultError("The founder has not created the vault yet.", 404);
      if (keepFilled) {
        // An agent fills a missing value; replacing one stays the founder's, so a stored key is never swapped behind their back.
        const same = (name) => name.toLowerCase() === service.toLowerCase();
        const filled = new Set([
          ...vault.entries.filter((entry) => same(entry.service)).flatMap((entry) => entry.filled || []),
          ...(vault.pending || []).filter((item) => same(item.service)).flatMap((item) => item.secretNames || []),
        ]);
        const taken = secretNames.filter((name) => filled.has(name));
        if (taken.length) throw vaultError(`"${service} / ${taken.join(", ")}" already has a value: only the founder can replace it, in Noyau's vault.`, 409);
      }
      const state = this.session(profileId);
      if (state) {
        const existing = vault.entries.find((entry) => entry.service.toLowerCase() === service.toLowerCase());
        const stage = newStage();
        const { entry, created } = this.applyInput(this.keyOf(profileId, vault, state), vault, { ...input, url: undefined, ...depositedUrl(existing, input), service: existing?.service || service, id: existing?.id }, { stage, actor: agent || "agent" });
        await this.persist(profileId, vault, stage);
        await this.log(profileId, { action: created ? "create" : "update", actor: agent || "agent", via, entryId: entry.id, service, changed: secretNames });
        return { id: entry.id, service, pending: false };
      }
      if (!vault.inbox?.publicKey) throw vaultError("Vault locked and not ready to take entries while locked: the founder must unlock it once.", 423);
      const id = crypto.randomUUID();
      const at = new Date(this.now()).toISOString();
      const data = { username: cleanText(input.username, 300), url: cleanText(input.url, 500), notes: String(input.notes ?? "").slice(0, 5000), values: input.values || {} };
      vault.pending = [...(vault.pending || []), { id, service, secretNames, box: sealToInbox(vault.inbox.publicKey, data), createdAt: at }];
      await this.write(profileId, vault);
      await this.log(profileId, { action: "pending", actor: agent || "agent", via, entryId: id, service, changed: secretNames });
      return { id, service, pending: true };
    });
  }

  // At unlock: entries damaged by an earlier version are sealed again with the right key. The damaged copy is not kept,
  // and the person is asked to change these secrets until they say it is done.
  async recoverEntries(profileId, key) {
    const vault = await this.currentVault(profileId, key);
    const recovered = [];
    for (const entry of vault.entries) {
      if (readable(key, entry)) continue;
      const data = openErased(entry.data);
      if (!data) continue;
      Object.assign(entry, { data: sealWithMaster(key, data), exposedAt: this.stamp() });
      recovered.push({ entryId: entry.id, service: entry.service });
    }
    if (!recovered.length) return;
    await this.write(profileId, vault);
    await this.log(profileId, { action: "recovered", actor: "Noyau", entries: recovered });
  }

  async dismissExposed(profileId, token, id) {
    const entry = await this.change(profileId, token, ({ vault }) => {
      const found = vault.entries.find((item) => item.id === id);
      if (!found) throw vaultError("Entry not found.", 404);
      delete found.exposedAt;
      return found;
    });
    await this.log(profileId, { action: "exposed-dismissed", actor: "fondateur", entryId: id, service: entry.service });
    return { ok: true };
  }

  // At unlock: the inbox key pair is made if missing and entries saved while locked join their entry, oldest first.
  async openInboxOf(profileId, key) {
    const vault = await this.currentVault(profileId, key);
    let changed = false;
    const stage = newStage();
    if (!vault.inbox) { vault.inbox = inboxKeys(key); changed = true; }
    const pending = vault.pending || [];
    if (pending.length) {
      const privateKey = inboxPrivateKey(key, vault.inbox);
      const kept = [];
      const merged = [];
      for (const item of pending) {
        let data;
        try { data = openInbox(privateKey, item.box); } catch { kept.push(item); continue; }
        const existing = vault.entries.find((entry) => entry.service.toLowerCase() === item.service.toLowerCase());
        // The entry it belongs to is unreadable: it waits, and the others still join theirs.
        if (existing && !readable(key, existing)) { kept.push(item); continue; }
        const { entry } = this.applyInput(key, vault, { ...data, username: data.username || undefined, url: undefined, notes: data.notes || undefined, ...depositedUrl(existing, data), service: existing?.service || item.service, id: existing?.id }, { stage });
        merged.push({ entryId: entry.id, service: item.service });
      }
      vault.pending = kept;
      if (!kept.length) delete vault.pending;
      changed = true;
      if (merged.length) await this.log(profileId, { action: "merge-pending", actor: "fondateur", entries: merged });
    }
    if (changed) await this.persist(profileId, vault, stage);
  }

  // An agent reports a credential it needs: the founder fills in the value in the interface.
  async request(profileId, { service, names = [], agent = null, note = "" }) {
    const label = cleanText(service, 80);
    const wanted = [...new Set(names.map((name) => cleanText(name, 64)).filter(Boolean))];
    if (!label || !wanted.length) throw vaultError("Service and secret names required.");
    for (const name of wanted) if (!SECRET_NAME.test(name)) throw vaultError(`Invalid secret name: ${name}.`);
    return this.serial(profileId, async () => {
      const vault = await this.read(profileId);
      if (!vault) throw vaultError("The founder has not created the vault yet.", 404);
      const at = new Date(this.now()).toISOString();
      let entry = vault.entries.find((item) => item.service.toLowerCase() === label.toLowerCase());
      if (entry) entry.secretNames = [...new Set([...entry.secretNames, ...wanted])];
      else { entry = { id: crypto.randomUUID(), service: label, secretNames: wanted, filled: [], data: null, createdAt: at, updatedAt: at }; vault.entries.push(entry); }
      if (wanted.some((name) => !(entry.filled || []).includes(name))) entry.requestedBy = { agent, note: cleanText(note, 300), at };
      await this.write(profileId, vault);
      await this.log(profileId, { action: "request", actor: agent || "agent", entryId: entry.id, service: label, secrets: wanted });
      return { id: entry.id, service: label, secrets: entry.secretNames };
    });
  }

  // Before an agent replaces a value of an entry: assertUsable({ id, service, url }) throws when it may not. -> false when there is
  // nothing to replace. The address is sealed: with the vault locked, or a value that still waits to join its entry, it is refused.
  async assertReplaceable(profileId, { service, name }, { assertUsable, lockedMessage }) {
    const label = cleanText(service, 80).toLowerCase();
    const vault = await this.read(profileId);
    const entry = vault?.entries.find((item) => item.service.toLowerCase() === label);
    const isWaiting = (vault?.pending || []).some((item) => item.service.toLowerCase() === label && item.secretNames.includes(name));
    if (!isWaiting && !entry?.filled?.includes(name)) return false;
    const state = this.session(profileId);
    if (isWaiting || !state) throw vaultError(lockedMessage, 423);
    const data = openEntry(this.keyOf(profileId, vault, state), entry);
    await assertUsable({ id: entry.id, service: entry.service, url: data.url || "" });
    return true;
  }

  // Hands one value to a server-side consumer (the mission browser types it into a page): never returned to the caller.
  // assertUsable({ id, service, url }): throws when this value may not go where it is about to; what it returns is the site, for the log.
  async useValue(profileId, { entry: ref, name, agent = null, purpose = "browser", assertUsable = null }, consume) {
    const state = this.session(profileId);
    if (!state) throw locked();
    const vault = await this.read(profileId);
    const entries = vault?.entries || [];
    const entry = entries.find((item) => item.id === ref) || entries.find((item) => item.service.toLowerCase() === String(ref || "").toLowerCase());
    if (!entry) throw vaultError(`No entry "${ref}" in this project's vault.`, 404);
    const data = openEntry(this.keyOf(profileId, vault, state), entry);
    const value = data.values?.[name];
    if (value === undefined) throw vaultError(`"${name}" is not set for ${entry.service}: ask the founder to fill it in.`, 404);
    const site = await assertUsable?.({ id: entry.id, service: entry.service, url: data.url || "" });
    await consume(value);
    await this.log(profileId, { action: purpose, actor: agent || "agent", entryId: entry.id, service: entry.service, secret: name, ...(site ? { site } : {}) });
    return { service: entry.service, secret: name };
  }

  // The login of an entry, for the code its site sends: the addresses it signs in with, and no value.
  async useLogin(profileId, { entry: ref, agent = null, purpose }, consume) {
    const state = this.session(profileId);
    if (!state) throw locked();
    const vault = await this.read(profileId);
    const entry = vault?.entries.find((item) => item.id === ref) || vault?.entries.find((item) => item.service.toLowerCase() === String(ref || "").toLowerCase());
    if (!entry) throw vaultError(`No entry "${ref}" in this project's vault.`, 404);
    const data = openEntry(this.keyOf(profileId, vault, state), entry);
    const addresses = [data.username, data.values?.email].map((item) => String(item || "").trim().toLowerCase()).filter((item) => item.includes("@"));
    const site = await consume({ id: entry.id, service: entry.service, url: data.url || "", addresses });
    await this.log(profileId, { action: purpose, actor: agent || "agent", entryId: entry.id, service: entry.service, ...(site ? { site } : {}) });
    return { service: entry.service };
  }

  // Writes the value directly into the .env of the agent's project: it never goes through its output.
  async inject(profileId, { entry: ref, name, envKey, file = ".env", cwd, agent = null }) {
    const state = this.session(profileId);
    if (!state) {
      // Without a vault there is nothing to unlock: the founder is not asked.
      if (!await this.read(profileId)) throw vaultError("This project has no vault yet: nothing to inject. Request the secret with `request`, or tell the founder.", 404);
      throw locked();
    }
    if (!cwd) throw vaultError("Unknown calling agent: run the command from a Noyau agent.", 403);
    if (!ENV_KEY.test(String(envKey || ""))) throw vaultError("Invalid variable name (letters, digits, _).");
    if (!ENV_FILE.test(path.basename(String(file)))) throw vaultError("Only .env, .env.local, .env.production… files are accepted.");
    const vault = await this.read(profileId);
    const entries = vault?.entries || [];
    const entry = entries.find((item) => item.id === ref) || entries.find((item) => item.service.toLowerCase() === String(ref || "").toLowerCase());
    if (!entry) throw vaultError(`No entry "${ref}" in this project's vault.`, 404);
    const value = openEntry(this.keyOf(profileId, vault, state), entry).values?.[name];
    if (value === undefined) throw vaultError(`"${name}" is not set for ${entry.service}: ask the founder to fill it in.`, 404);
    const root = await fs.realpath(cwd);
    const target = path.resolve(root, String(file));
    const dir = await fs.realpath(path.dirname(target)).catch(() => null);
    if (!dir || (dir !== root && !dir.startsWith(root + path.sep))) throw vaultError("The .env file must be inside the project folder.", 403);
    const finalPath = path.join(dir, path.basename(target));
    if (await gitIgnored(dir, path.basename(finalPath)) === "tracked") throw vaultError(`${path.relative(root, finalPath)} is not gitignored: add it to .gitignore before storing a secret in it.`, 409);
    // Read from a descriptor opened last: a link swapped in during the git check would copy a host file into the member's .env.
    const exists = await fs.lstat(finalPath).then(() => true, () => false);
    const opened = exists ? await openConfined(finalPath, [root], { singleLink: true }) : null;
    if (exists && !opened) throw vaultError("The .env file is a link or not a regular file: refused.", 403);
    let before = "";
    let mode = 0o600;
    if (opened) {
      try { before = await opened.handle.readFile("utf8"); mode = opened.stat.mode & 0o777; }
      finally { await opened.handle.close().catch(() => {}); }
    }
    const { content, updated } = upsertEnv(before, envKey, value);
    const temp = `${finalPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(temp, content, { mode, flag: "wx" });
    await fs.rename(temp, finalPath);
    await this.log(profileId, { action: "inject", actor: agent || "agent", entryId: entry.id, service: entry.service, secret: name, envKey, file: path.relative(root, finalPath) || path.basename(finalPath) });
    return { ok: true, service: entry.service, secret: name, envKey, file: path.relative(root, finalPath), updated };
  }
}
