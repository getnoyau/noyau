// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";

// /api/map : the agent map of a project, its scans and overrides, and messages sent to an agent from it.
export function mapRoutes({ agentMap, tmux, reviveAgent, scopedProjects, projectWritable, sessionVisible, sessionWritable }) {
  const router = express.Router();

  function mapRequest(request, project = request.query.project, { write = false } = {}) {
    const visibleProjects = scopedProjects(request.profile.id);
    const projectId = String(project || "");
    if (!visibleProjects[projectId]) throw Object.assign(new Error("Project not found."), { statusCode: 404 });
    if (write && !projectWritable(request.profile.id, projectId)) throw Object.assign(new Error("Read-only access."), { statusCode: 403 });
    return { projectId, window: request.query.window === "7d" ? "7d" : "24h", visibleProjects, viewer: request.profile.id, sessionVisible: (id) => sessionVisible(request.profile.id, id) };
  }

  router.get("/api/map", async (request, response, next) => {
    try {
      const { chats, ...snapshot } = await agentMap.snapshot(mapRequest(request));
      response.json(snapshot);
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/map/exchanges", async (request, response, next) => {
    try {
      const visibleProjects = scopedProjects(request.profile.id);
      const raw = String(request.query.project || "all");
      if (raw !== "all" && !visibleProjects[raw]) throw Object.assign(new Error("Project not found."), { statusCode: 404 });
      const exchanges = await agentMap.exchanges({
        projectId: raw === "all" ? null : raw,
        window: request.query.window === "7d" ? "7d" : "24h",
        agentId: request.query.agent ? String(request.query.agent) : null,
        visibleProjects,
        viewer: request.profile.id,
        sessionVisible: (id) => sessionVisible(request.profile.id, id),
      });
      response.json({ exchanges, generatedAt: new Date().toISOString() });
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/map/node", async (request, response, next) => {
    try {
      const snapshot = await agentMap.snapshot(mapRequest(request));
      const node = snapshot.nodes.find((item) => item.id === String(request.query.node || ""));
      if (!node) throw Object.assign(new Error("Node not found."), { statusCode: 404 });
      const details = await agentMap.nodeDetails(node, snapshot.window);
      response.json({ node, chat: snapshot.chats.get(node.id) || [], ...details });
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/map/scan", async (request, response, next) => {
    try {
      const { projectId } = mapRequest(request);
      response.json(agentMap.scanStatus(projectId));
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/map/scan", async (request, response, next) => {
    try {
      const context = mapRequest(request, request.body?.project, { write: true });
      agentMap.startScan(context.projectId, context);
      response.json(agentMap.scanStatus(context.projectId));
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/map/scan/apply", async (request, response, next) => {
    try {
      const { projectId } = mapRequest(request, request.body?.project, { write: true });
      response.json(await agentMap.applyScan(projectId));
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/map/override", async (request, response, next) => {
    try {
      const { projectId } = mapRequest(request, request.body?.project, { write: true });
      const node = String(request.body?.node || "");
      if (!node || node.length > 300) throw Object.assign(new Error("Node required."), { statusCode: 400 });
      response.json({ override: await agentMap.setOverride(projectId, node, request.body?.fields || {}) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/map/agents/:id/message", async (request, response, next) => {
    try {
      let id = String(request.params.id);
      id = await reviveAgent(id, request.profile.id) || id;
      const text = String(request.body?.message || "").trim().slice(0, 20_000);
      if (!text) throw Object.assign(new Error("Message required."), { statusCode: 400 });
      if (!sessionVisible(request.profile.id, id)) throw Object.assign(new Error("Agent not found."), { statusCode: 404 });
      if (!sessionWritable(request.profile.id, id)) throw Object.assign(new Error("Read-only access."), { statusCode: 403 });
      if (!(await tmux.list()).some((session) => session.id === id)) throw Object.assign(new Error("Agent stopped."), { statusCode: 409 });
      const held = Boolean(tmux.inputGate?.busy(id));
      // A person's message: refused at once when a menu or a question covers the composer. Only their own draft delays it.
      const delivery = tmux.submit(id, text, { force: !held, byPerson: true, durable: true, isAnswered: () => held, sender: { profileId: request.profile.id } });
      if (held) {
        delivery.catch((error) => console.warn(`[map] deferred message to ${id} not delivered: ${error.message}`));
        await tmux.outbox?.saved();
      } else await delivery;
      agentMap.invalidate();
      response.json({ success: true, held });
    } catch (error) {
      next(error);
    }
  });
  return router;
}
