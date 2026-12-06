// SPDX-License-Identifier: AGPL-3.0-only
// Additional Codex accounts: one CODEX_HOME per account, with its own auth.json.
// The rest (conversations, config.toml, state database, skills...) points to ~/.codex: a thread can resume from one account to another.
// Noyau never reads, copies or displays auth.json; sign-in is done with `codex login` in a terminal.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readCodexHomePlan } from "./subscription-plan.js";

const exec = promisify(execFile);
const ID = /^codex-[a-f0-9]{24}$/;
// Per account: credentials and their locks.
const PRIVATE = new Set(["auth.json", "auth.json.lock", "auth.lock"]);
const quote = (value) => `'${String(value).replace(/'/g, "'\\''")}'`;

export function parseCodexLoginStatus(text) {
  const value = String(text || "");
  if (/not logged in/i.test(value)) return { connected: false, method: null };
  const match = value.match(/logged in using (?:an? )?([\w -]+)/i);
  return match ? { connected: true, method: /api key/i.test(match[1]) ? "API key" : /chatgpt/i.test(match[1]) ? "ChatGPT" : match[1].trim() } : { connected: false, method: null };
}

export class CodexAccounts {
  constructor({ store, root = path.join(os.homedir(), ".local", "share", "noyau", "codex-accounts"), sharedHome = process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), binary = () => "codex", run = exec } = {}) {
    Object.assign(this, { store, root: path.resolve(root), sharedHome: path.resolve(sharedHome), binary, run });
  }

  directory(id) {
    if (!ID.test(String(id))) throw new Error("Codex account not found.");
    return path.join(this.root, id);
  }

  homeFor(id) {
    if (!id) return null;
    if (!this.store.get(id)) throw new Error("Codex account not found.");
    return this.directory(id);
  }

  list() {
    return Object.entries(this.store.all() || {}).filter(([id, entry]) => ID.test(id) && typeof entry?.name === "string").map(([id, entry]) => ({ id, name: entry.name, profileId: entry.profileId || null, enabled: this.isEnabled?.(id) !== false }));
  }

  validName(name) {
    const value = String(name || "").trim();
    if (!value || value.length > 60 || /[\x00-\x1f\x7f]/.test(value)) throw new Error("Invalid account name.");
    return value;
  }

  // profileId: the person who added it and decides whom to share it with (none = the primary profile).
  async add(name, profileId = null) {
    name = this.validName(name);
    const id = `codex-${crypto.randomBytes(12).toString("hex")}`;
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    await fs.mkdir(this.directory(id), { mode: 0o700 });
    try { await this.store.set(id, { name, ...(profileId ? { profileId } : {}), createdAt: new Date().toISOString() }); await this.prepare(id); }
    catch (error) { await this.store.remove(id).catch(() => {}); await fs.rm(this.directory(id), { recursive: true, force: true }).catch(() => {}); throw error; }
    return { id, name, profileId };
  }

  async rename(id, name) {
    const existing = this.store.get(id);
    if (!ID.test(String(id)) || !existing) throw new Error("Codex account not found.");
    name = this.validName(name);
    await this.store.set(id, { ...existing, name });
    return { id, name };
  }

  async remove(id, sessions = {}) {
    if (!ID.test(String(id)) || !this.store.get(id)) throw new Error("Codex account not found.");
    if (Object.values(sessions || {}).some((session) => session?.codexAccountId === id)) throw new Error("This account is used by an agent. Change that agent's account first.");
    // Folder kept on disk (credentials included), as for Claude accounts.
    await this.store.remove(id);
  }

  // Links each ~/.codex entry missing from the account; never replaces an account file.
  async prepare(id) {
    const home = this.homeFor(id);
    const stat = await fs.lstat(home);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Invalid Codex account directory.");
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
