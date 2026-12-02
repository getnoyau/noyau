#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Worker IA Noyau : à lancer sur un PC de calcul (GPU). Expose /health, /run (asynchrone), /jobs/<id>.
// Usage : node noyau-ai-worker.mjs [--config ~/.config/noyau-ai-worker.json]
// Jeton : variable NOYAU_AI_WORKER_TOKEN ou fichier "tokenFile" de la config (jamais dans la config elle-même).
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const home = (value) => String(value || "").replace(/^~(?=\/|$)/, os.homedir());
const argIndex = process.argv.indexOf("--config");
const configPath = home(argIndex > 0 ? process.argv[argIndex + 1] : "~/.config/noyau-ai-worker.json");
const config = JSON.parse(await fs.readFile(configPath, "utf8"));
const token = (process.env.NOYAU_AI_WORKER_TOKEN || (config.tokenFile ? await fs.readFile(home(config.tokenFile), "utf8") : "")).trim();
if (!token) { console.error("Jeton manquant : NOYAU_AI_WORKER_TOKEN ou tokenFile."); process.exit(1); }
const MAX_BODY = 180 * 1024 * 1024;
const MAX_INPUT = 20 * 1024 * 1024;
const KEEP_MS = 60 * 60_000;
const IMAGE = /\.(png|jpe?g|webp|wav|mp3|flac|txt|json)$/i;
const comfy = String(config.comfyui || "http://127.0.0.1:8188").replace(/\/+$/, "");
const capabilities = config.capabilities || {};

const jobs = new Map();
const queue = [];
let current = null;

const sameToken = (header) => {
  const given = Buffer.from(String(header || "").replace(/^Bearer\s+/i, ""));
  const expected = Buffer.from(token);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
};
const send = (response, status, body) => { response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); response.end(JSON.stringify(body)); };
const readBody = (request) => new Promise((resolve, reject) => {
  const chunks = []; let size = 0;
  request.on("data", (chunk) => { size += chunk.length; if (size > MAX_BODY) { reject(Object.assign(new Error("Requête trop lourde."), { status: 413 })); request.destroy(); } else chunks.push(chunk); });
  request.on("end", () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); } catch { reject(Object.assign(new Error("JSON invalide."), { status: 400 })); } });
  request.on("error", reject);
});
// Paramètres passés en argv (sans shell) : on refuse quand même les caractères exotiques.
const paramValue = (value) => { const text = String(value); if (!/^[\w .,:@%+\-/'"!?()éèêàâîôûçÉÈÀ]{0,2000}$/u.test(text)) throw new Error(`Paramètre refusé : ${text.slice(0, 40)}`); return text; };

async function runCommand(spec, job, dir) {
  const inputs = job.inputs;
  const values = { ...(spec.defaults || {}), ...job.params };
  const outDir = path.join(dir, "out"); await fs.mkdir(outDir);
  const output = path.join(outDir, spec.output || "output.png");
  const argv = spec.command.map((part) => part.replace(/\{(\w+)\}/g, (_, key) => {
    if (key === "input") return inputs.find((input) => input.role !== "mask")?.path || "";
    if (key === "mask") return inputs.find((input) => input.role === "mask")?.path || "";
    if (key === "output") return output;
    if (key === "outdir") return outDir;
    if (values[key] === undefined) throw new Error(`Paramètre manquant : ${key}`);
    return paramValue(values[key]);
  }));
  await new Promise((resolve, reject) => {
    const child = spawn(home(argv[0]), argv.slice(1), { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
    job.kill = () => child.kill("SIGTERM");
    let tail = ""; const keep = (chunk) => { tail = (tail + chunk).slice(-800); };
    child.stdout.on("data", keep); child.stderr.on("data", keep);
    child.on("error", reject);
    child.on("exit", (code) => code === 0 ? resolve() : reject(new Error(`Commande en échec (${code}) : ${tail.trim().split("\n").pop() || ""}`)));
  });
  const names = (await fs.readdir(outDir)).filter((name) => IMAGE.test(name));
  return Promise.all(names.map(async (name) => ({ name, base64: (await fs.readFile(path.join(outDir, name))).toString("base64") })));
}

async function comfyFetch(pathname, options = {}) {
  const response = await fetch(`${comfy}${pathname}`, options);
  if (!response.ok) throw new Error(`ComfyUI ${pathname} : ${response.status} ${(await response.text()).slice(0, 300)}`);
  return response;
}

// Workflow ComfyUI au format API ; les chaînes "{{prompt}}", "{{image}}", "{{mask}}", "{{seed}}"… sont remplacées.
async function runComfy(spec, job) {
  const values = { seed: crypto.randomInt(0, 2 ** 31), ...(spec.defaults || {}), ...job.params };
  let images = 0;
  for (const input of job.inputs) {
    const form = new FormData();
    form.append("image", new Blob([await fs.readFile(input.path)]), `noyau-${job.id}-${input.name}`);
    form.append("overwrite", "true");
    const uploaded = await (await comfyFetch("/upload/image", { method: "POST", body: form })).json();
    const key = input.role === "mask" ? "mask" : (images += 1) === 1 ? "image" : `image${images}`;
    values[key] = uploaded.subfolder ? `${uploaded.subfolder}/${uploaded.name}` : uploaded.name;
  }
  const fill = (node) => {
    if (typeof node === "string") {
      const whole = node.match(/^\{\{(\w+)\}\}$/);
      if (whole) { if (values[whole[1]] === undefined) throw new Error(`Paramètre manquant : ${whole[1]}`); const value = values[whole[1]]; return typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value) && whole[1] !== "prompt" ? Number(value) : value; }
      return node.replace(/\{\{(\w+)\}\}/g, (_, key) => { if (values[key] === undefined) throw new Error(`Paramètre manquant : ${key}`); return String(values[key]); });
    }
    if (Array.isArray(node)) return node.map(fill);
    if (node && typeof node === "object") return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, fill(value)]));
    return node;
  };
  const workflow = fill(JSON.parse(await fs.readFile(home(spec.workflow), "utf8")));
  const { prompt_id: promptId } = await (await comfyFetch("/prompt", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: workflow, client_id: `noyau-${job.id}` }) })).json();
  job.kill = () => { void fetch(`${comfy}/interrupt`, { method: "POST" }).catch(() => {}); };
  const deadline = Date.now() + (spec.timeoutSec || 900) * 1000;
  for (;;) {
    if (job.canceled) throw new Error("Annulé.");
    if (Date.now() > deadline) throw new Error("ComfyUI n'a pas fini à temps.");
    await new Promise((resolve) => { setTimeout(resolve, 1500); });
    const history = (await (await comfyFetch(`/history/${promptId}`)).json())[promptId];
    if (!history) continue;
    if (history.status?.status_str === "error") throw new Error(`ComfyUI : ${JSON.stringify(history.status.messages?.at(-1) || "erreur").slice(0, 300)}`);
    const files = Object.values(history.outputs || {}).flatMap((output) => [...(output.images || []), ...(output.audio || [])]).filter((file) => file.type === "output");
    if (!history.status?.completed && !files.length) continue;
    return Promise.all(files.map(async (file) => {
      const query = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder || "", type: file.type });
      return { name: file.filename, base64: Buffer.from(await (await comfyFetch(`/view?${query}`)).arrayBuffer()).toString("base64") };
    }));
  }
}

