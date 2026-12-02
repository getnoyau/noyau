// SPDX-License-Identifier: AGPL-3.0-only
// Détection, connexion, installation et modèles des moteurs génériques du registre.
// Vérifications passives : --version, fichiers de connexion, variables (noms seulement) ; jamais de session ouverte.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ENGINE_REGISTRY, GENERIC_ENGINES, engineEntry, parseModelList, publicEngine } from "./engine-registry.js";
import { compareVersions, parseVersion } from "./engine-updates.js";
import { registryPlan } from "./subscription-plan.js";
import platform from "./platform/index.js";

const execFileAsync = promisify(execFile);
const CHECK_MS = 20 * 60 * 1000;
const MODELS_MS = 30 * 60 * 1000;
const INSTALL_TIMEOUT_MS = 6 * 60 * 1000;

async function executable(file) {
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile()) return false;
    await fs.access(file, fs.constants.X_OK);
    return true;
  } catch { return false; }
}

const fileExists = (file) => fs.stat(file).then((stat) => stat.isFile() && stat.size > 2, () => false);

export class EngineProviders {
  constructor({ registry = ENGINE_REGISTRY, home = os.homedir(), env = process.env, run = execFileAsync, fetchLatest = null, now = Date.now, platformName = platform.name, manualPlan = () => null } = {}) {
    this.platformName = platformName;
    this.manualPlan = manualPlan;
    this.registry = registry.filter((engine) => !engine.builtin);
    this.home = home;
    this.env = env;
    this.run = run;
    this.now = now;
    this.fetchLatest = fetchLatest || (async (name) => {
      const response = await fetch(`https://registry.npmjs.org/${name}/latest`, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(`registre npm ${response.status}`);
      return (await response.json()).version || null;
    });
    this.state = new Map(this.registry.map((engine) => [engine.id, { installed: engine.custom ? true : null, binary: null, version: null, latest: null, auth: { state: "unknown", via: null }, installing: false, error: null, checkedAt: null }]));
    this.modelCache = new Map();
  }

  entry(id) { return this.registry.find((engine) => engine.id === id) || null; }

  searchPath(engine) {
    const dirs = [
      ...String(this.env.PATH || "").split(path.delimiter),
      path.dirname(process.execPath),
      path.join(this.home, ".local", "bin"),
      ...(engine.searchDirs || []).map((dir) => path.join(this.home, dir)),
    ].filter(Boolean);
    return [...new Set(dirs)];
  }

  environment(binary = null, id = null) {
    const extra = [binary && path.dirname(binary), path.dirname(process.execPath), path.join(this.home, ".local", "bin")].filter(Boolean);
    return { ...this.env, ...(id ? this.extraEnvironment?.(id) || {} : {}), PATH: [...extra, this.env.PATH].filter(Boolean).join(path.delimiter) };
  }

  // Premier exécutable qui répond vraiment à --version : un relais (VS Code /usr/bin/copilot) qui ne fait que proposer l'installation ne compte pas.
  async detect(engine) {
    if (engine.custom) return { binary: null, version: null };
    for (const name of engine.binaries || []) {
      for (const dir of this.searchPath(engine)) {
        const file = path.join(dir, name);
        if (!(await executable(file))) continue;
        const output = await this.run(file, ["--version"], { timeout: 15000, env: this.environment(file) }).then(({ stdout, stderr }) => `${stdout}\n${stderr}`, () => "");
        const version = parseVersion(output);
        if (version) return { binary: file, version };
      }
    }
    return { binary: null, version: null };
  }

  // Connection state, plus the plan badge when the registry declares where to read it (subscription-plan.js).
  async authState(engine, binary) {
    const { statusText, ...state } = await this.loginState(engine, binary);
    if (state.state !== "connected" || !engine.plan) return state;
    const plan = await registryPlan(engine, { home: this.home, statusText }).catch(() => null);
    return plan ? { ...state, plan } : state;
  }

  async loginState(engine, binary) {
    const login = engine.login || {};
    const variable = (login.env || []).find((name) => Boolean(this.env[name]));
    if (variable) return { state: "connected", via: `variable ${variable}` };
    for (const file of login.files || []) {
      if (await fileExists(path.join(this.home, file))) return { state: "connected", via: `~/${file}` };
    }
    if (binary && login.status) {
      const text = await this.run(binary, login.status.args, { timeout: 20000, env: this.environment(binary), maxBuffer: 1024 * 1024 })
        .then(({ stdout, stderr }) => `${stdout}\n${stderr}`, (error) => `${error.stdout || ""}\n${error.stderr || ""}`);
      if (login.status.disconnected?.test(text)) return { state: "disconnected", via: null };
      if (login.status.connected?.test(text)) return { state: "connected", via: `${path.basename(binary)} ${login.status.args.join(" ")}`, statusText: text };
    }
    return { state: binary && (login.files?.length || login.status) ? "disconnected" : "unknown", via: null };
  }

  async check(id) {
    const engine = this.entry(id);
    const state = this.state.get(id);
    if (!engine || !state) return null;
    try {
      if (engine.custom) {
        Object.assign(state, { installed: true, error: null });
      } else {
        const { binary, version } = await this.detect(engine);
        Object.assign(state, { installed: Boolean(binary), binary, version, auth: binary ? await this.authState(engine, binary) : { state: "unknown", via: null }, error: null });
        if (engine.install?.npm || engine.update?.npm) state.latest = await this.fetchLatest(engine.update?.npm || engine.install.npm).catch(() => state.latest);
      }
    } catch (error) {
      state.error = error.message;
    }
    state.checkedAt = new Date(this.now()).toISOString();
    return this.view(id);
  }

  // Au démarrage, avant la reprise des agents : binaires seulement, sans réseau ni connexion.
  async detectInstalled() {
    await Promise.all(this.registry.filter((engine) => !engine.custom).map(async (engine) => {
      const state = this.state.get(engine.id);
      const { binary, version } = await this.detect(engine).catch(() => ({ binary: null, version: null }));
      Object.assign(state, { installed: Boolean(binary), binary, version });
    }));
  }

  async checkAll() { await Promise.all(this.registry.map((engine) => this.check(engine.id))); return this.list(); }

  start() {
    void this.checkAll();
    this.timer = setInterval(() => void this.checkAll(), CHECK_MS);
    this.timer.unref?.();
  }

  stop() { clearInterval(this.timer); }

  view(id) {
    const engine = this.entry(id);
    const state = this.state.get(id);
    if (!engine || !state) return null;
    const available = Boolean(state.version && state.latest && compareVersions(state.latest, state.version) > 0);
    const manual = this.platformName === "win32" && !engine.custom && Boolean(engine.install?.script);
    return { ...publicEngine(engine), ...(manual ? { installable: false, installLabel: "Installation manuelle sous Windows : utilise WSL ou la documentation de l'éditeur." } : {}), installed: state.installed, binary: state.binary, version: state.version, latest: state.latest, available, auth: this.withManualPlan(id, state.auth), installing: state.installing, error: state.error, checkedAt: state.checkedAt, updatable: !manual && Boolean(engine.update || engine.install) };
  }

  list() { return this.registry.map((engine) => this.view(engine.id)); }

  // The plan picked by hand for the machine's own login fills the badge when the engine does not tell it.
  withManualPlan(id, auth) {
    if (auth?.state !== "connected" || auth.plan) return auth;
    const plan = this.manualPlan(id);
    return plan ? { ...auth, plan } : auth;
  }

  binary(id) { return this.state.get(id)?.binary || null; }

  installed(id) {
    const state = this.state.get(id);
    return state ? state.installed : null;
  }

  // Les commandes viennent du registre, jamais de la requête : aucun texte utilisateur n'atteint le shell.
  installCommand(engine, state) {
    const step = state.installed && engine.update ? engine.update : engine.install;
    if (!step) return null;
    const windows = this.platformName === "win32";
    // npm.cmd ne se lance que par le shell sous Windows ; les arguments viennent du registre.
    const npm = path.join(path.dirname(process.execPath), windows ? "npm.cmd" : "npm");
    if (step.npm) return [npm, ["install", "-g", ...(engine.install?.npmArgs || []), `${step.npm}@latest`], windows ? { shell: true } : {}];
    // Scripts « curl | bash » : Linux, macOS et WSL seulement.
    if (step.script) return windows ? null : ["sh", ["-c", step.script]];
    if (step.args && state.binary) return [state.binary, step.args];
    return null;
  }

  async install(id) {
    const engine = this.entry(id);
    const state = this.state.get(id);
    if (!engine || !state || engine.custom) throw new Error("Moteur inconnu.");
    if (state.installing) throw new Error("Installation déjà en cours.");
    const command = this.installCommand(engine, state);
    if (!command) throw new Error(`${engine.label} : installation manuelle uniquement.`);
    state.installing = true;
    state.error = null;
    const before = state.version;
    try {
      await this.run(command[0], command[1], { ...(command[2] || {}), timeout: INSTALL_TIMEOUT_MS, env: this.environment(state.binary), maxBuffer: 8 * 1024 * 1024, cwd: this.home });
      this.modelCache.delete(id);
      await this.check(id);
      if (!state.installed) throw new Error("installation terminée mais binaire introuvable dans le PATH");
      return { ...this.view(id), changed: before !== state.version };
    } catch (error) {
      state.error = String(error.stderr || error.message).trim().slice(-500);
      throw new Error(`Installation de ${engine.label} impossible : ${state.error}`);
    } finally {
      state.installing = false;
    }
  }

  // Liste des modèles : statique, ou lue dans la CLI quand elle sait la donner sans ouvrir de connexion.
  async models(id) {
    const engine = this.entry(id);
    if (!engine?.models) return [];
    if (engine.models.static) return engine.models.static.map((model) => ({ id: model, label: model, efforts: [], defaultEffort: null }));
    const cached = this.modelCache.get(id);
    if (cached && this.now() - cached.at < MODELS_MS) return cached.models;
    const state = this.state.get(id);
    if (!state?.binary || (engine.models.requiresLogin && state.auth.state !== "connected")) return cached?.models || [];
    const text = await this.run(state.binary, engine.models.args, { timeout: 30000, env: this.environment(state.binary, engine.id), maxBuffer: 4 * 1024 * 1024, cwd: this.home })
      .then(({ stdout, stderr }) => `${stdout}\n${stderr}`, () => "");
    const models = parseModelList(text, engine.models.parse);
    if (models.length) this.modelCache.set(id, { at: this.now(), models });
    return models.length ? models : cached?.models || [];
  }

  async options(id) {
    const models = await this.models(id);
    const fallback = models.find((model) => model.isDefault);
    return { models, defaults: { label: fallback?.label || null, effort: null } };
  }
}

export { GENERIC_ENGINES, engineEntry };
