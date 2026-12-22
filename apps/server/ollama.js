// SPDX-License-Identifier: AGPL-3.0-only
// Instance Ollama: detection (local or configured URL, key if orchestrator), installed models, tracked download, deletion.
// The key stays server-side: config() only returns hasKey. request() returns the raw Response (unread stream) for the /v1 gateway.
import fs from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { heavySpawn } from "./heavy-process.js";
import { writeJsonAtomic } from "./json-file.js";
import { keepsStoredKey } from "../../packages/shared/stored-key.js";

const execFileAsync = promisify(execFile);
export const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._\-/:]{0,199}$/;
const fail = (statusCode, message, reason = "http") => Object.assign(new Error(message), { statusCode, reason });

// Short catalog of code models; vram = recommended video memory (GB) to run without spilling onto the CPU.
const CODE_MODELS = [
  { name: "qwen2.5-coder:1.5b", size: 1.0, vram: 2, note: "Fast completion, small machines" },
  { name: "qwen2.5-coder:7b", size: 4.7, vram: 6, note: "Good balance for code" },
  { name: "qwen2.5-coder:14b", size: 9.0, vram: 12, note: "More accurate, 12 GB of VRAM" },
  { name: "deepseek-coder-v2:16b", size: 8.9, vram: 12, note: "Fast MoE, good at code" },
  { name: "devstral:24b", size: 14, vram: 16, note: "Built for coding agents" },
  { name: "gpt-oss:20b", size: 14, vram: 16, note: "Raisonnement et outils" },
  { name: "qwen3-coder:30b", size: 19, vram: 24, note: "Coding agents, long context" },
  { name: "qwen2.5-coder:32b", size: 20, vram: 24, note: "Most accurate in the catalog" },
];

