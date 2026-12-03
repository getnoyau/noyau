// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import express from "express";

// /api/ai : shared AI workers. Agents submit jobs and Noyau picks the worker (GPU PC, local, agy as a fallback).
// svgSandbox: CSP sent with job outputs, so a returned SVG or HTML cannot run anything.
export function aiWorkerRoutes({ aiWorkers, sessions, projects, isAdmin, validSessionId, sessionOwned, svgSandbox }) {
  const router = express.Router();
  const aiRoute = (work) => async (request, response, next) => {
    if (request.apiTokenId) return response.status(403).json({ error: "Les workers IA ne sont pas accessibles avec un jeton API." });
    try { response.set("Cache-Control", "no-store").json(await work(request, response)); }
    catch (error) { if (error.statusCode) return response.status(error.statusCode).json({ error: error.message }); next(error); }
  };
  const aiCaller = (request) => {
    const id = request.headers["x-noyau-caller"];
    // The header only names an agent of the caller's own account; an agent token always speaks for itself.
    const callerId = request.agentSessionId || (id && validSessionId(String(id)) && sessionOwned(request.profile.id, String(id)) ? String(id) : null);
    const meta = callerId ? sessions.get(callerId) : null;
    const project = meta?.projectId ? projects.get(meta.projectId) : null;
    return { agent: meta ? meta.name || id : (id || request.agentSessionId ? null : "fondateur"), project: project?.name || null, isAgent: Boolean(id || request.agentSessionId) };
  };
  // Le registre se gère depuis l'interface ; un agent peut le lire mais pas le modifier.
  // Les workers IA servent toute la machine : seul un admin les règle, et jamais par l'intermédiaire d'un agent.
  const aiInstanceAdmin = (request) => { if (!isAdmin(request.profile.id)) throw Object.assign(new Error("Réservé aux administrateurs."), { statusCode: 403 }); };
  const aiAdmin = (request) => { aiInstanceAdmin(request); if (aiCaller(request).isAgent) throw Object.assign(new Error("Seul le fondateur gère les workers IA (Réglages)."), { statusCode: 403 }); };
  router.get("/api/ai/workers", aiRoute(async () => ({ workers: await aiWorkers.listWorkers() })));
  router.post("/api/ai/workers", aiRoute((request) => { aiAdmin(request); return aiWorkers.saveWorker(request.body || {}); }));
  router.delete("/api/ai/workers/:id", aiRoute((request) => { aiAdmin(request); return aiWorkers.removeWorker(request.params.id); }));
  router.post("/api/ai/workers/:id/check", aiRoute((request) => { aiInstanceAdmin(request); return aiWorkers.checkWorker(request.params.id); }));
  router.get("/api/ai/jobs", aiRoute(async (request) => ({ jobs: await aiWorkers.listJobs(request.profile.id) })));
  router.post("/api/ai/jobs", aiRoute((request) => { const caller = aiCaller(request); const body = request.body || {}; return aiWorkers.submit({ capability: body.capability, params: body.params, inputs: body.inputs || [], priority: body.priority, worker: body.worker || null, noFallback: Boolean(body.noFallback), profileId: request.profile.id, project: caller.project, agent: caller.agent }); }));
  router.get("/api/ai/jobs/:id", aiRoute(async (request) => aiWorkers.publicJob(await aiWorkers.getJob(request.params.id, request.profile.id))));
  router.post("/api/ai/jobs/:id/cancel", aiRoute((request) => aiWorkers.cancel(request.params.id, request.profile.id)));
  router.get("/api/ai/jobs/:id/outputs/:name", async (request, response, next) => {
    if (request.apiTokenId) return response.status(403).json({ error: "Les workers IA ne sont pas accessibles avec un jeton API." });
    try { const data = await aiWorkers.output(request.params.id, request.params.name, request.profile.id); response.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": svgSandbox }).type(/^\.(png|jpe?g|webp|gif|avif|mp3|wav|ogg|mp4|webm|json|txt)$/i.test(path.extname(request.params.name)) ? path.extname(request.params.name) : "application/octet-stream").send(data); }
    catch (error) { if (error.statusCode) return response.status(error.statusCode).json({ error: error.message }); next(error); }
  });
  return router;
}
