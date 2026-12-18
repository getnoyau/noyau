// SPDX-License-Identifier: AGPL-3.0-only
// "@noyau" PR reviews over HTTP: GitHub's signed webhook (public, before the session check) and the project setting,
// which only the owner of the project's connected GitHub account sees and changes.
import express from "express";
import { humanRequest } from "../git-provider-routes.js";

export const GITHUB_WEBHOOK_PATH = "/api/webhooks/github";

export function prReviewWebhookRoutes({ service }) {
  const router = express.Router();
  router.post("/", express.raw({ type: () => true, limit: "1mb" }), async (request, response, next) => {
    try {
      const result = await service.receive({ headers: request.headers, rawBody: Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0) });
      response.set("Cache-Control", "no-store").status(result.code).json(result.body);
    } catch (error) { next(error); }
  });
  router.use((error, _request, response, next) => {
    if (error.type === "entity.too.large") return response.status(413).json({ error: "Request body exceeds 1 MiB." });
    next(error);
  });
  return router;
}

const ENGINE_LABEL = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" };

export function prReviewSettingsRoutes({ service, projects, projectVisible, engines }) {
  const router = express.Router();
  // Only the person whose GitHub account the project uses: the reviews are posted with their token and spend their quota.
  const owned = (request) => {
    if (!humanRequest(request)) throw Object.assign(new Error("Pull request review settings: restricted to users, not agents or API tokens."), { statusCode: 403 });
    const id = String(request.params.id);
    const project = projects.get(id);
    if (!project || !projectVisible(request.profile.id, id)) throw Object.assign(new Error("Project not found."), { statusCode: 404 });
    const link = project.gitRemote;
    if (link?.provider !== "github") return { id, project, refusal: "Connect this project to a GitHub repository first (New project › From a repository)." };
    if (link.profileId !== request.profile.id) return { id, project, refusal: "Only the person whose GitHub account this project uses can change this." };
    return { id, project };
  };
  const view = async (request, { id, project, refusal }, secret = null) => {
    if (refusal) return { eligible: false, reason: refusal };
    const available = await engines({ profileId: request.profile.id }).catch(() => []);
    return {
      eligible: true,
      repo: project.gitRemote.repo,
      settings: service.settings(id),
      webhook: { path: GITHUB_WEBHOOK_PATH, secret: secret || service.secret(id), events: ["issue_comment"] },
      engines: [...new Set(available.map((engine) => String(engine).split(":")[0]))].map((engine) => ({ id: engine, label: ENGINE_LABEL[engine] || engine })),
    };
  };
  const handle = (action) => async (request, response, next) => {
    try { response.set("Cache-Control", "no-store").json(await action(request)); } catch (error) { next(error); }
  };
  const refuse = (context) => { if (context.refusal) throw Object.assign(new Error(context.refusal), { statusCode: 403 }); };

  router.get("/api/projects/:id/pr-review", handle((request) => view(request, owned(request))));
  router.put("/api/projects/:id/pr-review", handle(async (request) => {
    const context = owned(request);
    refuse(context);
    const body = request.body || {};
    await service.saveSettings(context.id, Object.fromEntries(["enabled", "engine"].filter((key) => key in body).map((key) => [key, body[key]])));
    return view(request, context);
  }));
  router.post("/api/projects/:id/pr-review/secret", handle(async (request) => {
    const context = owned(request);
    refuse(context);
    return view(request, context, await service.rotateSecret(context.id));
  }));
  return router;
}
