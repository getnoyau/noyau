// SPDX-License-Identifier: AGPL-3.0-only
// Extra accounts for engines other than Claude and Codex (Gemini CLI, Antigravity, OpenCode…): one private
// directory per account, handed to the CLI through the environment variable it really honours (ACCOUNT_SPECS).
// Each account belongs to the profile that added it; Noyau never reads, copies or shows the credentials.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { planBadge } from "./subscription-plan.js";

const ID = /^(?<engine>[a-z][a-z0-9-]{1,30})-(?<hex>[a-f0-9]{24})$/;

// Plans a person can pick when the engine does not tell it. Detected plans always win.
export const GOOGLE_PLANS = [["free", "Gratuit"], ["google_ai_pro", "Google AI Pro"], ["google_ai_ultra", "Google AI Ultra"], ["standard", "Workspace / Code Assist Standard"], ["enterprise", "Enterprise"]];
export const GENERIC_PLANS = [["free", "Gratuit"], ["pro", "Pro"], ["pro_plus", "Pro+"], ["business", "Business"], ["enterprise", "Enterprise"]];

/**
 * Per engine, only what was checked against the CLI itself (docs/audits/comptes-multi-moteurs.md):
 * - env(dir): variables that move the CLI's sign-in into the account directory;
 * - mirror: the account directory stands for `base` (relative to the owner's home, mounted at `into`); every entry
 *   is a link to the shared one except `private` paths, so history and settings stay common and only sign-in differs;
 * - credentials: files the CLI writes once signed in (existence only, never read);
 * - login: arguments of its sign-in command; quota: true when Noyau can read it per account.
 */
export const ACCOUNT_SPECS = {
  // GEMINI_CLI_HOME (v0.25+) replaces the home and appends .gemini; the encrypted store would share one keychain entry.
  gemini: {
    env: (dir) => ({ GEMINI_CLI_HOME: dir, GEMINI_FORCE_ENCRYPTED_FILE_STORAGE: "false" }),
    mirror: { base: ".gemini", into: ".gemini", private: ["oauth_creds.json", "google_accounts.json", "gemini-credentials.json"] },
    credentials: [".gemini/oauth_creds.json"],
    login: [],
  },
  // agy has no home variable of its own: HOME moves it. The keyring entry is the same for every HOME, so file storage is forced.
  antigravity: {
    env: (dir) => ({ HOME: dir, AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "true" }),
    mirror: { base: "", into: "", private: [".gemini/antigravity-cli/antigravity-oauth-token"] },
    credentials: [".gemini/antigravity-cli/antigravity-oauth-token"],
    login: [],
    quota: true,
  },
  // OpenCode (v1.19) keeps auth.json under XDG_DATA_HOME/opencode; OPENCODE_CONFIG_DIR does not move it.
  opencode: {
    env: (dir) => ({ XDG_DATA_HOME: path.join(dir, "data") }),
    mirror: { base: ".local/share", into: "data", private: ["opencode/auth.json"] },
    credentials: ["data/opencode/auth.json"],
    login: ["auth", "login"],
  },
  // Cursor: auth.json follows XDG_CONFIG_HOME, but tokens go to a fixed keyring entry unless the file store is forced.
  cursor: {
    env: (dir) => ({ XDG_CONFIG_HOME: path.join(dir, "config"), AGENT_CLI_CREDENTIAL_STORE: "file" }),
    mirror: { base: ".config", into: "config", private: ["cursor/auth.json"] },
    credentials: ["config/cursor/auth.json"],
    login: ["login"],
  },
  // Grok: GROK_HOME replaces ~/.grok (auth.json and its lock included).
  grok: {
    env: (dir) => ({ GROK_HOME: dir }),
    mirror: { base: ".grok", into: "", private: ["auth.json", "auth.json.lock"] },
    credentials: ["auth.json"],
    login: ["login"],
  },
  // Pi: PI_CODING_AGENT_DIR replaces ~/.pi/agent (settings, auth.json, sessions).
  pi: {
    env: (dir) => ({ PI_CODING_AGENT_DIR: dir }),
    mirror: { base: ".pi/agent", into: "", private: ["auth.json"] },
    credentials: ["auth.json"],
    login: [],
  },
};

