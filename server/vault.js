// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { projectExecFile } from "./project-exec.js";
import { openConfined } from "./safe-file.js";

// Coffre d'identifiants d'un projet (un fichier, un mot de passe maître et un journal par projet) : AES-256-GCM, clé dérivée du mot de passe maître (scrypt), jamais stockée.
// Les libellés (service, noms des secrets) restent lisibles pour que les agents puissent les lister ;
// identifiant, URL, notes et valeurs sont chiffrés. Seule l'interface, avec le jeton remis au déverrouillage,
// lit ou modifie ces champs ; un agent ne peut qu'injecter une valeur dans un .env ignoré par git.

const KDF = { N: 2 ** 16, r: 8, p: 1, keyLen: 32, maxmem: 160 * 1024 * 1024 };
const CHECK = "noyau-vault-v1";
export const VAULT_IDLE_MS = 15 * 60_000;
const MIN_PASSWORD = 8;
const ENV_FILE = /^\.env(\.[\w.-]+)?$/;
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SECRET_NAME = /^[\w .@:/+-]{1,64}$/;
const FILE_NAME = /^[^\\/\x00-\x1f]{1,120}$/;
const MAX_VAULT_FILE_BYTES = 2 * 1024 * 1024;
const MAX_VAULT_FILES = 20;

const vaultError = (message, status = 400) => Object.assign(new Error(message), { statusCode: status });
const locked = () => vaultError("Coffre verrouillé : le fondateur doit le déverrouiller dans Noyau (onglet Coffre du projet).", 423);

function deriveKey(password, salt, params = KDF) {
  return new Promise((resolve, reject) => crypto.scrypt(String(password).normalize("NFC"), Buffer.from(salt, "base64"), params.keyLen || 32, { N: params.N, r: params.r, p: params.p, maxmem: KDF.maxmem }, (error, key) => error ? reject(error) : resolve(key)));
}

export function seal(key, value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return { iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), ct: ct.toString("base64") };
}

export function open(key, box) {
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(box.iv, "base64"));
  decipher.setAuthTag(Buffer.from(box.tag, "base64"));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(box.ct, "base64")), decipher.final()]).toString("utf8"));
}

const cleanText = (value, max) => String(value ?? "").trim().slice(0, max);

