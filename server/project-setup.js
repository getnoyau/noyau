// SPDX-License-Identifier: AGPL-3.0-only
// Branche noyau.json sur Noyau : réglages effectifs d'un projet, dossiers séparés des agents, scripts, pull automatique.
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { projectExecFile } from "./project-exec.js";
import { promisify } from "node:util";
import { approvalItems, approvalState, commandHash, expandHome, normalizeOverrides, readConfigFile, resolveConfig, starterConfig, CONFIG_FILES } from "./project-config.js";
import { createProjectWorktree, discoverRepositories, repoTop, MAX_AUTO_SELECTED } from "./project-worktrees.js";
import { reasonText } from "./auto-pull.js";

// Project folders are agent-writable: their git config and hooks run as the agent user when isolation is on.
const execFileAsync = projectExecFile;
const DEFAULTS_KEY = "projectDefaults";
export const projectScope = (projectId) => `project:${projectId}`;

async function linkedWorktree(dir, run = execFileAsync) {
  const read = (args) => run("git", args, { cwd: dir, timeout: 5000 }).then(({ stdout }) => path.resolve(dir, String(stdout).trim()), () => null);
  const [gitDir, common] = await Promise.all([read(["rev-parse", "--git-dir"]), read(["rev-parse", "--git-common-dir"])]);
  return Boolean(gitDir && common && gitDir !== common);
}

export class ProjectSetupService {
  // pathAllowed(projectId, dir): may this project's owner point worktrees or external repos there (a member: only its own folders).
  constructor({ projects, featureStore, scripts, autoPull = null, run = execFileAsync, pathAllowed = () => true } = {}) {
    Object.assign(this, { projects, featureStore, scripts, autoPull, run, pathAllowed });
  }

  // Outside its owner's folders, git and the worktree scripts would run on the host, out of a member's sandbox.
  assertPaths(projectId, setup = {}) {
    if (!projectId) return;
    const dirs = [setup.fields?.location, ...(setup.externalRepositories || [])].filter(Boolean).map((value) => path.resolve(expandHome(value)));
    if (dirs.some((dir) => !this.pathAllowed(projectId, dir))) throw Object.assign(new Error("Dossier séparé et dépôts externes : seulement dans les dossiers de tes projets."), { statusCode: 403 });
  }

  // Use-time twin of assertPaths: stored values outside the owner's folders fall back to the safe default instead of failing.
  safeConfig(projectId, config) {
    if (!projectId) return config;
    const allowed = (value) => this.pathAllowed(projectId, path.resolve(expandHome(value)));
    return {
      ...config,
      location: config.location && !allowed(config.location) ? null : config.location,
      externalRepositories: (config.externalRepositories || []).filter(allowed),
    };
  }

  serverDefaults() { return this.featureStore?.get(DEFAULTS_KEY) || { fields: {} }; }

  /** Folders this project's commands may write besides its own: its worktree location and extra repositories (machine settings only). */
  commandFolders(projectId) {
    const project = this.projects.get(projectId);
    if (!project) return [];
    const config = this.safeConfig(projectId, resolveConfig({ server: this.serverDefaults(), project: project.setup || {} }));
    return [config.location, ...config.externalRepositories].filter(Boolean).map((value) => path.resolve(expandHome(value)));
  }

  async setServerDefaults(body) {
    const { value, errors } = normalizeOverrides(body || {}, { project: false });
    if (errors.length) throw Object.assign(new Error(errors.join(" ")), { statusCode: 400 });
    await this.featureStore.set(DEFAULTS_KEY, value);
    return value;
  }

  /** Contexte d'un projet, ou d'un dossier hors projet (noyau.json du dépôt + réglages serveur). */
  async load({ projectId = null, cwd = null } = {}) {
    const project = projectId ? this.projects.get(projectId) : null;
    const root = project?.rootPath || (cwd ? await repoTop(cwd, this.run) : null) || cwd || null;
    const file = await readConfigFile(root);
    const setup = project?.setup || {};
    const config = resolveConfig({ file: file.config, server: this.serverDefaults(), project: setup });
    return { project, projectId, root, file, setup, config, approvals: setup.approvals || {} };
  }

