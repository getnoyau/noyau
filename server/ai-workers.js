// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn as nodeSpawn } from "node:child_process";

// Registre des workers IA (PC local, PC GPU du réseau, agy en secours) et file de travaux partagée par tous les projets.
export const CAPABILITIES = ["image.generate", "image.edit", "image.inpaint", "image.text-remove", "image.upscale", "image.background-remove", "tts", "llm"];
const PRIORITY = { high: 0, normal: 1, low: 2 };
const MAX_INPUT_BYTES = 20 * 1024 * 1024;
const MAX_INPUTS = 8;
const AGY_CAPABILITIES = ["image.generate", "image.edit", "image.text-remove"];
const IMAGE_EXT = /\.(png|jpe?g|webp)$/i;

const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const safeName = (name, fallback) => (path.basename(String(name || "")).replace(/[^\w.-]+/g, "_").replace(/^\.+/, "").slice(0, 80) || fallback);
const clean = (value, max = 200) => String(value ?? "").trim().slice(0, max);

export class AiWorkers {
  constructor({ dataDir, defaultProfileId = () => null, fetchImpl = fetch, spawnImpl = nodeSpawn, now = () => Date.now(), agyBin = path.join(os.homedir(), ".local/bin/agy"), healthMs = 30_000, pollMs = 2000, jobTimeoutMs = 20 * 60_000, queueTimeoutMs = 60 * 60_000, keepMs = 24 * 3600_000, log = console } = {}) {
    Object.assign(this, { defaultProfileId, fetchImpl, spawnImpl, now, agyBin, healthMs, pollMs, jobTimeoutMs, queueTimeoutMs, keepMs, log });
    this.dir = path.join(dataDir, "ai");
    this.workers = [];
    this.tokens = {};
    this.state = new Map(); // id -> { online, checkedAt, capabilities, busy, error, baseUrl, tunnel }
    this.jobs = new Map();
    this.running = new Map(); // workerId -> jobId
    this.ready = null;
  }

  file(name) { return path.join(this.dir, name); }

  async init() {
    if (!this.ready) this.ready = (async () => {
      await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
      this.workers = await fs.readFile(this.file("workers.json"), "utf8").then(JSON.parse).catch(() => []);
      this.tokens = await fs.readFile(this.file("tokens.json"), "utf8").then(JSON.parse).catch(() => ({}));
      const saved = await fs.readFile(this.file("jobs.json"), "utf8").then(JSON.parse).catch(() => []);
      for (const job of saved) {
        if (job.status === "running") Object.assign(job, { status: "queued", worker: null, workerName: null, note: "Relancé après un redémarrage de Noyau." });
        this.jobs.set(job.id, job);
      }
      if (!this.workers.some((worker) => worker.kind === "agy")) this.workers.push({ id: "agy", kind: "agy", name: "agy (Google, secours)", rank: 100, enabled: true });
    })();
    return this.ready;
  }

