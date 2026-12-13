// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import path from "node:path";
import { createRouter } from "./router.js";
import { registerBrowserPreviewRoutes } from "../browser-preview-routes.js";
import { projectServers } from "../project-servers.js";
import { registerProjectSetupRoutes } from "../project-setup.js";
import { PROJECT_PATTERN } from "../projects/project-id.js";
import { sendConfined } from "../safe-file.js";
import { SVG_SANDBOX } from "../http/headers.js";
import { validSessionId } from "../tmux.js";

export function sessionPreviewRoutes({ assertSessionWritable, changesSession, httpsPort, port, previews, primaryProfileId, projectSetup, projectVisible, projects, relaunchAgent, root, sessionVisible, store }) {
  const router = createRouter();
  registerProjectSetupRoutes(router, {
    setup: projectSetup,
    canView: (request, id) => PROJECT_PATTERN.test(id) && projectVisible(request.profile.id, id),
    canEdit: (request, id) => PROJECT_PATTERN.test(id) && (projects.get(id)?.profileId || primaryProfileId) === request.profile.id,
    isPrimary: (request) => request.profile?.id === primaryProfileId,
    session: (request, id) => changesSession({ ...request, params: { id } }),
    visibleProjects: (request) => Object.keys(projects.all() || {}).filter((id) => projectVisible(request.profile.id, id)),
  });
  router.get("/api/sessions/:id/workspace-file", async (request, response, next) => {
    try {
      const { cwd } = changesSession(request);
      if (!cwd) return response.status(404).json({ error: "Workspace not found." });
      const raw = String(request.query?.path || "").trim();
      if (!raw) return response.status(400).json({ error: "Missing file path." });
      const cleaned = raw.replace(/^file:\/\//i, "").split(/[?#]/)[0];
      const realCwd = await fs.realpath(cwd);
      const candidate = path.isAbsolute(cleaned) ? cleaned : path.resolve(realCwd, cleaned);
      const realTarget = await fs.realpath(candidate).catch(() => null);
      if (!realTarget || (realTarget !== realCwd && !realTarget.startsWith(`${realCwd}${path.sep}`))) {
        return response.status(403).json({ error: "File is outside the agent workspace." });
      }
      const rel = path.relative(realCwd, realTarget).split(path.sep).join("/");
      if (/(^|\/)(\.env($|\.)|\.git\/|\.data\/|.*\.pem$|.*\.key$)/i.test(rel)) {
        return response.status(403).json({ error: "Sensitive file cannot be previewed." });
      }
      const stat = await fs.stat(realTarget);
      if (!stat.isFile() || stat.size > 2 * 1024 * 1024) {
        return response.status(400).json({ error: "File is unavailable or too large to preview." });
      }
      response.set("Cache-Control", "no-store");
      // Agent-written content on the app origin: never a runnable type, always sandboxed.
      response.set("Content-Security-Policy", SVG_SANDBOX);
      await sendConfined(request, response, realTarget, [realCwd]);
    } catch (error) {
      next(error);
    }
  });
  router.get("/api/sessions/:id/preview", (request, response, next) => {
    try {
      changesSession(request);
      response.set("Cache-Control", "no-store").json(previews.status(request.params.id));
    } catch (error) {
      next(error);
    }
  });
  router.post("/api/sessions/:id/preview", async (request, response, next) => {
    try {
      response.json(await previews.start(request.params.id, changesSession(request).cwd));
    } catch (error) {
      next(error);
    }
  });
  router.delete("/api/sessions/:id/preview", (request, response, next) => {
    try {
      changesSession(request);
      response.json(previews.stop(request.params.id));
    } catch (error) {
      next(error);
    }
  });
  registerBrowserPreviewRoutes(router, {
    previews,
    // Loopback services belong to the PC owner: another admin would read other accounts' dev servers through it.
    canProxy: (request) => request.profile?.id === primaryProfileId && !request.agentSessionId && !request.apiTokenId,
    sessionVisible: (request, id) => validSessionId(id) && sessionVisible(request.profile.id, id),
    blockedPorts: [port, httpsPort].filter(Boolean),
    listProjectServers: () => projectServers(root),
  });

  router.post("/api/sessions/:id/restart", async (request, response, next) => {
    try {
      assertSessionWritable(request.profile.id, request.params.id);
      if (!store.get(request.params.id)) throw new Error("Noyau session not found.");
      response.json({ ok: true, ...await relaunchAgent(request.params.id) });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