// Valeur .env : guillemets doubles dès qu'un caractère pourrait être mal lu.
export function envLine(key, value) {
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

// 0 = ignoré, 1 = suivi ou suivable, 128 = pas un dépôt git.
function gitIgnored(dir, file) {
  return projectExecFile("git", ["-C", dir, "check-ignore", "-q", "--", file], { timeout: 5000 }).then(() => "ignored", (error) => (error.code === 1 ? "tracked" : "no-repo"));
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
  }

  file(profileId) { return path.join(this.dir, `${String(profileId).replace(/[^\w-]/g, "_")}.json`); }
  logFile(profileId) { return path.join(this.dir, `${String(profileId).replace(/[^\w-]/g, "_")}.log.jsonl`); }

  async read(profileId) {
    try { return JSON.parse(await fs.readFile(this.file(profileId), "utf8")); }
    catch (error) { if (error.code === "ENOENT") return null; throw error; }
  }

  async write(profileId, vault) {
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
    const target = this.file(profileId);
    const temp = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(temp, JSON.stringify(vault, null, 2), { mode: 0o600 });
    await fs.rename(temp, target);
  }

  // Écritures d'un même profil l'une après l'autre.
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
    if (this.now() - state.touchedAt > this.idleMs) { this.lock(profileId); return null; }
    return state;
  }

  lock(profileId) {
    const state = this.unlocked.get(profileId);
    if (state) state.key.fill(0);
    this.unlocked.delete(profileId);
  }

  // Jeton remis à l'interface seulement : sans lui, aucun appel (même avec le jeton Noyau des agents) ne lit une valeur.
  requireUi(profileId, token) {
    const state = this.session(profileId);
    if (!state) throw locked();
    const given = Buffer.from(String(token || ""));
    const expected = Buffer.from(state.uiToken);
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) throw vaultError("Session du coffre expirée : déverrouille-le à nouveau.", 423);
    state.touchedAt = this.now();
    return state;
  }

  async status(profileId, token) {
    const vault = await this.read(profileId);
    const state = this.session(profileId);
    let unlocked = false;
    if (state && token) { try { this.requireUi(profileId, token); unlocked = true; } catch {} }
    return { initialized: Boolean(vault), unlocked, idleMs: this.idleMs, lockAt: unlocked ? new Date(state.touchedAt + this.idleMs).toISOString() : null };
  }

  open(profileId, key) {
    const uiToken = crypto.randomBytes(32).toString("base64url");
    this.unlocked.set(profileId, { key, uiToken, touchedAt: this.now() });
    return { token: uiToken, idleMs: this.idleMs };
  }

  async setup(profileId, password) {
    if (String(password || "").length < MIN_PASSWORD) throw vaultError(`Mot de passe maître trop court (${MIN_PASSWORD} caractères minimum).`);
    return this.serial(profileId, async () => {
      if (await this.read(profileId)) throw vaultError("Le coffre existe déjà.", 409);
      const salt = crypto.randomBytes(16).toString("base64");
      const kdf = { name: "scrypt", salt, N: this.kdf.N, r: this.kdf.r, p: this.kdf.p, keyLen: 32 };
      const key = await deriveKey(password, salt, kdf);
      await this.write(profileId, { version: 1, kdf, check: seal(key, CHECK), entries: [], createdAt: new Date(this.now()).toISOString() });
      await this.log(profileId, { action: "setup", actor: "fondateur" });
      return this.open(profileId, key);
    });
  }

  async unlock(profileId, password) {
    const fail = this.failures.get(profileId);
    if (fail && fail.count >= 5 && this.now() - fail.at < 60_000) throw vaultError("Trop d'essais : réessaie dans une minute.", 429);
    const vault = await this.read(profileId);
    if (!vault) throw vaultError("Aucun coffre : crée-le d'abord.", 404);
    const key = await deriveKey(password, vault.kdf.salt, vault.kdf);
    let ok = false;
    try { ok = open(key, vault.check) === CHECK; } catch {}
    if (!ok) {
      this.failures.set(profileId, { count: (fail && this.now() - fail.at < 60_000 ? fail.count : 0) + 1, at: this.now() });
      await this.log(profileId, { action: "unlock-failed", actor: "fondateur" });
      throw vaultError("Mot de passe maître incorrect.", 403);
    }
    this.failures.delete(profileId);
    await this.log(profileId, { action: "unlock", actor: "fondateur" });
    return this.open(profileId, key);
  }

  async changePassword(profileId, token, current, next) {
    this.requireUi(profileId, token);
    if (String(next || "").length < MIN_PASSWORD) throw vaultError(`Mot de passe maître trop court (${MIN_PASSWORD} caractères minimum).`);
    return this.serial(profileId, async () => {
      const vault = await this.read(profileId);
      const oldKey = await deriveKey(current, vault.kdf.salt, vault.kdf);
      try { if (open(oldKey, vault.check) !== CHECK) throw new Error(); } catch { throw vaultError("Mot de passe maître actuel incorrect.", 403); }
      const salt = crypto.randomBytes(16).toString("base64");
      const kdf = { ...vault.kdf, salt };
      const key = await deriveKey(next, salt, kdf);
      const entries = vault.entries.map((entry) => ({ ...entry, data: entry.data ? seal(key, open(oldKey, entry.data)) : null }));
      await this.write(profileId, { ...vault, kdf, check: seal(key, CHECK), entries });
      await this.log(profileId, { action: "password-changed", actor: "fondateur" });
      this.lock(profileId);
      return this.open(profileId, key);
    });
  }

  // Ce qu'un agent peut voir : libellés seulement.
  async names(profileId) {
    const vault = await this.read(profileId);
    if (!vault) return { initialized: false, entries: [] };
    return { initialized: true, unlocked: Boolean(this.session(profileId)), entries: vault.entries.map((entry) => ({ id: entry.id, service: entry.service, secrets: entry.secretNames, missing: entry.secretNames.filter((name) => !(entry.filled || []).includes(name)), files: entry.fileNames || [] })) };
  }

  async entries(profileId, token) {
    const { key } = this.requireUi(profileId, token);
    const vault = await this.read(profileId);
    return (vault?.entries || []).map((entry) => {
      const data = entry.data ? open(key, entry.data) : {};
      const files = Object.entries(data.files || {}).map(([name, file]) => ({ name, size: Number(file?.size) || 0, mime: file?.mime || "application/octet-stream" }));
      return { id: entry.id, service: entry.service, username: data.username || "", url: data.url || "", notes: data.notes || "", secrets: entry.secretNames.map((name) => ({ name, filled: Object.hasOwn(data.values || {}, name) })), files, requestedBy: entry.requestedBy || null, createdAt: entry.createdAt, updatedAt: entry.updatedAt };
    });
  }

  async save(profileId, token, input) {
    const { key } = this.requireUi(profileId, token);
    const service = cleanText(input?.service, 80);
    if (!service) throw vaultError("Nom du service manquant.");
    return this.serial(profileId, async () => {
      const vault = await this.read(profileId);
      const index = input.id ? vault.entries.findIndex((entry) => entry.id === input.id) : -1;
      if (input.id && index < 0) throw vaultError("Entrée introuvable.", 404);
      const current = index >= 0 ? vault.entries[index] : null;
      const old = current?.data ? open(key, current.data) : {};
      const values = { ...(old.values || {}) };
      const files = { ...(old.files || {}) };
      const names = new Set(current?.secretNames || []);
      for (const name of input.remove || []) { delete values[name]; names.delete(name); }
      for (const fileName of input.removeFiles || []) delete files[fileName];
      for (const [rawName, value] of Object.entries(input.values || {})) {
        const name = cleanText(rawName, 64);
        if (!SECRET_NAME.test(name)) throw vaultError(`Nom de secret invalide : ${name || "(vide)"}.`);
        names.add(name);
        if (typeof value === "string" && value.length) values[name] = value.slice(0, 20_000);
      }
      for (const item of Array.isArray(input.files) ? input.files : []) {
        const name = path.basename(cleanText(item?.name, 120));
        if (!FILE_NAME.test(name) || name === "." || name === "..") throw vaultError(`Nom de fichier invalide : ${item?.name || "(vide)"}.`);
        const b64 = String(item?.data || "");
        const buf = Buffer.from(b64, "base64");
        if (!buf.length || buf.length > MAX_VAULT_FILE_BYTES) throw vaultError(`Fichier « ${name} » trop volumineux (2 Mo maximum).`);
        files[name] = { mime: cleanText(item?.mime, 120) || "application/octet-stream", size: buf.length, data: buf.toString("base64") };
      }
      if (Object.keys(files).length > MAX_VAULT_FILES) throw vaultError(`Maximum ${MAX_VAULT_FILES} fichiers par entrée.`);
      const data = { username: cleanText(input.username ?? old.username, 300), url: cleanText(input.url ?? old.url, 500), notes: String(input.notes ?? old.notes ?? "").slice(0, 5000), values, files };
      const at = new Date(this.now()).toISOString();
      const entry = { id: current?.id || crypto.randomUUID(), service, secretNames: [...names], filled: Object.keys(values), fileNames: Object.keys(files), data: seal(key, data), requestedBy: Object.keys(values).length >= names.size ? null : current?.requestedBy || null, createdAt: current?.createdAt || at, updatedAt: at };
      if (index >= 0) vault.entries[index] = entry; else vault.entries.push(entry);
      await this.write(profileId, vault);
      await this.log(profileId, { action: current ? "update" : "create", actor: "fondateur", entryId: entry.id, service, changed: Object.keys(input.values || {}).filter((name) => input.values[name]) });
      return { id: entry.id };
    });
  }

  async remove(profileId, token, id) {
    this.requireUi(profileId, token);
    return this.serial(profileId, async () => {
      const vault = await this.read(profileId);
      const entry = vault.entries.find((item) => item.id === id);
      if (!entry) throw vaultError("Entrée introuvable.", 404);
      vault.entries = vault.entries.filter((item) => item.id !== id);
      await this.write(profileId, vault);
      await this.log(profileId, { action: "delete", actor: "fondateur", entryId: id, service: entry.service });
      return { ok: true };
    });
  }

  async reveal(profileId, token, id, name, { action = "reveal" } = {}) {
    const { key } = this.requireUi(profileId, token);
    const vault = await this.read(profileId);
    const entry = vault?.entries.find((item) => item.id === id);
    if (!entry) throw vaultError("Entrée introuvable.", 404);
    const value = entry.data ? open(key, entry.data).values?.[name] : undefined;
    if (value === undefined) throw vaultError("Cette valeur n'est pas encore renseignée.", 404);
    await this.log(profileId, { action: action === "copy" ? "copy" : "reveal", actor: "fondateur", entryId: id, service: entry.service, secret: name });
    return { value };
  }

  // Server-side check of a token just pasted (playbook access session): values go to the provider's API, never back to a client.
  async verificationValues(profileId, token, id) {
    const { key } = this.requireUi(profileId, token);
    const vault = await this.read(profileId);
    const entry = vault?.entries.find((item) => item.id === id);
    if (!entry) throw vaultError("Entrée introuvable.", 404);
    const data = entry.data ? open(key, entry.data) : {};
    const values = { ...(data.values || {}) };
    for (const [name, file] of Object.entries(data.files || {})) values[name] = Buffer.from(file.data, "base64");
    await this.log(profileId, { action: "verify", actor: "fondateur", entryId: id, service: entry.service });
    return values;
  }

  async readFile(profileId, token, id, fileName) {
    const { key } = this.requireUi(profileId, token);
    const vault = await this.read(profileId);
    const entry = vault?.entries.find((item) => item.id === id);
    if (!entry) throw vaultError("Entrée introuvable.", 404);
    const file = entry.data ? open(key, entry.data).files?.[fileName] : undefined;
    if (!file) throw vaultError("Fichier introuvable dans cette entrée.", 404);
    await this.log(profileId, { action: "download", actor: "fondateur", entryId: id, service: entry.service, file: fileName });
    return { name: fileName, mime: file.mime || "application/octet-stream", size: file.size || 0, data: file.data };
  }

  // Un agent signale un identifiant qu'il lui faut : le fondateur remplit la valeur dans l'interface.
  async request(profileId, { service, names = [], agent = null, note = "" }) {
    const label = cleanText(service, 80);
    const wanted = [...new Set(names.map((name) => cleanText(name, 64)).filter(Boolean))];
    if (!label || !wanted.length) throw vaultError("Service et noms de secrets requis.");
    for (const name of wanted) if (!SECRET_NAME.test(name)) throw vaultError(`Nom de secret invalide : ${name}.`);
    return this.serial(profileId, async () => {
      const vault = await this.read(profileId);
      if (!vault) throw vaultError("Le fondateur n'a pas encore créé le coffre.", 404);
      const at = new Date(this.now()).toISOString();
      let entry = vault.entries.find((item) => item.service.toLowerCase() === label.toLowerCase());
      if (entry) entry.secretNames = [...new Set([...entry.secretNames, ...wanted])];
      else { entry = { id: crypto.randomUUID(), service: label, secretNames: wanted, filled: [], data: null, createdAt: at }; vault.entries.push(entry); }
      if (wanted.some((name) => !(entry.filled || []).includes(name))) entry.requestedBy = { agent, note: cleanText(note, 300), at };
      entry.updatedAt = at;
      await this.write(profileId, vault);
      await this.log(profileId, { action: "request", actor: agent || "agent", entryId: entry.id, service: label, secrets: wanted });
      return { id: entry.id, service: label, secrets: entry.secretNames };
    });
  }

  // Écrit la valeur directement dans le .env du projet de l'agent : elle ne passe jamais par sa sortie.
  async inject(profileId, { entry: ref, name, envKey, file = ".env", cwd, agent = null }) {
    const state = this.session(profileId);
    if (!state) throw locked();
    if (!cwd) throw vaultError("Agent appelant inconnu : lance la commande depuis un agent Noyau.", 403);
    if (!ENV_KEY.test(String(envKey || ""))) throw vaultError("Nom de variable invalide (lettres, chiffres, _).");
    if (!ENV_FILE.test(path.basename(String(file)))) throw vaultError("Seuls les fichiers .env, .env.local, .env.production… sont acceptés.");
    const vault = await this.read(profileId);
    const entries = vault?.entries || [];
    const entry = entries.find((item) => item.id === ref) || entries.find((item) => item.service.toLowerCase() === String(ref || "").toLowerCase());
    if (!entry) throw vaultError(`Aucune entrée « ${ref} » dans le coffre de ce projet.`, 404);
    const value = entry.data ? open(state.key, entry.data).values?.[name] : undefined;
    if (value === undefined) throw vaultError(`« ${name} » n'est pas renseigné pour ${entry.service} : demande au fondateur de le remplir.`, 404);
    const root = await fs.realpath(cwd);
    const target = path.resolve(root, String(file));
    const dir = await fs.realpath(path.dirname(target)).catch(() => null);
    if (!dir || (dir !== root && !dir.startsWith(root + path.sep))) throw vaultError("Le fichier .env doit être dans le dossier du projet.", 403);
    const finalPath = path.join(dir, path.basename(target));
    if (await gitIgnored(dir, path.basename(finalPath)) === "tracked") throw vaultError(`${path.relative(root, finalPath)} n'est pas ignoré par git : ajoute-le à .gitignore avant d'y mettre un secret.`, 409);
    // Read from a descriptor opened last: a link swapped in during the git check would copy a host file into the member's .env.
    const exists = await fs.lstat(finalPath).then(() => true, () => false);
    const opened = exists ? await openConfined(finalPath, [root], { singleLink: true }) : null;
    if (exists && !opened) throw vaultError("Le fichier .env est un lien ou n'est pas un fichier ordinaire : refusé.", 403);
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