  start() {
    void this.init().then(() => { this.checkAll(); this.pump(); });
    this.timer = setInterval(() => { this.checkAll(); this.purge(); this.pump(); }, this.healthMs);
    this.timer.unref?.();
  }

  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    for (const state of this.state.values()) { state.stopped = true; state.tunnel?.kill("SIGTERM"); }
  }

  async saveWorkers() {
    await fs.writeFile(this.file("workers.json"), JSON.stringify(this.workers, null, 2), { mode: 0o600 });
    await fs.writeFile(this.file("tokens.json"), JSON.stringify(this.tokens), { mode: 0o600 });
  }

  // Écritures en série : chacune enregistre l'état le plus récent.
  saveJobs() {
    this.saving = (this.saving || Promise.resolve()).then(async () => {
      const tmp = this.file(`jobs.json.${process.pid}.tmp`);
      await fs.writeFile(tmp, JSON.stringify([...this.jobs.values()]), { mode: 0o600 });
      await fs.rename(tmp, this.file("jobs.json"));
    }).catch((error) => this.log.error?.(`[workers IA] enregistrement de la file impossible : ${error.message}`));
    return this.saving;
  }

  stateOf(worker) {
    if (!this.state.has(worker.id)) this.state.set(worker.id, { online: false, checkedAt: 0, capabilities: [], busy: false, error: null });
    return this.state.get(worker.id);
  }

  capabilitiesOf(worker) {
    if (worker.kind === "agy") return AGY_CAPABILITIES;
    const reported = this.stateOf(worker).capabilities;
    return reported.length ? reported : worker.capabilities || [];
  }

  // Jamais le jeton : seulement s'il existe.
  publicWorker(worker) {
    const state = this.stateOf(worker);
    const runningJob = this.running.get(worker.id);
    return {
      id: worker.id, name: worker.name, kind: worker.kind, rank: worker.rank, enabled: worker.enabled !== false,
      url: worker.url || null, ssh: worker.ssh ? { host: worker.ssh.host, port: worker.ssh.port, key: worker.ssh.key } : null,
      hasToken: Boolean(this.tokens[worker.id]), capabilities: this.capabilitiesOf(worker),
      online: state.online, checkedAt: state.checkedAt ? new Date(state.checkedAt).toISOString() : null, error: state.error,
      busy: Boolean(runningJob) || state.busy, runningJob: runningJob || null,
    };
  }

  async listWorkers() {
    await this.init();
    return [...this.workers].sort((a, b) => (a.rank ?? 50) - (b.rank ?? 50)).map((worker) => this.publicWorker(worker));
  }

  async saveWorker(input = {}) {
    await this.init();
    const existing = input.id ? this.workers.find((worker) => worker.id === input.id) : null;
    if (input.id && !existing) throw fail("Worker introuvable.", 404);
    if (existing?.kind === "agy") {
      if (input.enabled !== undefined) existing.enabled = Boolean(input.enabled);
      if (input.rank !== undefined) existing.rank = Number(input.rank) || 100;
      await this.saveWorkers();
      return this.publicWorker(existing);
    }
    const name = clean(input.name, 60);
    if (!name) throw fail("Donne un nom au worker.");
    const url = clean(input.url, 300);
    const sshHost = clean(input.ssh?.host, 200);
    if (!url && !sshHost) throw fail("Indique l'adresse du worker (URL) ou un accès SSH.");
    if (url && !/^https?:\/\/[^\s/]+/i.test(url)) throw fail("L'URL doit commencer par http:// ou https://.");
    if (sshHost && !/^[\w.-]+@[\w.-]+$|^[\w.-]+$/.test(sshHost)) throw fail("Hôte SSH invalide (ex. noyau@192.168.1.50).");
    const worker = existing || { id: `w-${crypto.randomBytes(4).toString("hex")}`, kind: "http" };
    Object.assign(worker, {
      name, url: sshHost ? null : url, enabled: input.enabled !== false, rank: Number.isFinite(Number(input.rank)) ? Number(input.rank) : (existing?.rank ?? 10),
      ssh: sshHost ? { host: sshHost, port: Number(input.ssh?.port) || 8790, key: clean(input.ssh?.key, 300) || "~/.ssh/id_ed25519", sshPort: Number(input.ssh?.sshPort) || 22 } : null,
      capabilities: Array.isArray(input.capabilities) ? input.capabilities.map((c) => clean(c, 40)).filter(Boolean) : (existing?.capabilities || []),
    });
    if (typeof input.token === "string" && input.token.trim()) this.tokens[worker.id] = input.token.trim();
    if (input.token === null) delete this.tokens[worker.id];
    if (!existing) this.workers.push(worker);
    this.resetConnection(worker.id);
    await this.saveWorkers();
    void this.check(worker).then(() => this.pump());
    return this.publicWorker(worker);
  }

  async removeWorker(id) {
    await this.init();
    const worker = this.workers.find((item) => item.id === id);
    if (!worker) throw fail("Worker introuvable.", 404);
    if (worker.kind === "agy") throw fail("Le secours agy ne se supprime pas : désactive-le.");
    this.resetConnection(id);
    this.state.delete(id);
    this.workers = this.workers.filter((item) => item !== worker);
    delete this.tokens[id];
    await this.saveWorkers();
    return { ok: true };
  }

  resetConnection(id) {
    const state = this.state.get(id);
    if (!state) return;
    state.stopped = true;
    state.tunnel?.kill("SIGTERM");
    this.state.delete(id);
  }

  // Tunnel SSH géré par Noyau : le worker n'écoute que 127.0.0.1 sur le PC GPU.
  async baseUrl(worker) {
    if (!worker.ssh) return worker.url.replace(/\/+$/, "");
    const state = this.stateOf(worker);
    if (state.tunnel && state.baseUrl) return state.baseUrl;
    const port = await new Promise((resolve, reject) => {
      const server = net.createServer();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => { const { port: free } = server.address(); server.close(() => resolve(free)); });
    });
    const key = worker.ssh.key.replace(/^~(?=\/)/, os.homedir());
    const child = this.spawnImpl("ssh", ["-N", "-i", key, "-p", String(worker.ssh.sshPort || 22), "-o", "BatchMode=yes", "-o", "ExitOnForwardFailure=yes", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=3", "-o", "StrictHostKeyChecking=accept-new", "-L", `127.0.0.1:${port}:127.0.0.1:${worker.ssh.port}`, worker.ssh.host], { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr?.on("data", (chunk) => { stderr = (stderr + chunk).slice(-400); });
    child.on("exit", () => { if (state.tunnel === child) { state.tunnel = null; state.baseUrl = null; state.online = false; state.error = stderr.trim().split("\n").pop() || "Tunnel SSH fermé."; } });
    child.on("error", (error) => { state.error = error.message; });
    state.tunnel = child;
    state.baseUrl = `http://127.0.0.1:${port}`;
    await new Promise((resolve) => { setTimeout(resolve, 1500).unref?.(); });
    return state.baseUrl;
  }

  async call(worker, pathname, { method = "GET", body, timeoutMs = 8000 } = {}) {
    const base = await this.baseUrl(worker);
    const token = this.tokens[worker.id];
    const response = await this.fetchImpl(`${base}${pathname}`, {
      method, signal: AbortSignal.timeout(timeoutMs),
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(payload.error || `Worker : erreur ${response.status}`), { workerStatus: response.status });
    return payload;
  }

  async check(worker) {
    const state = this.stateOf(worker);
    if (worker.enabled === false) return Object.assign(state, { online: false, error: "Désactivé." });
    if (worker.kind === "agy") {
      const ok = await fs.access(this.agyBin).then(() => true, () => false);
      return Object.assign(state, { online: ok, checkedAt: this.now(), error: ok ? null : "agy n'est pas installé sur ce PC." });
    }
    try {
      const health = await this.call(worker, "/health");
      Object.assign(state, { online: true, checkedAt: this.now(), error: null, busy: Boolean(health.busy), capabilities: Array.isArray(health.capabilities) ? health.capabilities.map(String) : [] });
    } catch (error) {
      Object.assign(state, { online: false, checkedAt: this.now(), error: error.workerStatus === 401 ? "Jeton refusé par le worker." : (state.error && worker.ssh && !state.tunnel ? state.error : error.message) });
    }
    return state;
  }

  checkAll() {
    for (const worker of this.workers) if (!this.running.has(worker.id)) void this.check(worker).catch(() => {});
  }

  async checkWorker(id) {
    await this.init();
    const worker = this.workers.find((item) => item.id === id);
    if (!worker) throw fail("Worker introuvable.", 404);
    await this.check(worker);
    this.pump();
    return this.publicWorker(worker);
  }

  // ---- file de travaux ----

  async submit({ capability, params = {}, inputs = [], priority = "normal", worker = null, noFallback = false, profileId, project = null, agent = null }) {
    await this.init();
    capability = clean(capability, 40);
    if (!capability) throw fail("Indique une capacité (ex. image.upscale).");
    if (!Array.isArray(inputs) || inputs.length > MAX_INPUTS) throw fail(`${MAX_INPUTS} fichiers d'entrée au maximum.`);
    if (!this.candidates({ capability, worker, noFallback }).length) {
      const known = [...new Set(this.workers.filter((item) => item.enabled !== false).flatMap((item) => this.capabilitiesOf(item)))].sort();
      throw fail(`Aucun worker ne sait faire « ${capability} »${worker ? ` (worker ${worker})` : ""}. Disponibles : ${known.join(", ") || "aucune"}.`, 422);
    }
    const id = `ai-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
    const inDir = this.file(path.join("jobs", id, "in"));
    await fs.mkdir(inDir, { recursive: true, mode: 0o700 });
    const stored = [];
    for (const [index, input] of inputs.entries()) {
      const data = Buffer.from(String(input?.base64 || ""), "base64");
      if (!data.length) throw fail(`Fichier d'entrée ${index + 1} vide.`);
      if (data.length > MAX_INPUT_BYTES) throw fail(`Fichier d'entrée trop lourd (20 Mo maximum).`, 413);
      const name = safeName(input.name, `input-${index + 1}`);
      if (stored.some((item) => item.name === name)) throw fail(`Deux entrées portent le même nom : ${name}.`);
      await fs.writeFile(path.join(inDir, name), data, { mode: 0o600 });
      stored.push({ name, role: clean(input.role, 20) || "image", size: data.length });
    }
    const job = {
      id, capability, params: params && typeof params === "object" ? params : {}, inputs: stored,
      priority: PRIORITY[priority] ?? PRIORITY.normal, preferWorker: worker ? clean(worker, 60) : null, noFallback: Boolean(noFallback),
      profileId, project, agent, status: "queued", worker: null, workerName: null, attempts: 0,
      createdAt: new Date(this.now()).toISOString(), startedAt: null, finishedAt: null, error: null, outputs: [], info: null,
    };
    this.jobs.set(id, job);
    await this.saveJobs();
    this.pump();
    return this.publicJob(job);
  }

  candidates({ capability, worker = null, noFallback = false }) {
    return this.workers
      .filter((item) => item.enabled !== false && this.capabilitiesOf(item).includes(capability))
      .filter((item) => !worker || item.id === worker || item.name.toLowerCase() === String(worker).toLowerCase())
      .filter((item) => !(noFallback && item.kind === "agy"))
      .sort((a, b) => (a.rank ?? 50) - (b.rank ?? 50));
  }

  queued() {
    return [...this.jobs.values()].filter((job) => job.status === "queued").sort((a, b) => a.priority - b.priority || a.createdAt.localeCompare(b.createdAt));
  }

  // Un travail attend le meilleur worker en ligne, même occupé : le secours ne sert que si les mieux classés sont éteints.
  pump() {
    if (this.pumping) { this.pumpAgain = true; return; }
    this.pumping = true;
    try {
      const now = this.now();
      for (const job of this.queued()) {
        if (now - Date.parse(job.createdAt) > this.queueTimeoutMs) { this.finish(job, { status: "failed", error: "Aucun worker disponible pendant une heure." }); continue; }
        const online = this.candidates({ capability: job.capability, worker: job.preferWorker, noFallback: job.noFallback }).filter((worker) => this.stateOf(worker).online);
        const target = online[0];
        if (!target || this.running.has(target.id)) { job.waiting = target ? `Attend ${target.name}` : "Attend un worker en ligne"; continue; }
        job.waiting = null;
        this.running.set(target.id, job.id);
        Object.assign(job, { status: "running", worker: target.id, workerName: target.name, startedAt: new Date(now).toISOString(), attempts: job.attempts + 1 });
        void this.saveJobs();
        void this.execute(job, target);
      }
    } finally {
      this.pumping = false;
      if (this.pumpAgain) { this.pumpAgain = false; this.pump(); }
    }
  }

  async execute(job, worker) {
    try {
      const outputs = worker.kind === "agy" ? await this.runAgy(job) : await this.runHttp(job, worker);
      const outDir = this.file(path.join("jobs", job.id, "out"));
      await fs.mkdir(outDir, { recursive: true, mode: 0o700 });
      const saved = [];
      for (const [index, output] of outputs.entries()) {
        const name = safeName(output.name, `output-${index + 1}.png`);
        const data = output.data || Buffer.from(String(output.base64 || ""), "base64");
        await fs.writeFile(path.join(outDir, name), data, { mode: 0o600 });
        saved.push({ name, size: data.length });
      }
      if (!saved.length) throw new Error("Le worker n'a renvoyé aucun fichier.");
      this.finish(job, { status: "done", outputs: saved });
    } catch (error) {
      if (job.status === "canceled") return;
      // Worker injoignable : on le marque hors ligne et le travail repart vers un autre (ou attend).
      if (error.unreachable && job.attempts < 3) {
        Object.assign(this.stateOf(worker), { online: false, error: error.message });
        Object.assign(job, { status: "queued", worker: null, workerName: null, note: `${worker.name} injoignable, travail remis en file.` });
      } else this.finish(job, { status: "failed", error: String(error.message || error).slice(0, 500) });
    } finally {
      if (this.running.get(worker.id) === job.id) this.running.delete(worker.id);
      void this.saveJobs();
      this.pump();
    }
  }

  finish(job, patch) {
    Object.assign(job, patch, { finishedAt: new Date(this.now()).toISOString(), waiting: null });
    if (patch.status !== "done") void fs.rm(this.file(path.join("jobs", job.id, "out")), { recursive: true, force: true });
  }

  async readInputs(job) {
    const inDir = this.file(path.join("jobs", job.id, "in"));
    return Promise.all(job.inputs.map(async (input) => ({ name: input.name, role: input.role, base64: (await fs.readFile(path.join(inDir, input.name))).toString("base64") })));
  }

  async runHttp(job, worker) {
    const unreachable = (error) => { if (!error.workerStatus && error.name !== "TimeoutError") error.unreachable = true; return error; };
    const body = { capability: job.capability, params: job.params, inputs: await this.readInputs(job) };
    let result = await this.call(worker, "/run", { method: "POST", body, timeoutMs: 120_000 }).catch((error) => { throw unreachable(error); });
    if (result.job_id) {
      job.remoteId = result.job_id;
      const deadline = this.now() + this.jobTimeoutMs;
      let misses = 0;
      for (;;) {
        if (job.status === "canceled") { await this.call(worker, `/jobs/${encodeURIComponent(result.job_id)}`, { method: "DELETE" }).catch(() => {}); throw new Error("Annulé."); }
        if (this.now() > deadline) throw new Error("Le worker n'a pas fini à temps (20 min).");
        if (this.stopped) throw Object.assign(new Error("Noyau s'arrête."), { unreachable: true });
        await new Promise((resolve) => { setTimeout(resolve, this.pollMs); });
        try { result = await this.call(worker, `/jobs/${encodeURIComponent(job.remoteId)}`, { timeoutMs: 60_000 }); misses = 0; }
        catch (error) { if (error.workerStatus || (misses += 1) >= 5) throw unreachable(error); continue; }
        if (result.status === "failed" || result.error) throw new Error(result.error || "Échec côté worker.");
        if (result.status === "done" || result.outputs) break;
        job.progress = result.progress ?? job.progress ?? null;
      }
    }
    job.info = result.info || null;
    return Array.isArray(result.outputs) ? result.outputs : [];
  }

  // Secours : agy génère ou retouche l'image avec l'abonnement Google, dans un dossier de travail isolé.
  async runAgy(job) {
    const work = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-agy-"));
    try {
      const inDir = this.file(path.join("jobs", job.id, "in"));
      const names = [];
      for (const input of job.inputs) { await fs.copyFile(path.join(inDir, input.name), path.join(work, input.name)); names.push(input.name); }
      const prompt = clean(job.params.prompt, 4000);
      const task = {
        "image.generate": `Generate an image: ${prompt || "(no prompt)"}`,
        "image.edit": `Edit the image ${names[0] || ""} as follows: ${prompt || "(no instruction)"}. Keep the subject identical.`,
        "image.text-remove": `Remove all text, watermarks and logos overlaid on the image ${names[0] || ""}. Keep the product and background otherwise identical.${prompt ? ` ${prompt}` : ""}`,
      }[job.capability];
      if (!task) throw new Error(`agy ne sait pas faire ${job.capability}.`);
      if (job.capability !== "image.generate" && !names.length) throw new Error("Image d'entrée manquante.");
      const full = `${task}\nUse your image generation tool. Save the resulting image as output.png in ${work}. Do not create or modify any other file. Reply only with the saved path.`;
      await new Promise((resolve, reject) => {
        const child = this.spawnImpl(this.agyBin, ["-p", full, "--dangerously-skip-permissions", "--add-dir", work, "--print-timeout", `${Math.round(this.jobTimeoutMs / 1000)}s`], { cwd: work, stdio: ["ignore", "pipe", "pipe"] });
        let tail = "";
        const keep = (chunk) => { tail = (tail + chunk).slice(-600); };
        child.stdout?.on("data", keep); child.stderr?.on("data", keep);
        const timer = setTimeout(() => child.kill("SIGTERM"), this.jobTimeoutMs + 10_000);
        const watch = setInterval(() => { if (job.status === "canceled") child.kill("SIGTERM"); }, 1000);
        child.on("error", reject);
        child.on("exit", (code) => { clearTimeout(timer); clearInterval(watch); code === 0 ? resolve() : reject(new Error(`agy a échoué (${code}) : ${tail.trim().split("\n").pop() || ""}`)); });
      });
      const produced = (await fs.readdir(work)).filter((name) => IMAGE_EXT.test(name) && !names.includes(name));
      return Promise.all(produced.map(async (name) => ({ name, data: await fs.readFile(path.join(work, name)) })));
    } finally {
      await fs.rm(work, { recursive: true, force: true });
    }
  }

  publicJob(job) {
    const position = job.status === "queued" ? this.queued().indexOf(job) + 1 : null;
    const { params, ...rest } = job;
    return { ...rest, priority: Object.keys(PRIORITY).find((key) => PRIORITY[key] === job.priority) || "normal", prompt: params?.prompt ? String(params.prompt).slice(0, 200) : null, position };
  }

  // Jobs saved before accounts carried no owner: they belong to the primary account, never to everyone.
  ownedBy(job, profileId) {
    return (job.profileId || this.defaultProfileId()) === profileId;
  }

  async getJob(id, profileId) {
    await this.init();
    const job = this.jobs.get(id);
    if (!job || (profileId && !this.ownedBy(job, profileId))) throw fail("Travail introuvable.", 404);
    return job;
  }

  async listJobs(profileId, limit = 50) {
    await this.init();
    return [...this.jobs.values()].filter((job) => !profileId || this.ownedBy(job, profileId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit).map((job) => this.publicJob(job));
  }

  async output(id, name, profileId) {
    const job = await this.getJob(id, profileId);
    if (!job.outputs.some((output) => output.name === name)) throw fail("Fichier introuvable.", 404);
    return fs.readFile(this.file(path.join("jobs", job.id, "out", name)));
  }

  async cancel(id, profileId) {
    const job = await this.getJob(id, profileId);
    if (job.status !== "queued" && job.status !== "running") return this.publicJob(job);
    const wasRunning = job.status === "running";
    this.finish(job, { status: "canceled" });
    if (!wasRunning) await this.saveJobs();
    return this.publicJob(job);
  }

  // Les fichiers produits restent 24 h : l'agent les télécharge dans son projet.
  purge() {
    const now = this.now();
    let changed = false;
    for (const job of this.jobs.values()) {
      if (job.finishedAt && now - Date.parse(job.finishedAt) > this.keepMs) {
        this.jobs.delete(job.id);
        void fs.rm(this.file(path.join("jobs", job.id)), { recursive: true, force: true });
        changed = true;
      }
    }
    if (changed) void this.saveJobs();
  }
}
