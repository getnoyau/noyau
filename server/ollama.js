// SPDX-License-Identifier: AGPL-3.0-only
// Ollama de l'instance : détection (local ou URL configurée, clé si orchestrateur), modèles installés, téléchargement suivi, suppression.
// La clé reste côté serveur : config() ne renvoie que hasKey. request() rend la Response brute (flux non lu) pour la passerelle /v1.
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
export const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._\-/:]{0,199}$/;
const fail = (statusCode, message, reason = "http") => Object.assign(new Error(message), { statusCode, reason });

// Catalogue court de modèles de code ; vram = mémoire vidéo conseillée (Go) pour tourner sans déborder sur le processeur.
export const CODE_MODELS = [
  { name: "qwen2.5-coder:1.5b", size: 1.0, vram: 2, note: "Complétion rapide, petites machines" },
  { name: "qwen2.5-coder:7b", size: 4.7, vram: 6, note: "Bon compromis pour le code" },
  { name: "qwen2.5-coder:14b", size: 9.0, vram: 12, note: "Plus précis, 12 Go de VRAM" },
  { name: "deepseek-coder-v2:16b", size: 8.9, vram: 12, note: "MoE rapide, bon en code" },
  { name: "devstral:24b", size: 14, vram: 16, note: "Pensé pour les agents de code" },
  { name: "gpt-oss:20b", size: 14, vram: 16, note: "Raisonnement et outils" },
  { name: "qwen3-coder:30b", size: 19, vram: 24, note: "Agents de code, long contexte" },
  { name: "qwen2.5-coder:32b", size: 20, vram: 24, note: "Le plus précis du catalogue" },
];

