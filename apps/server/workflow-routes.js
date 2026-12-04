// SPDX-License-Identifier: AGPL-3.0-only
// API routes for durable scripted workflows.

export function registerWorkflowRoutes(app, { engine, isPrimary = () => true }) {
  app.get("/api/workflows", async (request, response, next) => {
    try {
      // Runs and store hold the PC owner's data: never shown to another profile.
      if (!isPrimary(request)) return response.json({ definitions: [], runs: [], store: {} });
      await engine.reloadDefinitions();
      response.json({
        definitions: engine.listDefinitions(),
        runs: engine.listRuns({
          status: request.query.status || undefined,
          tag: request.query.tag || undefined,
          subject: request.query.subject || undefined,
        }),
        store: engine.store,
      });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/workflows/:name/start", async (request, response, next) => {
    try {
      if (!isPrimary(request)) return response.status(403).json({ error: "Only the primary profile can perform this action." });
      const run = await engine.start(request.params.name, {
        input: request.body?.input || {},
        key: request.body?.key || null,
        subject: request.body?.subject || null,
      });
      response.status(201).json({ run });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/workflows/runs/:id/signal", async (request, response, next) => {
    try {
      if (!isPrimary(request)) return response.status(403).json({ error: "Only the primary profile can perform this action." });
      const run = await engine.signal(request.params.id, request.body || {});
      response.json({ run });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/workflows/runs/:id/resume", async (request, response, next) => {
    try {
      if (!isPrimary(request)) return response.status(403).json({ error: "Only the primary profile can perform this action." });
      const run = await engine.resume(request.params.id);
      response.json({ run });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/workflows/runs/:id/cancel", async (request, response, next) => {
    try {
      if (!isPrimary(request)) return response.status(403).json({ error: "Only the primary profile can perform this action." });
      const run = await engine.cancel(request.params.id, request.body?.reason);
      response.json({ run });
    } catch (error) {
      next(error);
    }
  });

  app.put("/api/workflows/store/:key", async (request, response, next) => {
    try {
      if (!isPrimary(request)) return response.status(403).json({ error: "Only the primary profile can perform this action." });
      if (!/^[\w.-]{1,80}$/.test(request.params.key) || ["__proto__", "constructor", "prototype"].includes(request.params.key)) return response.status(400).json({ error: "Invalid key." });
      engine.store[request.params.key] = request.body?.value;
      await engine.saveState();
      response.json({ ok: true, key: request.params.key, value: engine.store[request.params.key] });
    } catch (error) {
      next(error);
    }
  });
}
