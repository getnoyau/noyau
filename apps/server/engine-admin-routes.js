// SPDX-License-Identifier: AGPL-3.0-only
// Administration > Engines: per-engine enablement for the whole instance, Ollama (address, key, models, download). Admins only.
import os from "node:os";
import express from "express";
import { ENGINE_REGISTRY } from "./engine-registry.js";
import { pullCommand, suggestModels, validModelName } from "./ollama.js";

const OLLAMA_ENGINE = { id: "ollama", label: "Ollama", vendor: "Local models" };

export function engineAdminRoutes({ profiles, audit, enablement, ollama, detected, onOllamaChanged = async () => {}, totalMemory = () => os.totalmem() }) {
  // onOllamaChanged rereads Ollama (detection, OpenCode config): called before each view so "detected" is up to date.
  const router = express.Router();
  router.use((request, response, next) => (profiles.isAdmin(request.profile?.id) && !request.apiTokenId ? next() : response.status(403).json({ error: "Administrators only." })));
  const handle = (fn) => async (request, response, next) => {
    try { response.json(await fn(request, response)); } catch (error) {
      if (error.statusCode) return response.status(error.statusCode).json({ error: error.message });
      next(error);
    }
  };
  const log = (request, action, details = null) => audit?.record?.({ actorId: request.profile.id, action, targetId: null, details });
  const engines = () => [...ENGINE_REGISTRY, OLLAMA_ENGINE].map((engine) => ({
    id: engine.id,
    label: engine.label,
    vendor: engine.vendor || null,
    builtin: Boolean(engine.builtin),
    detected: Boolean(detected(engine.id)),
    enabled: enablement.enabled(engine.id),
    explicit: enablement.explicit(engine.id) !== null,
  }));

  const ollamaView = async () => {
    const status = await ollama.status();
    let models = [];
    let modelsError = null;
    if (status.reachable) {
      try { models = await ollama.listModels(); } catch (error) { modelsError = error.message; }
    }
    const gpu = await ollama.gpu();
    const vram = gpu.vramGb;
    // Without a usable GPU, Ollama runs on the CPU: half of the RAM is the reference.
    const ramGb = Math.round(totalMemory() / 1024 ** 3);
    const capacity = vram ?? (ramGb ? Math.floor(ramGb / 2) : null);
    const config = ollama.config();
    return {
      enabled: enablement.enabled("ollama"),
      config,
      status,
      models,
      modelsError,
      vram,
      gpu,
      ramGb,
      mode: vram ? "gpu" : capacity ? "cpu" : null,
      installation: status.reachable ? null : await ollama.installation(),
      suggestions: suggestModels(capacity, models.map((model) => model.name)),
      pulls: ollama.pullsView().map((pull) => ({ ...pull, command: pullCommand(pull.name, config.baseUrl) })),
      command: pullCommand("<model>", config.baseUrl),
      pullPrefix: pullCommand("", config.baseUrl).trimEnd(),
    };
  };

  router.get("/engines", handle(async () => { await onOllamaChanged(); return { engines: engines(), ollama: await ollamaView() }; }));

  router.put("/engines/:id", handle(async (request) => {
    const id = request.params.id;
    if (!engines().some((engine) => engine.id === id)) throw Object.assign(new Error("Unknown engine."), { statusCode: 404 });
    const value = request.body?.enabled;
    if (value !== null && typeof value !== "boolean") throw Object.assign(new Error("enabled: expected true, false, or null."), { statusCode: 400 });
    const enabled = await enablement.set(id, value);
    await log(request, enabled ? "engine.enabled" : "engine.disabled", { engine: id });
    if (id === "ollama") await onOllamaChanged();
    return { engines: engines() };
  }));

  // ?refresh=1 (open, Recheck): rereads detection; download progress polling skips it.
  router.get("/ollama", handle(async (request) => { if (request.query.refresh) await onOllamaChanged(); return ollamaView(); }));

  router.put("/ollama", handle(async (request) => {
    const input = request.body || {};
    const config = await ollama.configure({ baseUrl: input.baseUrl, apiKey: input.apiKey });
    await log(request, "ollama.configured", { baseUrl: config.baseUrl, hasKey: config.hasKey });
    await onOllamaChanged();
    return ollamaView();
  }));

  router.post("/ollama/pull", handle(async (request) => {
    const name = validModelName(request.body?.name);
    const pull = ollama.startPull(name);
    await log(request, "ollama.pull", { model: name });
    ollama.pulls.get(name)?.promise?.then(() => onOllamaChanged()).catch(() => {});
    return { pull: { ...pull, command: pullCommand(name, ollama.config().baseUrl) } };
  }));

  router.post("/ollama/start", handle(async (request) => {
    const status = await ollama.start();
    await log(request, "ollama.started", {});
    await onOllamaChanged();
    return { status };
  }));

  router.post("/ollama/pull/cancel", handle(async (request) => ({ pull: ollama.cancelPull(request.body?.name) })));

  router.post("/ollama/pull/dismiss", handle(async (request) => { ollama.dismissPull(request.body?.name); return { ok: true }; }));

  router.post("/ollama/remove", handle(async (request) => {
    const name = validModelName(request.body?.name);
    const result = await ollama.removeModel(name);
    await log(request, "ollama.removed", { model: name });
    await onOllamaChanged();
    return result;
  }));

  return router;
}