async function pump() {
  if (current || !queue.length) return;
  current = queue.shift();
  const job = current;
  job.status = "running"; job.startedAt = Date.now();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-ai-"));
  try {
    for (const [index, input] of job.rawInputs.entries()) {
      const name = String(input.name || `input-${index + 1}.png`).replace(/[^\w.-]+/g, "_").replace(/^\.+/, "") || `input-${index + 1}`;
      const data = Buffer.from(String(input.base64 || ""), "base64");
      if (data.length > MAX_INPUT) throw new Error("Fichier d'entrée trop lourd (20 Mo maximum).");
      const file = path.join(dir, name); await fs.writeFile(file, data);
      job.inputs.push({ name, role: input.role || "image", path: file });
    }
    delete job.rawInputs;
    const spec = capabilities[job.capability];
    job.outputs = spec.type === "comfyui" ? await runComfy(spec, job) : await runCommand(spec, job, dir);
    if (!job.outputs.length) throw new Error("Aucun fichier produit.");
    job.status = "done";
  } catch (error) {
    job.status = job.canceled ? "canceled" : "failed"; job.error = String(error.message || error).slice(0, 500);
  } finally {
    job.finishedAt = Date.now(); job.inputs = []; job.kill = null; current = null;
    await fs.rm(dir, { recursive: true, force: true });
    void pump();
  }
}

setInterval(() => { for (const [id, job] of jobs) if (job.finishedAt && Date.now() - job.finishedAt > KEEP_MS) jobs.delete(id); }, 60_000).unref();

const server = http.createServer(async (request, response) => {
  try {
    if (!sameToken(request.headers.authorization)) return send(response, 401, { error: "Jeton invalide." });
    const url = new URL(request.url, "http://worker");
    if (request.method === "GET" && url.pathname === "/health") return send(response, 200, { name: config.name || os.hostname(), capabilities: Object.keys(capabilities), busy: Boolean(current), queued: queue.length });
    if (request.method === "POST" && url.pathname === "/run") {
      const body = await readBody(request);
      if (!capabilities[body.capability]) return send(response, 422, { error: `Capacité inconnue : ${body.capability}` });
      const job = { id: crypto.randomUUID(), capability: body.capability, params: body.params || {}, rawInputs: Array.isArray(body.inputs) ? body.inputs.slice(0, 8) : [], inputs: [], status: "queued", createdAt: Date.now() };
      jobs.set(job.id, job); queue.push(job); void pump();
      return send(response, 202, { job_id: job.id });
    }
    const match = url.pathname.match(/^\/jobs\/([\w-]+)$/);
    const job = match && jobs.get(match[1]);
    if (match && !job) return send(response, 404, { error: "Travail inconnu." });
    if (job && request.method === "GET") {
      const body = { status: job.status, error: job.error || null, position: job.status === "queued" ? queue.indexOf(job) + 1 : null };
      if (job.status === "done") body.outputs = job.outputs;
      return send(response, 200, body);
    }
    if (job && request.method === "DELETE") {
      job.canceled = true;
      const index = queue.indexOf(job);
      if (index >= 0) { queue.splice(index, 1); Object.assign(job, { status: "canceled", finishedAt: Date.now() }); }
      job.kill?.();
      return send(response, 200, { ok: true });
    }
    send(response, 404, { error: "Route inconnue." });
  } catch (error) {
    send(response, error.status || 500, { error: error.message });
  }
});
server.listen(Number(config.port) || 8790, config.listen || "127.0.0.1", () => console.log(`[noyau-ai-worker] ${config.name || os.hostname()} sur ${config.listen || "127.0.0.1"}:${config.port || 8790} — ${Object.keys(capabilities).join(", ")}`));