export function normalizeBaseUrl(value) {
  const text = String(value ?? "").trim();
  if (!text) return DEFAULT_OLLAMA_URL;
  let url;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`); } catch { throw fail(400, "Invalid Ollama address."); }
  if (!["http:", "https:"].includes(url.protocol)) throw fail(400, "Adresse Ollama : http ou https seulement.");
  if (url.username || url.password) throw fail(400, "Put the key in the Key field, not in the address.");
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

export function validModelName(name) {
  const text = String(name ?? "").trim();
  if (!MODEL_NAME.test(text) || text.includes("..")) throw fail(400, "Invalid model name (e.g. qwen2.5-coder:7b).");
  return text;
}

// Ranked suggestions: what fits in VRAM first, from most capable to lightest.
export function suggestModels(vramGb, installed = []) {
  const have = new Set(installed);
  return CODE_MODELS.map((model) => ({ ...model, installed: have.has(model.name), fits: vramGb == null ? null : model.vram <= vramGb }))
    .sort((a, b) => (vramGb == null ? a.vram - b.vram : Number(b.fits) - Number(a.fits) || (a.fits ? b.vram - a.vram : a.vram - b.vram)));
}

// Install and start commands per system (shown to copy: the official installer requires admin rights).
export const OLLAMA_SETUP = {
  linux: { install: "curl -fsSL https://ollama.com/install.sh | sh", start: "sudo systemctl start ollama" },
  darwin: { install: "brew install ollama && brew services start ollama", start: "brew services start ollama" },
  win32: { install: "winget install Ollama.Ollama", start: "ollama serve" },
};
const OLLAMA_DOWNLOAD_URL = "https://ollama.com/download";

const isLocalUrl = (value) => { try { return ["127.0.0.1", "localhost", "[::1]", "0.0.0.0"].includes(new URL(value).hostname); } catch { return false; } };

export function pullCommand(name, baseUrl) {
  const host = baseUrl && baseUrl !== DEFAULT_OLLAMA_URL ? `OLLAMA_HOST=${baseUrl} ` : "";
  return `${host}ollama pull ${name}`;
}

function describeModel(model, show = null) {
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

// Graphics card: NVIDIA (nvidia-smi), AMD (rocm-smi then sysfs), Intel (sysfs), Apple (unified memory). vramGb null if nothing measurable.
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
      // Apple chips: unified memory, Ollama can use about three quarters of it.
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
  constructor({ file = null, env = process.env, fetchImpl = globalThis.fetch, run = execFileAsync, now = Date.now, platform = process.platform, gpuDetector = null, spawnImpl = heavySpawn("ollama"), wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
    this.gpuDetector = gpuDetector;
    this.spawn = spawnImpl;
    this.wait = wait;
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

  // OLLAMA_HOST (Ollama's own value) serves as default when the admin set nothing.
  get baseUrl() {
    if (this.settings.baseUrl) return this.settings.baseUrl;
    try { return this.env.OLLAMA_HOST ? normalizeBaseUrl(this.env.OLLAMA_HOST.replace(/^0\.0\.0\.0/, "127.0.0.1")) : DEFAULT_OLLAMA_URL; } catch { return DEFAULT_OLLAMA_URL; }
  }

  config() { return { baseUrl: this.baseUrl, custom: Boolean(this.settings.baseUrl), hasKey: Boolean(this.settings.apiKey) }; }

  // apiKey: string = new key, "" or null = remove, undefined = keep.
  async configure({ baseUrl, apiKey } = {}) {
    const next = { ...this.settings };
    const previousUrl = this.baseUrl;
    if (baseUrl !== undefined) next.baseUrl = baseUrl === null || String(baseUrl).trim() === "" ? null : normalizeBaseUrl(baseUrl);
    this.settings = next;
    if (apiKey !== undefined) next.apiKey = apiKey ? String(apiKey).trim().slice(0, 4096) || null : null;
    else if (next.apiKey && !keepsStoredKey(previousUrl, this.baseUrl)) next.apiKey = null;
    this.showCache.clear();
    await this.persist();
    return this.config();
  }

  async persist() {
    if (!this.file) return;
    const write = this.queue.then(async () => {
      await writeJsonAtomic(this.file, this.settings, { dirMode: 0o700 });
    });
    this.queue = write.catch(() => {});
    return write;
  }

  // Raw fetch Response: the body isn't read, init.signal is forwarded so cancellation propagates.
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
      throw error.name === "TimeoutError" ? fail(502, "Ollama is not responding.", "timeout") : fail(502, `Ollama unreachable (${error.cause?.code || error.message}).`, "unreachable");
    }
    const text = await response.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = null; }
    if (response.status === 401 || response.status === 403) throw fail(502, "Ollama rejected the key (unauthorized).", "auth");
    if (!response.ok) throw fail(response.status === 404 ? 404 : 502, body?.error || `Ollama responded ${response.status}.`);
    return body;
  }

  async status() {
    try {
      const body = await this.json("/api/version", {}, 3000);
      return { reachable: true, version: body?.version || null, reason: null, error: null };
    } catch (error) { return { reachable: false, version: null, reason: error.reason || "http", error: error.message }; }
  }

  // Is Ollama installed on this PC? Relevant only for a local address.
  async installation() {
    const local = isLocalUrl(this.baseUrl);
    let installed = false;
    if (local) {
      // Missing binary = ENOENT; any other failure (exit code, stopped service) means it is there.
      try { await this.run("ollama", ["--version"], { timeout: 4000 }); installed = true; } catch (error) { installed = error.code !== "ENOENT"; }
    }
    const setup = OLLAMA_SETUP[this.platform] || null;
    return { local, installed, platform: this.platform, install: setup?.install || null, start: setup?.start || null, download: OLLAMA_DOWNLOAD_URL };
  }

  // Starts an installed local Ollama as the Noyau user (no admin rights), so the admin clicks instead of typing a command.
  async start() {
    const install = await this.installation();
    if (!install.local) throw fail(409, "Ollama is not on this computer.");
    if (!install.installed) throw fail(409, "Ollama is not installed on this computer.");
    const before = await this.status();
    if (before.reachable) return before;
    const child = this.spawn("ollama", ["serve"], { detached: true, stdio: "ignore", env: { ...this.env, ...(this.baseUrl !== DEFAULT_OLLAMA_URL ? { OLLAMA_HOST: new URL(this.baseUrl).host } : {}) } });
    child.on?.("error", () => {});
    child.unref?.();
    for (let i = 0; i < 20; i += 1) {
      const status = await this.status();
      if (status.reachable) return status;
      await this.wait(500);
    }
    throw fail(502, "Ollama did not start. Check that it is installed correctly, then try again.");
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

  // Starts the download as a background task; progress is read with pullsView().
  startPull(rawName) {
    const name = validModelName(rawName);
    const current = this.pulls.get(name);
    if (current && current.state === "running") return this.pullView(current);
    const entry = { name, state: "running", status: "Connecting to Ollama…", completed: 0, total: 0, percent: null, error: null, startedAt: new Date(this.now()).toISOString(), finishedAt: null, controller: new AbortController(), layers: new Map() };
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
        let message = `Ollama responded ${response.status}.`;
        try { message = JSON.parse(text).error || message; } catch { /* plain text */ }
        return finish("error", { error: message, status: "Failed" });
      }
      const decoder = new TextDecoder();
      let buffer = "";
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let index;
        while ((index = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, index).trim();
          buffer = buffer.slice(index + 1);
          if (line && this.applyProgress(entry, line) === "error") return finish("error", { status: "Failed" });
        }
      }
      if (buffer.trim() && this.applyProgress(entry, buffer.trim()) === "error") return finish("error", { status: "Failed" });
      this.showCache.clear();
      if (entry.state === "running") finish(entry.status === "success" ? "done" : "error", entry.status === "success" ? { percent: 100, status: "Done" } : { error: entry.error || "Download interrupted.", status: "Failed" });
    } catch (error) {
      if (entry.controller.signal.aborted) return finish("cancelled", { status: "Canceled" });
      finish("error", { error: `Ollama unreachable (${error.cause?.code || error.message}).`, status: "Failed" });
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
    if (!entry || entry.state !== "running") throw fail(404, "No download in progress for this model.");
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

  // OpenCode config file (OPENCODE_CONFIG) declaring the installed Ollama models.
  async writeOpencodeConfig(file, models) {
    const options = { baseURL: `${this.baseUrl}/v1` };
    if (this.settings.apiKey) options.apiKey = this.settings.apiKey;
    const config = {
      $schema: "https://opencode.ai/config.json",
      provider: { ollama: { npm: "@ai-sdk/openai-compatible", name: "Ollama", options, models: Object.fromEntries(models.map((model) => [model.name, { name: model.name }])) } },
    };
    await writeJsonAtomic(file, config, { dirMode: 0o700 });
    return file;
  }
}