  async defaultWorktree({ projectId, cwd }) {
    return (await this.load({ projectId, cwd }).catch(() => null))?.config.defaultWorktree === true;
  }

  /**
   * Dossier séparé d'un agent, puis ses scripts runOnWorktreeCreate (les synchrones sont attendus).
   * Les scripts tournent sous une portée provisoire, rattachée à l'agent par adopt().
   */
  async createWorktree({ projectId = null, cwd, name, prompt = "", repositories = null, branch = null }) {
    const context = await this.load({ projectId, cwd });
    const isolated = await createProjectWorktree({
      root: context.root || cwd, cwd, name, prompt, branch, config: this.safeConfig(projectId, context.config), approvals: context.approvals,
      repositories, projectName: context.project?.name || "", run: this.run,
      locationAllowed: (dir) => !projectId || this.pathAllowed(projectId, dir),
    });
    const scope = `wt:${isolated.path}`;
    const vars = { branch: isolated.branch, worktree: isolated.path, project: context.project?.name || "" };
    const scriptCwd = isolated.repositories.length === 1 ? isolated.repositories[0].path : isolated.path;
    const ran = await this.scripts.onWorktreeCreated({ scope, cwd: scriptCwd, scripts: context.config.scripts, approvals: context.approvals, vars });
    return {
      ...isolated,
      scope,
      scripts: {
        ran: ran.ran.map((item) => ({ id: item.id, name: item.name, state: item.state })),
        skipped: ran.skipped,
        failed: ran.failed ? { id: ran.failed.id, name: ran.failed.name, exitCode: ran.failed.exitCode, log: ran.failed.log.slice(-1500) } : null,
      },
    };
  }

  adopt(scope, sessionId) { if (scope) this.scripts.rekey(scope, sessionId); }

  /** Fin de tour : stopOnSettle et runOnSettle de la config du projet de l'agent. */
  async onSettle(sessionId, metadata) {
    if (!metadata?.cwd) return null;
    const context = await this.load({ projectId: metadata.projectId || null, cwd: metadata.cwd });
    const scripts = context.config.scripts.filter((script) => script.runOnSettle || script.stopOnSettle);
    if (!scripts.length) return null;
    const isWorktree = Boolean(metadata.worktree?.path) || await linkedWorktree(metadata.cwd, this.run);
    return this.scripts.onSettle({
      scope: sessionId, cwd: metadata.cwd, scripts, approvals: context.approvals, isWorktree,
      vars: { branch: metadata.worktree?.branch || "", worktree: metadata.worktree?.path || metadata.cwd, project: context.project?.name || "" },
    });
  }

  async repositories(context) {
    if (!context.root) return [];
    const list = await discoverRepositories(context.root, {
      ignore: context.config.ignoreRepositories, include: context.config.includeRepositories, external: context.config.externalRepositories, run: this.run,
    }).catch(() => []);
    return list.map((repo) => ({ ...repo, selected: list.length <= MAX_AUTO_SELECTED }));
  }

  /** Vue complète pour l'écran de réglages. */
  async view(projectId) {
    const context = await this.load({ projectId });
    const repositories = await this.repositories(context);
    const pull = this.autoPull?.status(projectId) || null;
    let starter = null;
    if (!context.file.name && context.root) {
      const pkg = await fs.readFile(path.join(context.root, "package.json"), "utf8").then(JSON.parse, () => null);
      starter = starterConfig({ packageJson: pkg });
    }
    return {
      root: context.root,
      file: { name: context.file.name, errors: context.file.errors, candidates: CONFIG_FILES },
      effective: context.config,
      overrides: { fields: context.setup.fields || {}, scripts: context.setup.scripts || [], externalRepositories: context.setup.externalRepositories || [] },
      serverDefaults: this.serverDefaults().fields || {},
      approvals: approvalState(context.config, context.approvals),
      repositories,
      runs: this.scripts.list(projectScope(projectId)),
      autoPull: pull ? { ...pull, results: pull.results.map((item) => ({ ...item, reasonText: item.reason ? reasonText(item.reason) : null })) } : null,
      starter,
    };
  }