// Variables that carry an account directory: the sandbox mounts them writable (under the account roots only).
export const ACCOUNT_DIR_ENV = [...new Set(Object.values(ACCOUNT_SPECS).flatMap((spec) => Object.entries(spec.env("/")).filter(([, value]) => String(value).startsWith("/")).map(([key]) => key)))];

// Links every entry of `source` into `target` except the private ones; descends into a private path's parents.
// Links point at `linkBase`, the shared folder itself.
async function mirrorTree(source, target, linkBase, privatePaths) {
  await fs.mkdir(target, { recursive: true, mode: 0o700 });
  const stat = await fs.lstat(target);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Répertoire du compte invalide.");
  const heads = new Map();
  for (const item of privatePaths) {
    const [head, ...rest] = item.split("/");
    if (!heads.has(head)) heads.set(head, []);
    if (rest.length) heads.get(head).push(rest.join("/"));
  }
  const names = await fs.readdir(source).catch(() => []);
  for (const name of new Set([...names, ...heads.keys()])) {
    const inner = heads.get(name);
    if (inner?.length) { await mirrorTree(path.join(source, name), path.join(target, name), path.join(linkBase, name), inner); continue; }
    if (inner || !names.includes(name)) continue;
    // Never replace what the CLI wrote in the account; an existing link is kept as is.
    if (await fs.lstat(path.join(target, name)).then(() => true, () => false)) continue;
    await fs.symlink(path.join(linkBase, name), path.join(target, name)).catch(() => {});
  }
}

// Manual plan choices per engine; engines not listed get GENERIC_PLANS.
export const PLAN_CHOICES = {
  claude: [["free", "Free"], ["pro", "Pro"], ["max_5x", "Max 5x"], ["max_20x", "Max 20x"], ["team", "Team"], ["enterprise", "Enterprise"]],
  codex: [["free", "Free"], ["plus", "Plus"], ["pro", "Pro"], ["team", "Team"], ["business", "Business"], ["enterprise", "Enterprise"]],
  gemini: GOOGLE_PLANS,
  antigravity: GOOGLE_PLANS,
};
export const planChoices = (engine) => (PLAN_CHOICES[engine] || GENERIC_PLANS).map(([id, label]) => ({ id, label }));

export const accountEngines = () => Object.keys(ACCOUNT_SPECS);
export const supportsAccounts = (engine) => Object.hasOwn(ACCOUNT_SPECS, String(engine || ""));
export const engineOfAccount = (id) => String(id || "").match(ID)?.groups.engine || null;

// Manual plan of an account (or of the machine's own account): { id, label, manual: true } or null.
export function manualPlan(engine, id) {
  if (!id) return null;
  const choice = (PLAN_CHOICES[engine] || GENERIC_PLANS).find(([key]) => key === id);
  return choice ? { ...planBadge(choice[0], choice[1]), manual: true } : null;
}
export const validManualPlan = (engine, id) => id === null || id === "" || Boolean(manualPlan(engine, id));
// Detected plan wins; the manual one only fills the gap.
export const effectivePlan = (detected, engine, manual) => detected || manualPlan(engine, manual);

export class EngineAccounts {
  // homeOf(profileId): the home whose folders the owner's accounts share, or null to keep them fully private.
  constructor({ store, root = path.join(os.homedir(), ".local", "share", "noyau", "engine-accounts"), specs = ACCOUNT_SPECS, homeOf = () => os.homedir(), hostHome = os.homedir(), primaryProfileId = null } = {}) {
    Object.assign(this, { store, root: path.resolve(root), specs, homeOf, hostHome, primaryProfileId });
  }

  spec(engine) {
    const spec = this.specs[engine];
    if (!spec) throw Object.assign(new Error("Ce moteur ne gère pas plusieurs comptes."), { statusCode: 400 });
    return spec;
  }

  directory(id) {
    const engine = engineOfAccount(id);
    if (!engine || !this.specs[engine]) throw Object.assign(new Error("Compte introuvable."), { statusCode: 404 });
    return path.join(this.root, id);
  }

