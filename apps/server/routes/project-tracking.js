// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import { createRouter } from "./router.js";
import { sendConfined } from "../safe-file.js";

export function projectTrackingRoutes({ projectChat, projectVisible, requireProject, trackingService, onAnswered }) {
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

  // Agents write through scripts/noyau-board.mjs; the Missions view reads the steps, the project Reports tab the KPIs and reports.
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

  router.get("/api/projects/:id/reports", async (request, response, next) => {
    try {
      response.json(await trackingService.reports(trackingProject(request)));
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
      const { title, objective, agentId, agentName } = request.body || {};
      response.json(await trackingService.set(trackingProject(request), request.params.board, { title, objective, agentId, agentName }));
    } catch (error) {
      next(error);
    }
  });

  router.put("/api/projects/:id/tracking/:board/kpis", async (request, response, next) => {
    try {
      const { agentId, agentName, ...kpi } = request.body || {};
      response.json(await trackingService.setKpi(trackingProject(request), request.params.board, kpi, { agentId, agentName }));
    } catch (error) {
      next(error);
    }
  });

  // Mission progress: one feature at a time, addressed in the body (titles may hold slashes).
  router.put("/api/projects/:id/tracking/:board/features", async (request, response, next) => {
    try {
      const { feature, title, status, test, commit, capture, note, question, choices, agentId, agentName } = request.body || {};
      response.json(await trackingService.setFeature(trackingProject(request), request.params.board, feature ?? title, { title, status, test, commit, capture, note, question, choices }, { agentId, agentName }));
    } catch (error) {
      next(error);
    }
  });

  // Closing a finished mission belongs to the user: agent-route-policy.js leaves it out.
  router.post("/api/projects/:id/tracking/:board/dismiss", async (request, response, next) => {
    try {
      response.json(await trackingService.dismissMission(trackingProject(request), request.params.board));
    } catch (error) {
      next(error);
    }
  });

  // The founder answers the question a blocked feature carries; the owner agent hears it. Not open to agents (agent-route-policy.js).
  router.post("/api/projects/:id/tracking/:board/features/:feature/answer", async (request, response, next) => {
    try {
      const project = trackingProject(request);
      const answer = String(request.body?.answer ?? "");
      const answered = await trackingService.answerFeature(project, request.params.board, request.params.feature, answer);
      const told = await Promise.resolve(onAnswered?.(project, answered, answer.trim())).catch(() => false);
      response.json({ feature: answered.feature, told: Boolean(told) });
    } catch (error) {
      next(error);
    }
  });

  // The founder closes a feature in review that no merge closes. Not open to agents (agent-route-policy.js).
  router.post("/api/projects/:id/tracking/:board/features/:feature/close", async (request, response, next) => {
    try {
      response.json(await trackingService.closeFeature(trackingProject(request), request.params.board, request.params.feature));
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

  router.post("/api/projects/:id/tracking/:board/reports", async (request, response, next) => {
    try {
      const { title, url, date, fileName, content, agentId, agentName } = request.body || {};
      response.status(201).json(await trackingService.addReport(trackingProject(request), request.params.board, { title, url, date, fileName, content }, { agentId, agentName }));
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
  return router;
}