export function normalizeBaseUrl(value) {
  const text = String(value ?? "").trim();
  if (!text) return DEFAULT_OLLAMA_URL;
  let url;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`); } catch { throw fail(400, "Adresse Ollama invalide."); }
  if (!["http:", "https:"].includes(url.protocol)) throw fail(400, "Adresse Ollama : http ou https seulement.");
  if (url.username || url.password) throw fail(400, "Mets la clé dans le champ Clé, pas dans l'adresse.");
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

export function validModelName(name) {
  const text = String(name ?? "").trim();
  if (!MODEL_NAME.test(text) || text.includes("..")) throw fail(400, "Nom de modèle invalide (ex. qwen2.5-coder:7b).");
  return text;
}

// Suggestions classées : ce qui tient dans la VRAM d'abord, du plus capable au plus léger.
export function suggestModels(vramGb, installed = []) {
  const have = new Set(installed);
  return CODE_MODELS.map((model) => ({ ...model, installed: have.has(model.name), fits: vramGb == null ? null : model.vram <= vramGb }))
    .sort((a, b) => (vramGb == null ? a.vram - b.vram : Number(b.fits) - Number(a.fits) || (a.fits ? b.vram - a.vram : a.vram - b.vram)));
}

// Commandes d'installation et de démarrage par système (affichées à copier : l'installeur officiel demande les droits administrateur).
export const OLLAMA_SETUP = {
  linux: { install: "curl -fsSL https://ollama.com/install.sh | sh", start: "sudo systemctl start ollama" },
  darwin: { install: "brew install ollama && brew services start ollama", start: "brew services start ollama" },
  win32: { install: "winget install Ollama.Ollama", start: "ollama serve" },
};
export const OLLAMA_DOWNLOAD_URL = "https://ollama.com/download";

const isLocalUrl = (value) => { try { return ["127.0.0.1", "localhost", "[::1]", "0.0.0.0"].includes(new URL(value).hostname); } catch { return false; } };

export function pullCommand(name, baseUrl) {
  const host = baseUrl && baseUrl !== DEFAULT_OLLAMA_URL ? `OLLAMA_HOST=${baseUrl} ` : "";
  return `${host}ollama pull ${name}`;
}

export function describeModel(model, show = null) {
  const details = model.details || {};
  const info = show?.model_info || {};
  const contextKey = Object.keys(info).find((key) => key.endsWith(".context_length"));
  return {
    name: model.name || model.model,
    size: Number(model.size) || 0,
    family: details.family || null,
    parameterSize: details.parameter_size || null,
    quantization: details.quantization_level || null,
    contextLength: contextKey ? Number(info[contextKey]) || null : null,
    modifiedAt: model.modified_at || null,
  };
}

const gb = (bytes) => Math.round(Number(bytes) / 1024 ** 3);
const VENDORS = { "0x10de": "nvidia", "0x1002": "amd", "0x8086": "intel" };

// Carte graphique : NVIDIA (nvidia-smi), AMD (rocm-smi puis sysfs), Intel (sysfs), Apple (mémoire unifiée). vramGb null si rien de mesurable.
export async function detectGpu({ run = execFileAsync, platform = process.platform, readFile = fs.readFile, readdir = fs.readdir } = {}) {
  const attempt = async (fn) => { try { return await fn(); } catch { return null; } };
  const nvidia = await attempt(async () => {
    const { stdout } = await run("nvidia-smi", ["--query-gpu=memory.total,name", "--format=csv,noheader,nounits"], { timeout: 5000 });
    const cards = String(stdout).split(/\r?\n/).map((line) => line.split(",")).map(([mib, name]) => ({ mib: Number.parseFloat(mib), name: (name || "").trim() })).filter((card) => card.mib > 0);
    if (!cards.length) return null;
    const best = cards.reduce((a, b) => (b.mib > a.mib ? b : a));
    return { kind: "nvidia", name: best.name || null, vramGb: Math.round(best.mib / 1024), unified: false };
  });
  if (nvidia) return nvidia;
  if (platform === "darwin") {
    const mac = await attempt(async () => {
      const { stdout } = await run("system_profiler", ["SPDisplaysDataType", "-json"], { timeout: 8000 });
      const card = JSON.parse(stdout).SPDisplaysDataType?.[0] || {};
      const name = card.sppci_model || card._name || null;
      const vram = String(card.spdisplays_vram || card.spdisplays_vram_shared || "").match(/([\d.]+)\s*(GB|MB)/i);
      if (vram && !/apple/i.test(name || "")) return { kind: /amd|radeon/i.test(name || "") ? "amd" : /intel/i.test(name || "") ? "intel" : "other", name, vramGb: Math.round(Number(vram[1]) / (/mb/i.test(vram[2]) ? 1024 : 1)), unified: false };
      // Puces Apple : mémoire unifiée, Ollama peut en utiliser environ les trois quarts.
      const { stdout: memsize } = await run("sysctl", ["-n", "hw.memsize"], { timeout: 3000 });
      const total = Number(String(memsize).trim());
      return total > 0 ? { kind: "apple", name, vramGb: Math.floor(gb(total) * 0.75), unified: true } : null;
    });
    if (mac) return mac;
  }
  const rocm = await attempt(async () => {
    const { stdout } = await run("rocm-smi", ["--showmeminfo", "vram", "--json"], { timeout: 5000 });
    const totals = Object.values(JSON.parse(stdout)).map((card) => Number(card?.["VRAM Total Memory (B)"])).filter((value) => value > 0);
    return totals.length ? { kind: "amd", name: null, vramGb: gb(Math.max(...totals)), unified: false } : null;
  });
  if (rocm) return rocm;
  if (platform === "linux") {
    const sysfs = await attempt(async () => {
      const cards = (await readdir("/sys/class/drm")).filter((entry) => /^card\d+$/.test(entry));
      let found = null;
      for (const card of cards) {
        const base = `/sys/class/drm/${card}/device`;
        const vendor = VENDORS[String(await readFile(`${base}/vendor`, "utf8").catch(() => "")).trim()];
        if (!vendor) continue;
        const bytes = Number(String(await readFile(`${base}/mem_info_vram_total`, "utf8").catch(() => "")).trim());
        const candidate = { kind: vendor, name: null, vramGb: bytes > 0 ? gb(bytes) : null, unified: false };
        if (!found || (candidate.vramGb || 0) > (found.vramGb || 0)) found = candidate;
      }
      return found;
    });
    if (sysfs) return sysfs;
  }
  return { kind: null, name: null, vramGb: null, unified: false };
}

export async function detectVram(run = execFileAsync, options = {}) {
  return (await detectGpu({ run, ...options })).vramGb;
}

export class OllamaService {
  constructor({ file = null, env = process.env, fetchImpl = globalThis.fetch, run = execFileAsync, now = Date.now, platform = process.platform, gpuDetector = null } = {}) {
    this.gpuDetector = gpuDetector;
    this.file = file;
    this.env = env;
    this.fetch = fetchImpl;
    this.run = run;
    this.now = now;
    this.settings = { baseUrl: null, apiKey: null };
    this.pulls = new Map();
    this.showCache = new Map();
    this.gpuInfo = undefined;
    this.platform = platform;
    this.queue = Promise.resolve();
  }

  async load() {
    if (!this.file) return this;
    try {
      const parsed = JSON.parse(await fs.readFile(this.file, "utf8"));
      this.settings = { baseUrl: typeof parsed.baseUrl === "string" ? parsed.baseUrl : null, apiKey: typeof parsed.apiKey === "string" && parsed.apiKey ? parsed.apiKey : null };
    } catch (error) { if (error.code !== "ENOENT") throw error; }
    return this;
  }

  // OLLAMA_HOST (valeur d'Ollama lui-même) sert de défaut quand l'admin n'a rien réglé.
  get baseUrl() {
    if (this.settings.baseUrl) return this.settings.baseUrl;
    try { return this.env.OLLAMA_HOST ? normalizeBaseUrl(this.env.OLLAMA_HOST.replace(/^0\.0\.0\.0/, "127.0.0.1")) : DEFAULT_OLLAMA_URL; } catch { return DEFAULT_OLLAMA_URL; }
  }

  config() { return { baseUrl: this.baseUrl, custom: Boolean(this.settings.baseUrl), hasKey: Boolean(this.settings.apiKey) }; }

  // apiKey : chaîne = nouvelle clé, "" ou null = retirer, undefined = garder.
  async configure({ baseUrl, apiKey } = {}) {
    const next = { ...this.settings };
    if (baseUrl !== undefined) next.baseUrl = baseUrl === null || String(baseUrl).trim() === "" ? null : normalizeBaseUrl(baseUrl);
    if (apiKey !== undefined) next.apiKey = apiKey ? String(apiKey).trim().slice(0, 4096) || null : null;
    this.settings = next;
    this.showCache.clear();
    await this.persist();
    return this.config();
  }

  async persist() {
    if (!this.file) return;
    const write = this.queue.then(async () => {
      await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
      const temporary = `${this.file}.tmp`;
      await fs.writeFile(temporary, `${JSON.stringify(this.settings, null, 2)}\n`, { mode: 0o600 });
      await fs.rename(temporary, this.file);
    });
    this.queue = write.catch(() => {});
    return write;
  }

  // Response fetch brute : le corps n'est pas lu, init.signal est transmis pour que l'annulation remonte.
  request(pathname, init = {}) {
    const headers = new Headers(init.headers || {});
    if (this.settings.apiKey && !headers.has("authorization")) headers.set("authorization", `Bearer ${this.settings.apiKey}`);
    if (init.body && typeof init.body === "string" && !headers.has("content-type")) headers.set("content-type", "application/json");
    return this.fetch(`${this.baseUrl}${pathname.startsWith("/") ? pathname : `/${pathname}`}`, { ...init, headers });
  }

  async json(pathname, init = {}, timeout = 8000) {
    const signal = init.signal || AbortSignal.timeout(timeout);
    let response;
    try { response = await this.request(pathname, { ...init, signal }); } catch (error) {
      throw error.name === "TimeoutError" ? fail(502, "Ollama ne répond pas.", "timeout") : fail(502, `Ollama injoignable (${error.cause?.code || error.message}).`, "unreachable");
    }
    const text = await response.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = null; }
    if (response.status === 401 || response.status === 403) throw fail(502, "Ollama refuse la clé (accès non autorisé).", "auth");
    if (!response.ok) throw fail(response.status === 404 ? 404 : 502, body?.error || `Ollama a répondu ${response.status}.`);
    return body;
  }

  async status() {
    try {
      const body = await this.json("/api/version", {}, 3000);
      return { reachable: true, version: body?.version || null, reason: null, error: null };
    } catch (error) { return { reachable: false, version: null, reason: error.reason || "http", error: error.message }; }
  }

  // Ollama est-il installé sur ce PC ? Pertinent seulement pour une adresse locale.
  async installation() {
    const local = isLocalUrl(this.baseUrl);
    let installed = false;
    if (local) {
      // Binaire absent = ENOENT ; tout autre échec (code de sortie, service arrêté) veut dire qu'il est là.
      try { await this.run("ollama", ["--version"], { timeout: 4000 }); installed = true; } catch (error) { installed = error.code !== "ENOENT"; }
    }
    const setup = OLLAMA_SETUP[this.platform] || null;
    return { local, installed, platform: this.platform, install: setup?.install || null, start: setup?.start || null, download: OLLAMA_DOWNLOAD_URL };
  }

  async listModels() {
    const body = await this.json("/api/tags");
    const models = Array.isArray(body?.models) ? body.models : [];
    return Promise.all(models.map(async (model) => {
      const name = model.name || model.model;
      const key = `${name}@${model.digest || ""}`;
      if (!this.showCache.has(key)) this.showCache.set(key, this.json("/api/show", { method: "POST", body: JSON.stringify({ model: name }) }).catch(() => null));
      return describeModel(model, await this.showCache.get(key));
    }));
  }

  async gpu() {
    if (this.gpuInfo === undefined) this.gpuInfo = await (this.gpuDetector ? this.gpuDetector() : detectGpu({ run: this.run, platform: this.platform }));
    return this.gpuInfo;
  }

  async vram() { return (await this.gpu()).vramGb; }

  pullView(entry) {
    const { controller, layers, promise, ...view } = entry;
    return view;
  }

  pullsView() { return [...this.pulls.values()].map((entry) => this.pullView(entry)); }

  // Lance le téléchargement en tâche de fond ; la progression se lit avec pullsView().
  startPull(rawName) {
    const name = validModelName(rawName);
    const current = this.pulls.get(name);
    if (current && current.state === "running") return this.pullView(current);
    const entry = { name, state: "running", status: "Connexion à Ollama…", completed: 0, total: 0, percent: null, error: null, startedAt: new Date(this.now()).toISOString(), finishedAt: null, controller: new AbortController(), layers: new Map() };
    this.pulls.set(name, entry);
    entry.promise = this.runPull(entry);
    return this.pullView(entry);
  }

  async runPull(entry) {
    const finish = (state, extra = {}) => { Object.assign(entry, { state, finishedAt: new Date(this.now()).toISOString(), ...extra }); };
    try {
      const response = await this.request("/api/pull", { method: "POST", body: JSON.stringify({ model: entry.name, stream: true }), signal: entry.controller.signal });
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        let message = `Ollama a répondu ${response.status}.`;
        try { message = JSON.parse(text).error || message; } catch { /* texte brut */ }
        return finish("error", { error: message, status: "Échec" });
      }
      const decoder = new TextDecoder();
      let buffer = "";
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let index;
        while ((index = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, index).trim();
          buffer = buffer.slice(index + 1);
          if (line && this.applyProgress(entry, line) === "error") return finish("error", { status: "Échec" });
        }
      }
      if (buffer.trim() && this.applyProgress(entry, buffer.trim()) === "error") return finish("error", { status: "Échec" });
      this.showCache.clear();
      if (entry.state === "running") finish(entry.status === "success" ? "done" : "error", entry.status === "success" ? { percent: 100, status: "Terminé" } : { error: entry.error || "Téléchargement interrompu.", status: "Échec" });
    } catch (error) {
      if (entry.controller.signal.aborted) return finish("cancelled", { status: "Annulé" });
      finish("error", { error: `Ollama injoignable (${error.cause?.code || error.message}).`, status: "Échec" });
    }
  }

  applyProgress(entry, line) {
    let event;
    try { event = JSON.parse(line); } catch { return null; }
    if (event.error) { entry.error = String(event.error); return "error"; }
    if (event.status) entry.status = String(event.status);
    if (event.digest && Number(event.total) > 0) {
      entry.layers.set(event.digest, { total: Number(event.total), completed: Number(event.completed) || 0 });
      const layers = [...entry.layers.values()];
      entry.total = layers.reduce((sum, layer) => sum + layer.total, 0);
      entry.completed = layers.reduce((sum, layer) => sum + Math.min(layer.completed, layer.total), 0);
      entry.percent = entry.total ? Math.floor((entry.completed / entry.total) * 100) : null;
    }
    return null;
  }

  cancelPull(rawName) {
    const name = validModelName(rawName);
    const entry = this.pulls.get(name);
    if (!entry || entry.state !== "running") throw fail(404, "Aucun téléchargement en cours pour ce modèle.");
    entry.controller.abort();
    return this.pullView(entry);
  }

  dismissPull(rawName) {
    const name = validModelName(rawName);
    const entry = this.pulls.get(name);
    if (entry && entry.state !== "running") this.pulls.delete(name);
  }

  async removeModel(rawName) {
    const name = validModelName(rawName);
    await this.json("/api/delete", { method: "DELETE", body: JSON.stringify({ model: name }) });
    this.showCache.clear();
    this.pulls.delete(name);
    return { removed: name };
  }

  // Fichier de configuration OpenCode (OPENCODE_CONFIG) qui déclare les modèles Ollama installés.
  async writeOpencodeConfig(file, models) {
    const options = { baseURL: `${this.baseUrl}/v1` };
    if (this.settings.apiKey) options.apiKey = this.settings.apiKey;
    const config = {
      $schema: "https://opencode.ai/config.json",
      provider: { ollama: { npm: "@ai-sdk/openai-compatible", name: "Ollama", options, models: Object.fromEntries(models.map((model) => [model.name, { name: model.name }])) } },
    };
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const temporary = `${file}.tmp`;
    await fs.writeFile(temporary, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
    await fs.rename(temporary, file);
    return file;
  }
}