  get(id) {
    const entry = ID.test(String(id || "")) ? this.store.get(id) : null;
    return entry && typeof entry.name === "string" && this.specs[entry.engine] && engineOfAccount(id) === entry.engine ? { id, ...entry } : null;
  }

  // Accounts of one profile (and engine). Accounts added before ownership existed belong to the primary profile.
  list({ profileId = null, engine = null, primaryProfileId = null } = {}) {
    return Object.keys(this.store.all() || {}).map((id) => this.get(id)).filter(Boolean)
      .filter((account) => (!engine || account.engine === engine) && (!profileId || (account.profileId || primaryProfileId) === profileId))
      .map(({ id, engine: kind, name, profileId: owner, manualPlan: plan, createdAt }) => ({ id, engine: kind, name, profileId: owner || primaryProfileId, manualPlan: plan || null, createdAt: createdAt || null, enabled: this.isEnabled?.(kind, id) !== false }));
  }

  owned(id, profileId, primaryProfileId = null) {
    const account = this.get(id);
    return account && (account.profileId || primaryProfileId) === profileId ? account : null;
  }

  validName(name) {
    const value = String(name || "").trim();
    if (!value || value.length > 60 || /[\x00-\x1f\x7f]/.test(value)) throw Object.assign(new Error("Nom de compte invalide."), { statusCode: 400 });
    return value;
  }

  async add({ engine, name, profileId }) {
    this.spec(engine);
    name = this.validName(name);
    if (!profileId) throw new Error("Profil requis.");
    const id = `${engine}-${crypto.randomBytes(12).toString("hex")}`;
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    await fs.mkdir(this.directory(id), { mode: 0o700 });
    try { await this.store.set(id, { engine, name, profileId, createdAt: new Date().toISOString() }); }
    catch (error) { await fs.rm(this.directory(id), { recursive: true, force: true }).catch(() => {}); throw error; }
    return this.get(id);
  }

  async update(id, { name, manualPlan: plan } = {}) {
    const existing = this.get(id);
    if (!existing) throw Object.assign(new Error("Compte introuvable."), { statusCode: 404 });
    const next = { ...this.store.get(id) };
    if (name !== undefined) next.name = this.validName(name);
    if (plan !== undefined) {
      if (!validManualPlan(existing.engine, plan)) throw Object.assign(new Error("Offre inconnue pour ce moteur."), { statusCode: 400 });
      if (plan) next.manualPlan = plan; else delete next.manualPlan;
    }
    await this.store.set(id, next);
    return this.get(id);
  }

  // Credentials stay on disk, as for Claude and Codex accounts: adding the account back is a new directory.
  async remove(id, sessions = {}) {
    if (!this.get(id)) throw Object.assign(new Error("Compte introuvable."), { statusCode: 404 });
    if (Object.values(sessions || {}).some((session) => session?.engineAccountId === id)) throw Object.assign(new Error("Compte utilisé par un agent : change d'abord son compte."), { statusCode: 409 });
    await this.store.remove(id);
  }

  // Before each sign-in and launch: entries added since to the shared folders are linked in too.
  async prepare(id) {
    const dir = this.directory(id);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const stat = await fs.lstat(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Répertoire du compte invalide.");
    const account = this.get(id);
    const mirror = account && this.spec(account.engine).mirror;
    const home = mirror ? this.homeOf(account.profileId || this.primaryProfileId) : null;
    if (home) {
      await mirrorTree(path.join(home, mirror.base), path.join(dir, mirror.into), path.join(this.hostHome, mirror.base), mirror.private);
    }
    return dir;
  }

  // Variables for the agent's launch; null when the account is gone (the agent falls back to the machine's own login).
  environment(id) {
    const account = this.get(id);
    return account ? this.spec(account.engine).env(this.directory(id)) : null;
  }

  // Connected once the CLI wrote one of its credential files in the account directory (existence only).
  async connected(id) {
    const account = this.get(id);
    if (!account) return false;
    const dir = this.directory(id);
    for (const file of this.spec(account.engine).credentials) {
      if (await fs.stat(path.join(dir, file)).then((stat) => stat.isFile() && stat.size > 2, () => false)) return true;
    }
    return false;
  }
}
