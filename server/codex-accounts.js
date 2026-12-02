// SPDX-License-Identifier: AGPL-3.0-only
// Comptes Codex supplémentaires : un CODEX_HOME par compte, avec son propre auth.json.
// Le reste (conversations, config.toml, base d'état, skills…) pointe vers ~/.codex : un fil se reprend d'un compte à l'autre.
// Noyau ne lit, ne copie ni n'affiche jamais auth.json ; la connexion se fait par `codex login` dans un terminal.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readCodexHomePlan } from "./subscription-plan.js";

const exec = promisify(execFile);
const ID = /^codex-[a-f0-9]{24}$/;
// Propres à chaque compte : identifiants et leurs verrous.
const PRIVATE = new Set(["auth.json", "auth.json.lock", "auth.lock"]);
const quote = (value) => `'${String(value).replace(/'/g, "'\\''")}'`;

export function parseCodexLoginStatus(text) {
  const value = String(text || "");
  if (/not logged in/i.test(value)) return { connected: false, method: null };
  const match = value.match(/logged in using (?:an? )?([\w -]+)/i);
  return match ? { connected: true, method: /api key/i.test(match[1]) ? "Clé d'API" : /chatgpt/i.test(match[1]) ? "ChatGPT" : match[1].trim() } : { connected: false, method: null };
}

export class CodexAccounts {
  constructor({ store, root = path.join(os.homedir(), ".local", "share", "noyau", "codex-accounts"), sharedHome = process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), binary = () => "codex", run = exec } = {}) {
    Object.assign(this, { store, root: path.resolve(root), sharedHome: path.resolve(sharedHome), binary, run });
  }

  directory(id) {
    if (!ID.test(String(id))) throw new Error("Compte Codex introuvable.");
    return path.join(this.root, id);
  }

  homeFor(id) {
    if (!id) return null;
    if (!this.store.get(id)) throw new Error("Compte Codex introuvable.");
    return this.directory(id);
  }

  list() {
    return Object.entries(this.store.all() || {}).filter(([id, entry]) => ID.test(id) && typeof entry?.name === "string").map(([id, entry]) => ({ id, name: entry.name, enabled: this.isEnabled?.(id) !== false }));
  }

  validName(name) {
    const value = String(name || "").trim();
    if (!value || value.length > 60 || /[\x00-\x1f\x7f]/.test(value)) throw new Error("Nom de compte invalide.");
    return value;
  }

  async add(name) {
    name = this.validName(name);
    const id = `codex-${crypto.randomBytes(12).toString("hex")}`;
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    await fs.mkdir(this.directory(id), { mode: 0o700 });
    try { await this.store.set(id, { name, createdAt: new Date().toISOString() }); await this.prepare(id); }
    catch (error) { await this.store.remove(id).catch(() => {}); await fs.rm(this.directory(id), { recursive: true, force: true }).catch(() => {}); throw error; }
    return { id, name };
  }

  async rename(id, name) {
    const existing = this.store.get(id);
    if (!ID.test(String(id)) || !existing) throw new Error("Compte Codex introuvable.");
    name = this.validName(name);
    await this.store.set(id, { ...existing, name });
    return { id, name };
  }

  async remove(id, sessions = {}) {
    if (!ID.test(String(id)) || !this.store.get(id)) throw new Error("Compte Codex introuvable.");
    if (Object.values(sessions || {}).some((session) => session?.codexAccountId === id)) throw new Error("Compte utilisé par un agent : change d'abord son compte.");
    // Dossier gardé sur le disque (identifiants compris), comme pour les comptes Claude.
    await this.store.remove(id);
  }

  // Lie chaque entrée de ~/.codex absente du compte ; ne remplace jamais un fichier du compte.
  async prepare(id) {
    const home = this.homeFor(id);
    const stat = await fs.lstat(home);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Répertoire du compte Codex invalide.");
    await fs.mkdir(this.sharedHome, { recursive: true, mode: 0o700 });
    await fs.mkdir(path.join(this.sharedHome, "sessions"), { recursive: true, mode: 0o700 });
    for (const name of await fs.readdir(this.sharedHome)) {
      if (PRIVATE.has(name)) continue;
      try { await fs.symlink(path.join(this.sharedHome, name), path.join(home, name)); }
      catch (error) { if (error.code !== "EEXIST") throw error; }
    }
  }

  environment(id) { return { ...process.env, CODEX_HOME: this.homeFor(id) }; }

  loginCommand(id) { return `CODEX_HOME=${quote(this.homeFor(id))} codex login --device-auth`; }

  async inspect(id) {
    const home = this.homeFor(id);
    if (!await fs.stat(path.join(home, "auth.json")).then((stat) => stat.size > 2, () => false)) return { connected: false, method: null };
    const binary = await this.binary();
    if (!binary) return { connected: false, method: null };
    const text = await this.run(binary, ["login", "status"], { timeout: 20_000, env: this.environment(id), maxBuffer: 256 * 1024 })
      .then(({ stdout, stderr }) => `${stdout}\n${stderr}`, (error) => `${error.stdout || ""}\n${error.stderr || ""}`);
    const state = parseCodexLoginStatus(text);
    const plan = state.connected ? await readCodexHomePlan(home).catch(() => null) : null;
    return plan ? { ...state, plan } : state;
  }
}
