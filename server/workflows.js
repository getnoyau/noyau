// SPDX-License-Identifier: AGPL-3.0-only
// Moteur de workflows scriptés durables avec points de contrôle (checkpoints), attentes humaines et pools de concurrence.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

class WorkflowSuspendError extends Error {
  constructor(reason = "waiting_human") {
    super(reason);
    this.name = "WorkflowSuspendError";
  }
}

export function defineWorkflow(name, optionsOrRun, maybeRun) {
  const hasOpts = typeof optionsOrRun === "object" && optionsOrRun !== null;
  const opts = hasOpts ? optionsOrRun : {};
  const run = hasOpts ? maybeRun : optionsOrRun;
  if (!name || typeof run !== "function") {
    throw new Error("defineWorkflow(name, [options], fn) requiert un nom et une fonction.");
  }
  return {
    name: String(name),
    version: Number(opts.version || 1),
    description: String(opts.description || ""),
    concurrency: Number(opts.concurrency || 0),
    run,
  };
}

export class WorkflowEngine {
  constructor({
    dataDir = path.join(os.homedir(), ".noyau", "data"),
    workflowsDir = process.env.NOYAU_WORKFLOWS_DIR || path.join(os.homedir(), ".noyau", "workflows"),
    runAgent = null,
  } = {}) {
    this.dataDir = path.resolve(dataDir);
    this.workflowsDir = path.resolve(workflowsDir);
    this.stateFile = path.join(this.dataDir, "workflows", "state.json");
    this.runAgent = runAgent;
    this.definitions = new Map();
    this.runs = new Map();
    this.store = {};
    this.pools = new Map();
    this.loaded = false;
  }

  async init() {
    await fs.mkdir(path.dirname(this.stateFile), { recursive: true });
    await fs.mkdir(this.workflowsDir, { recursive: true });
    await this.loadState();
    await this.reloadDefinitions();
    this.loaded = true;
    return this;
  }

  async loadState() {
    try {
      const raw = JSON.parse(await fs.readFile(this.stateFile, "utf8"));
      this.store = raw?.store && typeof raw.store === "object" ? raw.store : {};
      this.runs.clear();
      for (const run of raw?.runs || []) {
        if (run?.id) this.runs.set(run.id, run);
      }
    } catch {
      this.store = {};
      this.runs.clear();
    }
  }

  // Saves share one temp file: queue them so two runs never interleave a write and a rename.
  saveState() {
    const write = async () => {
      await fs.mkdir(path.dirname(this.stateFile), { recursive: true });
      const tmp = `${this.stateFile}.${process.pid}.tmp`;
      const payload = JSON.stringify({ store: this.store, runs: [...this.runs.values()].slice(-500) }, null, 2);
      await fs.writeFile(tmp, payload, "utf8");
      await fs.rename(tmp, this.stateFile);
    };
    const next = (this.saving || Promise.resolve()).then(write, write);
    this.saving = next.catch(() => {});
    return next;
  }

  async reloadDefinitions() {
    this.definitions.clear();
    let entries = [];
    try {
      entries = await fs.readdir(this.workflowsDir, { withFileTypes: true });
    } catch {
      return [];
    }
    for (const entry of entries) {
      if (!entry.isFile() || entry.name.startsWith(".") || !/\.(mjs|js)$/i.test(entry.name)) continue;
      const fullPath = path.join(this.workflowsDir, entry.name);
      try {
        const mod = await import(`${pathToFileURL(fullPath).href}?t=${Date.now()}`);
        const def = mod.default || mod.workflow;
        if (def && typeof def.run === "function" && def.name) {
          this.definitions.set(def.name, { ...def, file: entry.name });
        }
      } catch {
        // Ignorer un fichier invalide pour ne pas bloquer les autres workflows.
      }
    }
    return this.listDefinitions();
  }

  register(def) {
    if (!def?.name || typeof def.run !== "function") throw new Error("Définition de workflow invalide.");
    this.definitions.set(def.name, def);
    return def;
  }

  listDefinitions() {
    return [...this.definitions.values()].map(({ name, version, description, concurrency, file }) => ({
      name,
      version: version || 1,
      description: description || "",
      concurrency: concurrency || 0,
      file: file || null,
    }));
  }

  listRuns({ status, tag, subject } = {}) {
    return [...this.runs.values()]
      .filter((run) => (!status || run.status === status) && (!tag || run.tags?.includes(tag)) && (!subject || run.subject === subject))
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }

  getRun(id) {
    return this.runs.get(id) || null;
  }

  async acquirePool(poolName, limit = 1) {
    if (!limit || limit <= 0) return () => {};
    let state = this.pools.get(poolName);
    if (!state) {
      state = { active: 0, queue: [] };
      this.pools.set(poolName, state);
    }
    if (state.active >= limit) {
      await new Promise((resolve) => state.queue.push(resolve));
    }
    state.active += 1;
    return () => {
      state.active = Math.max(0, state.active - 1);
      const next = state.queue.shift();
      if (next) next();
    };
  }

