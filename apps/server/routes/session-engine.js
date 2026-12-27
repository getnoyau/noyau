// SPDX-License-Identifier: AGPL-3.0-only
import { createRouter } from "./router.js";
import { engineOf, modelAllowed } from "../agent-restrictions.js";
import { applyAntigravityLiveModel } from "../antigravity-live-model.js";
import { applyClaudeLiveModel } from "../claude-live-model.js";
import { applyCodexLiveModel } from "../codex-live-model.js";
import { composeModel, currentSelection, defaultModelEntry, transcriptTurn, unknownModelMessage } from "../engine-catalog.js";
import { validSessionId } from "../tmux.js";

export function sessionEngineRoutes({ engineCatalog, engineUpdates, inputGate, liveModelBlocker, primaryProfileId, relaunchAgent, relaunchBlocker, sessionVisible, sessionWritable, store, tmux }) {
  const router = createRouter();
  const modelBlocker = liveModelBlocker || relaunchBlocker;
  // Claude does not report its default model: the last one seen in a transcript stands in for it.
  let lastClaudeDefault = null;
  async function engineChoices(session, engine) {
    const { models, defaults } = await engineChoicesBase(session, engine);
    return { models, defaults };
  }
  async function engineChoicesBase(session, engine) {
    const { models, defaults } = await engineCatalog.options(engine);
    const sameEngine = engineOf(session?.assistant) === engine;
    const activeModel = sameEngine ? session.model : null;
    if (engine === "claude" && sameEngine && session.claudeAccountId && !activeModel) {
      const family = await transcriptFamily(session, models);
      return { models, defaults: { label: family?.label || null, effort: null } };
    }
    if (engine !== "claude" || activeModel || defaults.label) return { models, defaults };
    const family = sameEngine ? await transcriptFamily(session, models) : null;
    if (family) lastClaudeDefault = family.label;
    return { models, defaults: { ...defaults, label: family?.label || lastClaudeDefault } };
  }

  router.get("/api/sessions/:id/engine-options", async (request, response, next) => {
    try {
      const id = request.params.id;
      if (!validSessionId(id) || !sessionWritable(request.profile.id, id)) { const seen = validSessionId(id) && sessionVisible(request.profile.id, id); return response.status(seen ? 403 : 404).json({ error: seen ? "This agent is shared with you as read-only." : "Agent not found." }); }
      const current = store.get(id);
      const requestedEngine = request.query?.engine ? engineOf(String(request.query.engine)) : null;
      const engine = requestedEngine || engineOf(current?.assistant);
      if (!engine || (!requestedEngine && current.assistant === "claude-design")) return response.json({ models: [] });
      const loadCatalog = async (targetEngine) => {
        const { models, defaults } = await engineChoices(current, targetEngine);
        const allowed = models.filter((model) => modelAllowed(current.restrictions, targetEngine, composeModel(model, model.efforts[0])));
        return { models: allowed, defaults: { ...defaults, modelId: defaultModelEntry(models, defaults)?.id || null } };
      };
      const allEngines = ["claude", "codex", "antigravity"];
      const entries = await Promise.all(allEngines.map(async (item) => [item, await loadCatalog(item).catch(() => ({ models: [], defaults: {} }))]));
      const catalogs = Object.fromEntries(entries);
      const active = catalogs[engine] || await loadCatalog(engine);
      const selection = requestedEngine && requestedEngine !== engineOf(current?.assistant)
        ? { model: null, effort: active.defaults?.effort || null, label: defaultModelEntry(active.models, active.defaults)?.label || active.defaults?.label || null, defaultEffort: active.defaults?.effort || null }
        : currentSelection(active.models, current, engine, active.defaults, engine === "claude" ? await transcriptTurn(current.transcriptPath).catch(() => null) : null);
      response.json({ models: active.models, defaults: active.defaults, catalogs, current: { ...selection, ...(engine === "claude" ? { accountId: current.claudeAccountId || null, autoClaudeSwitch: current.autoClaudeSwitch !== false } : {}) } });
    } catch (error) { next(error); }
  });

  router.post("/api/sessions/:id/engine-options", async (request, response, next) => {
    try {
      const id = request.params.id;
      if (!validSessionId(id) || !sessionWritable(request.profile.id, id)) { const seen = validSessionId(id) && sessionVisible(request.profile.id, id); return response.status(seen ? 403 : 404).json({ error: seen ? "This agent is shared with you as read-only." : "Agent not found." }); }
      const current = store.get(id);
      const engine = engineOf(current?.assistant);
      if (!engine || current.assistant === "claude-design") return response.status(400).json({ error: "This terminal does not support model selection." });
      if (current.autonomy?.enabled) return response.status(409).json({ error: "The autonomy level determines this agent's model." });
      const { models, defaults } = await engineChoices(current, engine);
      const wanted = request.body?.model ? models.find((model) => model.id === String(request.body.model)) : null;
      if (request.body?.model && !wanted) return response.status(400).json({ error: unknownModelMessage(engine, models, String(request.body.model).slice(0, 100)) });
      const level = request.body?.effort ? String(request.body.effort) : null;
      const base = wanted || defaultModelEntry(models, defaults);
      if (level && base && !base.efforts.includes(level)) return response.status(400).json({ error: "This effort level is unavailable for this model." });
      // Antigravity carries effort only in the model id: the default model becomes explicit.
      const model = wanted ? composeModel(wanted, level) : base?.composed && level ? composeModel(base, level) : null;
      if (model && !modelAllowed(current.restrictions, engine, model)) return response.status(403).json({ error: "This model is not allowed for this agent." });
      if (engine === "claude") {
        if (!model && current.restrictions?.models?.claude?.length) return response.status(403).json({ error: "Select an allowed model explicitly for this agent." });
        if (inputGate.busy(id) || tmux.submitQueues?.has(id)) return response.status(409).json({ error: "Input or submission in progress. Try again shortly." });
        try {
          await tmux.withSubmitLock(id, async () => {
            const blocker = await modelBlocker(id);
            if (blocker) throw new Error(blocker);
            if (inputGate.busy(id)) throw new Error("Input in progress. Try again shortly.");
            await applyClaudeLiveModel({ tmux, id, model, effort: level });
            await store.set(id, { ...store.get(id), ...chosenModel(model, engine, level) });
          });
        } catch (error) { return response.status(409).json({ error: error.message }); }
        return response.json({ ok: true, restarted: false });
      }
      if (engine === "codex" && (await tmux.list()).some((session) => session.id === id)) {
        if (!base) return response.status(400).json({ error: "Select a model explicitly: the Codex default is unavailable." });
        if (!modelAllowed(current.restrictions, engine, base.id)) return response.status(403).json({ error: "This model is not allowed for this agent." });
        if (inputGate.busy(id) || tmux.submitQueues?.has(id)) return response.status(409).json({ error: "Input or submission in progress. Try again shortly." });
        try {
          await tmux.withSubmitLock(id, async () => {
            const blocker = await modelBlocker(id);
            if (blocker) throw new Error(blocker);
            if (inputGate.busy(id)) throw new Error("Input in progress. Try again shortly.");
            const effort = level || (!wanted && base.efforts.includes(defaults.effort) ? defaults.effort : base.defaultEffort);
            await applyCodexLiveModel({ tmux, id, model: base.id, label: base.label, effort });
            await store.set(id, { ...store.get(id), ...chosenModel(model, engine, level) });
          });
        } catch (error) { return response.status(409).json({ error: error.message }); }
        return response.json({ ok: true, restarted: false });
      }
      // A sleeping Antigravity agent picks the model up when it wakes: no relaunch just for that.
      if (engine === "antigravity" && current.hibernatedAt) {
        await store.set(id, { ...current, ...chosenModel(model, engine, level) });
        return response.json({ ok: true, restarted: false });
      }
      // Antigravity running: same live switch as typing /model, the conversation and its context stay.
      if (engine === "antigravity" && model && (await tmux.list()).some((session) => session.id === id)) {
        if (inputGate.busy(id) || tmux.submitQueues?.has(id)) return response.status(409).json({ error: "Input or submission in progress. Try again shortly." });
        try {
          await tmux.withSubmitLock(id, async () => {
            const blocker = await modelBlocker(id);
            if (blocker) throw new Error(blocker);
            await applyAntigravityLiveModel({ tmux, id, model, label: (wanted || base)?.label });
            await store.set(id, { ...store.get(id), ...chosenModel(model, engine, level) });
          });
        } catch (error) { return response.status(409).json({ error: error.message }); }
        return response.json({ ok: true, restarted: false });
      }
      const blocker = await relaunchBlocker(id);
      if (blocker) return response.status(409).json({ error: blocker });
      await store.set(id, { ...current, ...chosenModel(model, engine, level) });
      response.json({ ok: true, ...await relaunchAgent(id) });
    } catch (error) { next(error); }
  });

  router.post("/api/sessions/:id/engine-refresh", async (request, response, next) => {
    try {
      const id = request.params.id;
      if (!validSessionId(id) || !sessionWritable(request.profile.id, id)) { const seen = validSessionId(id) && sessionVisible(request.profile.id, id); return response.status(seen ? 403 : 404).json({ error: seen ? "This agent is shared with you as read-only." : "Agent not found." }); }
      const engine = engineOf(store.get(id)?.assistant);
      if (!engine || !engineUpdates.view(engine)) return response.status(400).json({ error: "This engine does not support updates." });
      const installed = request.profile.id === primaryProfileId && engineUpdates.view(engine).available ? await engineUpdates.install(engine) : null;
      const blocker = await relaunchBlocker(id);
      if (blocker) return response.json({ ok: true, installed, restarted: false, reason: blocker });
      response.json({ ok: true, installed, restarted: true, ...await relaunchAgent(id) });
    } catch (error) { next(error); }
  });

  return router;
}

// modelSince dates the choice: older turns of the transcript no longer speak for the model.
const chosenModel = (model, engine, level) => ({ model, modelSince: new Date().toISOString(), engineEffort: level ? { engine, level } : null });

// The catalog model whose id appears in the model the transcript last used.
async function transcriptFamily(session, models) {
  const used = (await transcriptTurn(session.transcriptPath).catch(() => null))?.model;
  if (!used) return null;
  return models.find((model) => used.includes(model.id)) || null;
}