  async saveOverrides(projectId, body) {
    const project = this.projects.get(projectId);
    const { value, errors } = normalizeOverrides(body || {}, { project: true });
    if (errors.length) throw Object.assign(new Error(errors.join(" ")), { statusCode: 400 });
    this.assertPaths(projectId, value);
    await this.projects.set(projectId, { ...project, setup: { ...value, approvals: project.setup?.approvals || {} }, updatedAt: new Date().toISOString() });
    return this.view(projectId);
  }

  // command : la commande que la personne a lue. Si le fichier a changé entre-temps, l'approbation est refusée.
  async approve(projectId, key, command, approved = true) {
    const context = await this.load({ projectId });
    const item = approvalItems(context.config).find((entry) => entry.key === key);
    if (approved && (!item || item.command !== command)) throw Object.assign(new Error("La commande a changé depuis l'affichage : relis-la avant d'approuver."), { statusCode: 409 });
    const approvals = { ...(context.setup.approvals || {}) };
    if (approved) approvals[key] = commandHash(command); else delete approvals[key];
    await this.projects.set(projectId, { ...context.project, setup: { ...context.setup, approvals } });
    return this.view(projectId);
  }

  async writeStarter(projectId) {
    const context = await this.load({ projectId });
    if (!context.root) throw Object.assign(new Error("Ce projet n'a pas de dossier."), { statusCode: 400 });
    if (context.file.name) throw Object.assign(new Error(`${context.file.name} existe déjà.`), { statusCode: 409 });
    const view = await this.view(projectId);
    await fs.writeFile(path.join(context.root, "noyau.json"), `${JSON.stringify(view.starter, null, 2)}\n`, { flag: "wx" });
    return this.view(projectId);
  }

  scriptById(context, id) {
    const script = context.config.scripts.find((item) => item.id === id);
    if (!script) throw Object.assign(new Error("Script introuvable dans noyau.json ni dans les réglages du projet."), { statusCode: 404 });
    return script;
  }

  /** Lancement manuel : dans le dossier du projet, ou dans celui d'un agent (session). */
  async runScript(projectId, id, session = null) {
    const context = await this.load({ projectId, cwd: session?.cwd });
    const script = this.scriptById(context, id);
    const cwd = session?.cwd || context.root;
    if (!cwd) throw Object.assign(new Error("Aucun dossier où lancer ce script."), { statusCode: 400 });
    return this.scripts.start({ scope: session ? session.id : projectScope(projectId), script, cwd, trigger: "manual", vars: { branch: session?.worktree?.branch || "", worktree: cwd, project: context.project?.name || "" } });
  }

  stopScript(projectId, id, sessionId = null) { return this.scripts.stop(sessionId || projectScope(projectId), id); }

  /** Scripts des projets visibles, pour la palette de commandes et les raccourcis. */
  async catalog(projectIds) {
    const out = [];
    for (const id of projectIds) {
      const context = await this.load({ projectId: id }).catch(() => null);
      if (!context?.root || !context.config.scripts.length) continue;
      out.push({ projectId: id, projectName: context.project?.name || id, scripts: context.config.scripts.map(({ id: scriptId, name, icon, shortcut, previewUrl, autoOpenPreview }) => ({ id: scriptId, name, icon, shortcut, hasPreview: Boolean(previewUrl), autoOpenPreview: Boolean(previewUrl && autoOpenPreview) })) });
    }
    return out;
  }

