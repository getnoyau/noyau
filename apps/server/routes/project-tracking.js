// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import { createRouter } from "./router.js";
import { sendConfined } from "../safe-file.js";
import { specPrompt } from "../spec-state.js";

// Days shown by the project planning.
const PLANNING_DAYS = 3;

export function projectTrackingRoutes({ agentCommunication, autonomousAgents, moduleOwned, moduleService, projectChat, projectVisible, projectWritable, requireProject, root, scopedProjects, sessionWritable, startFromSpec = null, trackingService }) {
  const router = createRouter();
  router.get("/api/projects/:id/chat", async (request, response, next) => {
    try {
      if (!projectVisible(request.profile.id, request.params.id)) return response.status(404).json({ error: "Project not found." });
      response.json(await projectChat.view(request.params.id));
    } catch (error) { next(error); }
  });
  router.post("/api/projects/:id/chat", async (request, response, next) => {
    try {
      requireProject(request, "write");
      const { messages, pending } = await projectChat.send(request.params.id, request.body?.text, { author: request.profile.name || request.profile.id, backend: request.body?.backend || "auto" });
      response.status(202).json({ messages, pending });
    } catch (error) {
      if (error.status) return response.status(error.status).json({ error: error.message });
      next(error);
    }
  });
  router.delete("/api/projects/:id/chat", async (request, response, next) => {
    try {
      requireProject(request, "write");
      await projectChat.clear(request.params.id);
      response.json({ messages: [], pending: false });
    } catch (error) {
      if (error.status) return response.status(error.status).json({ error: error.message });
      next(error);
    }
  });

  router.get("/api/projects/:id/planning", async (request, response, next) => {
    try {
      if (!scopedProjects(request.profile.id)[request.params.id]) throw Object.assign(new Error("Project not found."), { statusCode: 404 });
      const days = Math.min(Math.max(Number(request.query.days) || 3, 1), 14);
      response.json(await moduleService.planning(request.params.id, { days }));
    } catch (error) {
      next(error);
    }
  });

  // Per-agent tracking pages: agents write through scripts/noyau-board.mjs, the founder reads them and settles decisions.
  function trackingProject(request) {
    return requireProject(request, request.method === "GET" ? "read" : "write");
  }

  router.get("/api/projects/:id/tracking", async (request, response, next) => {
    try {
      response.json(await trackingService.list(trackingProject(request)));
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/projects/:id/tracking/:board", async (request, response, next) => {
    try {
      response.json(await trackingService.get(trackingProject(request), request.params.board));
    } catch (error) {
      next(error);
    }
  });

  router.put("/api/projects/:id/tracking/:board", async (request, response, next) => {
    try {
      const { title, objective, kpis, agentId, agentName } = request.body || {};
      response.json(await trackingService.set(trackingProject(request), request.params.board, { title, objective, kpis, agentId, agentName }));
    } catch (error) {
      next(error);
    }
  });

  router.delete("/api/projects/:id/tracking/:board", async (request, response, next) => {
    try {
      await trackingService.remove(trackingProject(request), request.params.board);
      response.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  router.put("/api/projects/:id/tracking/:board/kpis", async (request, response, next) => {
    try {
      response.json(await trackingService.setKpi(trackingProject(request), request.params.board, request.body || {}));
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/projects/:id/tracking/:board/items", async (request, response, next) => {
    try {
      const { agentId, agentName, ...item } = request.body || {};
      response.status(201).json(await trackingService.addItem(trackingProject(request), request.params.board, item, { agentId, agentName }));
    } catch (error) {
      next(error);
    }
  });

  router.patch("/api/projects/:id/tracking/:board/items/:item", async (request, response, next) => {
    try {
      response.json(await trackingService.updateItem(trackingProject(request), request.params.board, request.params.item, request.body || {}));
    } catch (error) {
      next(error);
    }
  });

  router.delete("/api/projects/:id/tracking/:board/items/:item", async (request, response, next) => {
    try {
      response.json(await trackingService.removeItem(trackingProject(request), request.params.board, request.params.item));
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/projects/:id/tracking/:board/items/:item/decision", async (request, response, next) => {
    try {
      const projectId = trackingProject(request);
      const decision = String(request.body?.decision || "");
      const note = String(request.body?.note || "");
      const { item, board } = await trackingService.decide(projectId, request.params.board, request.params.item, { decision, note, by: request.profile.name });
      let notified = false;
      if (board.agentId) {
        const verdict = decision === "go" ? "GO" : "NO";
        const message = [
          `Founder's decision on your “${board.title}” board: ${verdict} for “${item.title}” (#${item.id}).`,
          note.trim() ? `Note : ${note.trim()}` : null,
          decision === "go" ? `The item is now in progress. Start work and run \`node ${path.join(root, "scripts/noyau-board.mjs")} done ${board.id} ${item.id}\` when finished.` : "The item is marked done (declined). Do not start it.",
        ].filter(Boolean).join("\n");
        const callerName = `Tracking · ${request.profile.name || "founder"}`;
        // Mission agent: the decision waits until it is idle and under its cap, never a wake-up beyond budget.
        const target = await agentCommunication.resolve(board.agentId, { profileId: request.profile.id }).catch(() => null);
        // A queued decision skips send(): it must carry the same write check.
        const held = target && sessionWritable(request.profile.id, target.sessionId) ? await autonomousAgents.queueDecision(target.sessionId, `[Message inter-agent de « ${callerName} »]:\n${message}`) : false;
        notified = held || await agentCommunication.send(board.agentId, { message, callerName, profileId: request.profile.id }).then(() => true, () => false);
      }
      response.json({ item, notified });
    } catch (error) {
      next(error);
    }
  });

  // Mission progress: one feature at a time, addressed in the body (titles may hold slashes).
  router.put("/api/projects/:id/tracking/:board/features", async (request, response, next) => {
    try {
      const { feature, title, status, test, commit, capture, note } = request.body || {};
      response.json(await trackingService.setFeature(trackingProject(request), request.params.board, feature ?? title, { title, status, test, commit, capture, note }));
    } catch (error) {
      next(error);
    }
  });

  router.delete("/api/projects/:id/tracking/:board/features/:feature", async (request, response, next) => {
    try {
      response.json(await trackingService.removeFeature(trackingProject(request), request.params.board, request.params.feature));
    } catch (error) {
      next(error);
    }
  });

  router.put("/api/projects/:id/tracking/:board/spec", async (request, response, next) => {
    try {
      const { text, agentId, agentName } = request.body || {};
      response.json(await trackingService.submitSpec(trackingProject(request), request.params.board, { text, agentId, agentName }));
    } catch (error) {
      next(error);
    }
  });

  // Approve starts the owning agent afresh from the approved text; reject sends it the founder's note.
  router.post("/api/projects/:id/tracking/:board/spec/decision", async (request, response, next) => {
    try {
      const projectId = trackingProject(request);
      const decision = String(request.body?.decision || "");
      const note = String(request.body?.note || "");
      const { spec, board } = await trackingService.decideSpec(projectId, request.params.board, { decision, text: request.body?.text, note, by: request.profile.name });
      const target = board.agentId ? await agentCommunication.resolve(board.agentId, { profileId: request.profile.id }).catch(() => null) : null;
      const reachable = Boolean(target && sessionWritable(request.profile.id, target.sessionId));
      let started = false;
      let notified = false;
      if (decision === "approve" && reachable && startFromSpec) {
        await startFromSpec(target.sessionId, specPrompt({ spec, board, boardCommand: path.join(root, "scripts/noyau-board.mjs") }));
        await trackingService.markSpecStarted(projectId, board.id, { sessionId: target.sessionId });
        started = true;
      } else if (decision === "reject" && reachable) {
        const message = [`The founder rejected the spec of your "${board.title}" board (version ${spec.version}).`, note.trim() ? `Note: ${note.trim()}` : null, "Do not build it. Rewrite SPEC.md and submit it again if the work is still needed."].filter(Boolean).join("\n");
        notified = await agentCommunication.send(board.agentId, { message, callerName: `Tracking · ${request.profile.name || "founder"}`, profileId: request.profile.id }).then(() => true, () => false);
      }
      response.json({ spec: started ? (await trackingService.get(projectId, board.id)).spec : spec, started, notified });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/projects/:id/tracking/:board/reports", async (request, response, next) => {
    try {
      const { title, url, date, fileName, content } = request.body || {};
      response.status(201).json(await trackingService.addReport(trackingProject(request), request.params.board, { title, url, date, fileName, content }));
    } catch (error) {
      next(error);
    }
  });

  router.delete("/api/projects/:id/tracking/:board/reports/:report", async (request, response, next) => {
    try {
      response.json(await trackingService.removeReport(trackingProject(request), request.params.board, request.params.report));
    } catch (error) {
      next(error);
    }
  });

  // Local read-only report: the HTML runs in a strict sandbox (no script, no access to Noyau's origin).
  router.get("/api/projects/:id/tracking/:board/files/:name", async (request, response, next) => {
    try {
      const report = await trackingService.reportFile(trackingProject(request), request.params.board, request.params.name);
      // Chrome's PDF viewer refuses documents under a CSP sandbox: only the HTML needs it.
      const csp = report.type.startsWith("text/html")
        ? "sandbox; default-src 'none'; img-src data: https:; style-src 'unsafe-inline' https:; font-src data: https:; media-src data: https:; frame-ancestors 'self'"
        : "default-src 'self' blob: data:; script-src 'none'; frame-ancestors 'self'";
      response.set({ "Content-Security-Policy": csp, "X-Frame-Options": "SAMEORIGIN", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=60" });
      await sendConfined(request, response, report.file, [path.dirname(report.file)], { type: report.type });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/api/projects/:id/planning/boost", async (request, response, next) => {
    try {
      if (!scopedProjects(request.profile.id)[request.params.id] || !moduleOwned(request.profile.id, String(request.body?.moduleId || ""))) throw Object.assign(new Error("Project not found."), { statusCode: 404 });
      if (!projectWritable(request.profile.id, request.params.id)) throw Object.assign(new Error("Read-only access."), { statusCode: 403 });
      await moduleService.setBoost(request.params.id, String(request.body.moduleId), String(request.body?.entryId || ""), request.body?.enabled === true, request.body?.date ? String(request.body.date) : null);
      response.json(await moduleService.planning(request.params.id, { days: PLANNING_DAYS }));
    } catch (error) {
      next(error);
    }
  });
  return router;
}
