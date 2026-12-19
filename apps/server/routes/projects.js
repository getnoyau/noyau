// SPDX-License-Identifier: AGPL-3.0-only
import crypto from "node:crypto";
import { normalizeProjectLayout } from "../../../packages/shared/project-layout.js";
import { swallow } from "../observability.js";
import { normalizeProjectOrder, sortProjects } from "../project-order.js";
import { PROJECT_PATTERN } from "../projects/project-id.js";
import { PROJECT_MODES } from "../own-agent-isolation.js";
import { cleanHosts } from "../net-gate.js";
import { createRouter } from "./router.js";

const MAX_PROJECT_ORDER = 200;

const GUARDRAIL_FIELDS = ["permissionPreset", "agentSecrets", "finishRules", "autoMode", "defaultPermissionMode", "taskReview"];

export function projectRoutes({ adminShareList, announceShares, assertProjectOwned, forbidden, gitRemote, isAdminRequest, normalizeBudgetItem, primaryProfileId, projectInput, projectManager, projectOrderStore, projectPayload, projectVisible, projectWritable, projects, prReviews = null, removeProjectFolder, scopedProjects, sessionOwned, store, trackingService }) {
  const router = createRouter();
  router.get("/api/projects", async (request, response, next) => {
    try {
      const profileId = request.profile.id;
      const entries = Object.entries(scopedProjects(profileId));
      const list = sortProjects(entries, projectOrderStore.get(profileId)?.ids).map(([id, project]) => projectPayload(id, project, profileId));
      // Decision counts come with the cards, so a first visit draws each "to decide" badge at once.
      await Promise.all(list.map(async (project) => {
        project.tracking = await trackingService.counts(project.id).catch(() => undefined);
      }));
      response.json({ projects: list });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/api/projects/order", async (request, response, next) => {
    try {
      const profileId = request.profile.id;
      const entries = Object.entries(scopedProjects(profileId));
      const ids = normalizeProjectOrder(entries.map(([id]) => id), request.body?.ids);
      if (ids.length > MAX_PROJECT_ORDER || ids.some((id) => !PROJECT_PATTERN.test(id))) throw new Error("Invalid project order.");
      await projectOrderStore.set(profileId, { ids, updatedAt: new Date().toISOString() });
      response.json({ projects: sortProjects(entries, ids).map(([id, project]) => projectPayload(id, project, profileId)) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/projects", async (request, response, next) => {
    try {
      const id = `project-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
      const project = await projectInput(request.body, { profileId: request.profile.id, createdAt: new Date().toISOString() });
      await projects.set(id, project);
      response.status(201).json({ project: projectPayload(id, project, request.profile.id) });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/api/projects/:id", async (request, response, next) => {
    try {
      // Running a project's commands without isolation is an installation-wide risk: an admin person decides, never an agent.
      const trust = request.body?.trustedCommands;
      if (trust !== undefined && (request.agentSessionId || !isAdminRequest(request))) throw forbidden("Seul un administrateur peut changer l'isolation des commandes d'un projet.");
      const isolation = request.body?.agentIsolation;
      if (isolation !== undefined && (request.agentSessionId || request.apiTokenId || !isAdminRequest(request))) throw forbidden("Only an administrator can change the isolation of a project's agents.");
      if (isolation != null && !PROJECT_MODES.includes(isolation)) throw new Error("Invalid isolation mode.");
      const strict = request.body?.strictSandbox;
      if (strict !== undefined && (request.agentSessionId || request.apiTokenId || !isAdminRequest(request))) throw forbidden("Only an administrator can change the strict sandbox of a project's agents.");
      if (strict != null && (typeof strict !== "object" || Array.isArray(strict))) throw new Error("Invalid strict sandbox.");
      // Guardrails bind the project's agents: only the owner, from the interface, may loosen them.
      if (GUARDRAIL_FIELDS.some((field) => request.body?.[field] !== undefined) && (request.agentSessionId || request.apiTokenId)) throw forbidden("Only the project owner can change its agent guardrails, from Noyau.");
      // An admin may flip it on a member's project; any other change still needs ownership.
      const onlyTrust = trust !== undefined && Object.keys(request.body).length === 1;
      if (!onlyTrust) assertProjectOwned(request.profile.id, request.params.id);
      const previous = projects.get(request.params.id);
      if (!previous) return response.status(404).json({ error: "Project not found." });
      const project = onlyTrust ? { ...previous, updatedAt: new Date().toISOString() } : await projectInput(request.body, previous, { projectId: request.params.id });
      if (trust !== undefined) project.trustedCommands = trust === true;
      if (isolation !== undefined) project.agentIsolation = isolation;
      if (strict !== undefined) project.strictSandbox = strict ? { on: strict.on === true, hosts: cleanHosts(strict.hosts) } : null;
      const before = request.body?.sharing !== undefined || request.body?.shared !== undefined ? await adminShareList() : null;
      await projects.set(request.params.id, project);
      if (before) announceShares(before);
      // Sharing a project shares everything in it: its agents follow the project's state.
      if (Boolean(previous.shared) !== Boolean(project.shared)) {
        const agents = Object.entries(store.all()).filter(([, session]) => session.projectId === request.params.id && (session.profileId || primaryProfileId) === request.profile.id);
        if (agents.length) await store.setMany(agents.map(([id, session]) => [id, { ...session, shared: Boolean(project.shared) }]));
      }
      response.json({ project: projectPayload(request.params.id, project, request.profile.id) });
    } catch (error) {
      next(error);
    }
  });

  // The agent that reviews the project on its own; the owner chooses it among their agents, an agent never does.
  router.put("/api/projects/:id/manager", async (request, response, next) => {
    try {
      const { id } = request.params;
      const { sessionId, cadenceHours, level, prepareFixes } = request.body || {};
      assertProjectOwned(request.profile.id, id);
      if (sessionId && !sessionOwned(request.profile.id, sessionId)) return response.status(404).json({ error: "Agent not found." });
      response.json({ manager: await projectManager.set(id, { sessionId, cadenceHours, level, prepareFixes }) });
    } catch (error) {
      next(error);
    }
  });

  // Personal layout: each profile that sees the project arranges its windows without touching the others'.
  router.put("/api/projects/:id/layout", async (request, response, next) => {
    try {
      if (!PROJECT_PATTERN.test(request.params.id) || !projectVisible(request.profile.id, request.params.id)) throw Object.assign(new Error("Project not found."), { statusCode: 404 });
      const current = projects.get(request.params.id);
      const layout = normalizeProjectLayout(request.body);
      await projects.set(request.params.id, { ...current, layouts: { ...(current.layouts || {}), [request.profile.id]: layout } });
      response.json({ layout });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/api/projects/:id", async (request, response, next) => {
    try {
      assertProjectOwned(request.profile.id, request.params.id);
      for (const [sessionId, session] of Object.entries(store.all())) {
        if (session.projectId === request.params.id) await store.set(sessionId, { ...session, projectId: null });
      }
      const removed = projects.get(request.params.id);
      await projects.remove(request.params.id);
      await removeProjectFolder(request.profile.id, request.params.id);
      if (removed?.gitRemote) await gitRemote.remove(request.params.id).catch(swallow("gitRemote.remove"));
      await prReviews?.forget(request.params.id).catch(swallow("prReviews.forget"));
      response.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  // Budget: anyone with write access may change it; read-only access gets a 403 that says so (not "not found").
  function budgetWritable(request) {
    if (!PROJECT_PATTERN.test(request.params.id) || !projectVisible(request.profile.id, request.params.id)) throw Object.assign(new Error("Project not found."), { statusCode: 404 });
    if (!projectWritable(request.profile.id, request.params.id)) throw Object.assign(new Error("This project is shared read-only: the budget cannot be edited."), { statusCode: 403 });
  }

  router.get("/api/projects/:id/budget", async (request, response, next) => {
    try {
      if (!PROJECT_PATTERN.test(request.params.id) || !projectVisible(request.profile.id, request.params.id)) throw Object.assign(new Error("Project not found."), { statusCode: 404 });
      const project = projects.get(request.params.id);
      response.json({ budget: project.budget || { items: [] } });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/projects/:id/budget/items", async (request, response, next) => {
    try {
      budgetWritable(request);
      const project = projects.get(request.params.id);
      const item = normalizeBudgetItem(request.body);
      if (!item) throw new Error("Invalid expense information.");
      const items = [...(project.budget?.items || []), item];
      const updatedProject = { ...project, budget: { items }, updatedAt: new Date().toISOString() };
      await projects.set(request.params.id, updatedProject);
      response.status(201).json({ budget: updatedProject.budget, item });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/api/projects/:id/budget/items/:itemId", async (request, response, next) => {
    try {
      budgetWritable(request);
      const project = projects.get(request.params.id);
      const currentItems = project.budget?.items || [];
      const index = currentItems.findIndex((i) => i.id === request.params.itemId);
      if (index === -1) throw new Error("Budget line not found.");
      const merged = normalizeBudgetItem({ ...currentItems[index], ...request.body, id: request.params.itemId });
      if (!merged) throw new Error("Invalid expense information.");
      const items = [...currentItems];
      items[index] = merged;
      const updatedProject = { ...project, budget: { items }, updatedAt: new Date().toISOString() };
      await projects.set(request.params.id, updatedProject);
      response.json({ budget: updatedProject.budget, item: merged });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/api/projects/:id/budget/items/:itemId", async (request, response, next) => {
    try {
      budgetWritable(request);
      const project = projects.get(request.params.id);
      const currentItems = project.budget?.items || [];
      const items = currentItems.filter((i) => i.id !== request.params.itemId);
      const updatedProject = { ...project, budget: { items }, updatedAt: new Date().toISOString() };
      await projects.set(request.params.id, updatedProject);
      response.json({ budget: updatedProject.budget });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