  /** Projets où le pull automatique est actif, avec leurs dépôts principaux. */
  async autoPullTargets() {
    const out = [];
    for (const [id, project] of Object.entries(this.projects.all() || {})) {
      if (!project?.rootPath) continue;
      const context = await this.load({ projectId: id }).catch(() => null);
      if (!context?.config.autoPull) continue;
      const repos = await this.repositories(context);
      out.push({ id, repositories: repos.map((repo) => repo.path) });
    }
    return out;
  }

  async pullNow(projectId) {
    const context = await this.load({ projectId });
    const repos = await this.repositories(context);
    return this.autoPull.pullProject(projectId, repos.map((repo) => repo.path));
  }
}

/**
 * Routes. canView / canEdit(request, projectId), isPrimary(request), session(request, id) → métadonnées d'agent visibles.
 * Les approbations exigent une personne : le jeton maître (celui des agents) est refusé.
 */
export function registerProjectSetupRoutes(app, { setup, canView, canEdit, isPrimary, session, visibleProjects = () => [] }) {
  // A project the caller sees but may not change answers 403; an unseen one stays 404.
  const viewable = (request, response, next) => (canView(request, request.params.id) ? next() : response.status(404).json({ error: "Projet introuvable." }));
  const editable = (request, response, next) => (canEdit(request, request.params.id) ? next()
    : canView(request, request.params.id) ? response.status(403).json({ error: "Ce projet est partagé avec toi en lecture seule." })
      : response.status(404).json({ error: "Projet introuvable." }));
  const human = (request, response, next) => (request.masterAuthenticated || request.agentSessionId
    ? response.status(403).json({ error: "Approbation réservée à une personne connectée : un agent ne peut pas approuver un script." })
    : next());
  const wrap = (handler) => async (request, response, next) => { try { response.json(await handler(request)); } catch (error) { if (error.statusCode) response.status(error.statusCode).json({ error: error.message }); else next(error); } };

  app.get("/api/projects/:id/setup", viewable, wrap((request) => setup.view(request.params.id)));
  app.put("/api/projects/:id/setup", editable, wrap((request) => setup.saveOverrides(request.params.id, request.body)));
  app.post("/api/projects/:id/setup/approve", editable, human, wrap((request) => setup.approve(request.params.id, String(request.body?.key || ""), String(request.body?.command || ""), request.body?.approved !== false)));
  app.post("/api/projects/:id/setup/init", editable, human, wrap((request) => setup.writeStarter(request.params.id)));
  app.post("/api/projects/:id/pull", editable, wrap((request) => setup.pullNow(request.params.id)));
  app.get("/api/projects/:id/scripts", viewable, wrap((request) => {
    const sessionId = typeof request.query.sessionId === "string" ? request.query.sessionId : null;
    if (sessionId) session(request, sessionId);
    return { runs: setup.scripts.list(sessionId || projectScope(request.params.id)) };
  }));
  // Lancer un script du projet (déploiement…) est une écriture : pas en lecture seule.
  app.post("/api/projects/:id/scripts/:scriptId/run", editable, wrap((request) => {
    const sessionId = request.body?.sessionId || null;
    return setup.runScript(request.params.id, request.params.scriptId, sessionId ? { id: sessionId, ...session(request, sessionId) } : null);
  }));
  app.post("/api/projects/:id/scripts/:scriptId/stop", editable, wrap((request) => {
    const sessionId = request.body?.sessionId || null;
    if (sessionId) session(request, sessionId);
    return setup.stopScript(request.params.id, request.params.scriptId, sessionId) || { state: "absent" };
  }));
  app.get("/api/project-scripts", wrap(async (request) => ({ projects: await setup.catalog(visibleProjects(request)) })));
  app.get("/api/project-defaults", wrap(() => ({ fields: setup.serverDefaults().fields || {} })));
  app.put("/api/project-defaults", (request, response, next) => (isPrimary(request) ? next() : response.status(403).json({ error: "Réservé au profil principal." })),
    wrap((request) => setup.setServerDefaults(request.body)));
}