  async start(name, { input = {}, key = null, subject = null } = {}) {
    if (!this.loaded) await this.init();
    const def = this.definitions.get(name);
    if (!def) throw Object.assign(new Error(`Workflow introuvable : ${name}`), { statusCode: 404 });
    if (key) {
      const existing = [...this.runs.values()].find((r) => r.workflow === name && r.key === key && r.status !== "cancelled");
      if (existing) return existing;
    }
    const now = new Date().toISOString();
    const run = {
      id: `wf_${crypto.randomUUID().slice(0, 12)}`,
      workflow: def.name,
      version: def.version || 1,
      key: key || null,
      subject: subject || null,
      title: def.name,
      tags: [],
      input,
      status: "queued",
      checkpoints: {},
      pendingAsk: null,
      result: null,
      error: null,
      createdAt: now,
      updatedAt: now,
    };
    this.runs.set(run.id, run);
    await this.saveState();
    void this.executeRun(run.id);
    return run;
  }

  async executeRun(runId) {
    const run = this.runs.get(runId);
    if (!run || ["completed", "cancelled"].includes(run.status)) return run;
    const def = this.definitions.get(run.workflow);
    if (!def) {
      run.status = "failed";
      run.error = `Définition introuvable : ${run.workflow}`;
      run.updatedAt = new Date().toISOString();
      await this.saveState();
      return run;
    }

    const releaseRoot = await this.acquirePool(`@workflow:${def.name}`, def.concurrency || 0);
    try {
      run.status = "running";
      run.error = null;
      run.updatedAt = new Date().toISOString();
      await this.saveState();

      const ctx = {
        runId: run.id,
        title: async (text) => {
          run.title = String(text || def.name);
          run.updatedAt = new Date().toISOString();
          await this.saveState();
        },
        tags: async (list) => {
          run.tags = [...new Set([...(run.tags || []), ...(Array.isArray(list) ? list : [list]).map(String)])];
          run.updatedAt = new Date().toISOString();
          await this.saveState();
        },
        subject: async (value) => {
          run.subject = value ? String(value) : null;
          run.updatedAt = new Date().toISOString();
          await this.saveState();
        },
        step: async (stepName, fn) => {
          if (Object.hasOwn(run.checkpoints, stepName)) {
            return run.checkpoints[stepName];
          }
          const value = await fn();
          run.checkpoints[stepName] = value === undefined ? null : value;
          run.updatedAt = new Date().toISOString();
          await this.saveState();
          return value;
        },
        ask: async (askName, opts = {}) => {
          const key = `@ask:${askName}`;
          if (Object.hasOwn(run.checkpoints, key)) {
            return run.checkpoints[key];
          }
          run.pendingAsk = {
            id: askName,
            title: String(opts.title || askName),
            choices: Array.isArray(opts.choices) ? opts.choices : ["Valider", "Annuler"],
            links: Array.isArray(opts.links) ? opts.links : [],
            createdAt: new Date().toISOString(),
          };
          run.status = "waiting_human";
          run.updatedAt = new Date().toISOString();
          await this.saveState();
          throw new WorkflowSuspendError("waiting_human");
        },
        within: async (poolName, opts, fn) => {
          const release = await this.acquirePool(`@pool:${poolName}`, Number(opts?.limit || 1));
          try {
            return await fn();
          } finally {
            release();
          }
        },
        agent: async (stepName, opts = {}) => {
          return ctx.step(`@agent:${stepName}`, async () => {
            if (!this.runAgent) throw new Error("Exécuteur d'agent non configuré dans WorkflowEngine.");
            return this.runAgent(opts);
          });
        },
        store: {
          get: (k) => this.store[k],
          set: async (k, v) => {
            this.store[k] = v;
            await this.saveState();
            return v;
          },
          all: () => ({ ...this.store }),
        },
      };

      const result = await def.run(ctx, run.input);
      run.status = "completed";
      run.pendingAsk = null;
      run.result = result === undefined ? null : result;
      run.updatedAt = new Date().toISOString();
      await this.saveState();
      return run;
    } catch (error) {
      if (error instanceof WorkflowSuspendError) {
        return run;
      }
      run.status = "failed";
      run.error = error?.message || String(error);
      run.updatedAt = new Date().toISOString();
      await this.saveState();
      return run;
    } finally {
      releaseRoot();
    }
  }

  async signal(runId, answer) {
    const run = this.runs.get(runId);
    if (!run) throw Object.assign(new Error(`Exécution introuvable : ${runId}`), { statusCode: 404 });
    if (!run.pendingAsk) throw Object.assign(new Error("Aucune question en attente sur ce workflow."), { statusCode: 409 });
    const askKey = `@ask:${run.pendingAsk.id}`;
    run.checkpoints[askKey] = {
      ...answer,
      answeredAt: new Date().toISOString(),
    };
    run.pendingAsk = null;
    run.status = "queued";
    run.updatedAt = new Date().toISOString();
    await this.saveState();
    return this.executeRun(run.id);
  }

  async resume(runId) {
    const run = this.runs.get(runId);
    if (!run) throw Object.assign(new Error(`Exécution introuvable : ${runId}`), { statusCode: 404 });
    if (["completed", "cancelled"].includes(run.status)) return run;
    return this.executeRun(run.id);
  }

  async cancel(runId, reason = "Annulé par l'utilisateur") {
    const run = this.runs.get(runId);
    if (!run) throw Object.assign(new Error(`Exécution introuvable : ${runId}`), { statusCode: 404 });
    run.status = "cancelled";
    run.pendingAsk = null;
    run.error = reason;
    run.updatedAt = new Date().toISOString();
    await this.saveState();
    return run;
  }

  async resumeInterrupted() {
    if (!this.loaded) await this.init();
    const toResume = [...this.runs.values()].filter((r) => ["running", "queued"].includes(r.status));
    for (const run of toResume) {
      void this.executeRun(run.id);
    }
    return toResume.length;
  }
}
