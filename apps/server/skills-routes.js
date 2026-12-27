// SPDX-License-Identifier: AGPL-3.0-only
// Skill manager routes: full access for the primary profile, scoped access for members with the agents grant.
import express from "express";
import { isSignedInPerson } from "./http/signed-in-person.js";
import { MAX_IMPORT_BYTES } from "./skills-manager.js";

const json = express.json({ limit: "1mb" });
const bigJson = express.json({ limit: `${Math.ceil((MAX_IMPORT_BYTES * 4) / 3 / 1024 / 1024) + 2}mb` });
const zip = express.raw({ type: () => true, limit: MAX_IMPORT_BYTES });

export function registerSkillsRoutes(app, { manager, certified = null, isPrimary, canAccess = isPrimary, projectVisible = () => true, projectWritable = () => true, agentVisible = () => true, agentWritable = () => true }) {
  const guard = (request, response, next) => (canAccess(request) ? next() : response.status(403).json({ error: "Access to skills denied." }));
  const assertScope = (request, scopeId, { write = false } = {}) => {
    // The primary profile manages machine-wide scopes; an agent's or a project's skills follow that agent's or project's sharing for everyone.
    if (isPrimary(request) && !/^(agent|project):/.test(scopeId)) return;
    // Global and engine skills load into every account's agents: only the primary profile changes them.
    if (scopeId.startsWith("account:") || scopeId.startsWith("engine:") || (write && scopeId === "global") || !/^(global|agent:|project:)/.test(scopeId)) throw Object.assign(new Error("Only the primary profile can use this."), { statusCode: 403, status: 403 });
    if (scopeId.startsWith("agent:")) {
      const agentId = scopeId.slice("agent:".length);
      if (!agentVisible(request.profile?.id, agentId)) throw Object.assign(new Error("Agent not found."), { status: 404 });
      if (write && !agentWritable(request.profile?.id, agentId)) throw Object.assign(new Error("Cet agent est en lecture seule."), { status: 403 });
    }
    if (scopeId.startsWith("project:")) {
      const projectId = scopeId.slice("project:".length);
      if (!projectVisible(request.profile?.id, projectId)) throw Object.assign(new Error("Project not found."), { status: 404 });
      if (write && !projectWritable(request.profile?.id, projectId)) throw Object.assign(new Error("This project is shared as read-only."), { status: 403 });
    }
  };
  const scopeGuard = ({ write = false } = {}) => (request, response, next) => {
    try {
      assertScope(request, String(request.params.scope || ""), { write });
      next();
    } catch (error) {
      response.status(error.status || 403).json({ error: error.message });
    }
  };
  const handle = (work) => async (request, response) => {
    try { response.json(await work(request)); }
    catch (error) {
      const status = error.status || (error.code === "ENOENT" ? 404 : 500);
      response.status(status).json({ error: status === 500 ? "Operation not possible on this skill." : error.message, ...(status === 500 ? {} : error.details) });
      if (status === 500) console.error("[skills]", error.message);
    }
  };
  const target = (request) => [String(request.params.scope), Number(request.params.root), String(request.params.name)];
  const authorOf = (request) => (request.profile ? { addedBy: request.profile.id || "", addedByName: request.profile.name || request.profile.id || "" } : null);

  // The answer to "this skill asks for rights". Only a signed-in person may keep them.
  const rightsOf = (request, value) => {
    if (value === "keep" && !isSignedInPerson(request)) throw Object.assign(new Error("Only a signed-in person can keep a skill's rights."), { status: 403 });
    return value === "keep" || value === "remove" ? value : null;
  };

  const memberWritable = (request, scopeId) => {
    try { assertScope(request, String(scopeId || ""), { write: true }); return true; } catch { return false; }
  };
  const primaryOnly = (request, response, next) => (isPrimary(request) ? next() : response.status(403).json({ error: "Only the primary profile can use this." }));

  app.get("/api/skills", guard, handle(async (request) => {
    const data = await manager.list();
    const allow = (id) => (id.startsWith("agent:") ? agentVisible(request.profile?.id, id.slice("agent:".length))
      : id.startsWith("project:") ? projectVisible(request.profile?.id, id.slice("project:".length))
        : isPrimary(request) || id === "global");
    const scopes = (data.scopes || []).filter((scope) => allow(scope.id)).map((scope) => (memberWritable(request, scope.id) ? scope : { ...scope, readOnly: true }));
    if (isPrimary(request)) return { ...data, skills: (data.skills || []).filter((skill) => allow(skill.scope)), scopes };
    return {
      ...data,
      skills: (data.skills || []).filter((skill) => allow(skill.scope)),
      targets: [],
      scopes,
    };
  }));
  // Everyone sees and acts only on trashed skills that came from a scope they can write.
  const trashItem = async (request) => {
    const item = (await manager.trash()).find((entry) => entry.id === String(request.params.id));
    if (!item || !memberWritable(request, item.scope)) throw Object.assign(new Error("Item not found."), { status: 404 });
  };
  app.get("/api/skills/trash", guard, handle(async (request) => {
    const items = await manager.trash();
    return { items: items.filter((item) => memberWritable(request, item.scope)) };
  }));
  app.post("/api/skills/trash/:id/restore", guard, handle(async (request) => { await trashItem(request); return manager.restore(request.params.id); }));
  app.delete("/api/skills/trash/:id", guard, handle(async (request) => {
    if (request.params.id === "all") {
      for (const item of (await manager.trash()).filter((entry) => memberWritable(request, entry.scope))) await manager.purge(item.id);
      return { ok: true };
    }
    await trashItem(request);
    return manager.purge(request.params.id);
  }));
  // Certified catalogue (docs/skills-catalogue.md): turned on per project (every engine) or per agent, by whoever can write there.
  if (certified) {
    app.get("/api/skills/certified", guard, handle(() => certified.listing()));
    app.get("/api/skills/certified/:scope", guard, scopeGuard(), handle(async (request) => ({ installed: await certified.installed(request.params.scope) })));
    app.post("/api/skills/certified/:scope", guard, scopeGuard({ write: true }), json, handle(async (request) => {
      const ids = Array.isArray(request.body?.ids) ? request.body.ids.slice(0, 50) : [];
      return { results: await certified.enableMany(request.params.scope, ids, { author: authorOf(request) }), installed: await certified.installed(request.params.scope) };
    }));
    app.delete("/api/skills/certified/:scope/:id", guard, scopeGuard({ write: true }), handle(async (request) => ({ ...await certified.disable(request.params.scope, String(request.params.id)), installed: await certified.installed(request.params.scope) })));
  }
  app.post("/api/skills/folders", guard, primaryOnly, json, handle((request) => manager.folders(request.body?.action, request.body?.name, request.body?.newName)));

  app.post("/api/skills/:scope/:root", guard, scopeGuard({ write: true }), json, handle((request) => manager.create(request.params.scope, Number(request.params.root), { ...(request.body || {}), author: authorOf(request) })));
  app.post("/api/skills/:scope/:root/import-zip", guard, scopeGuard({ write: true }), zip, handle(async (request) => manager.importZip(request.params.scope, Number(request.params.root), request.body, { name: String(request.query.name || ""), category: String(request.query.category || ""), author: authorOf(request), rights: rightsOf(request, request.query.rights) })));
  app.post("/api/skills/:scope/:root/import-files", guard, scopeGuard({ write: true }), bigJson, handle(async (request) => manager.importFiles(request.params.scope, Number(request.params.root), request.body?.files, { category: String(request.body?.category || ""), author: authorOf(request), rights: rightsOf(request, request.body?.rights) })));

  app.get("/api/skills/:scope/:root/:name", guard, scopeGuard(), handle(async (request) => {
    const detail = await manager.read(...target(request));
    return isPrimary(request) || memberWritable(request, request.params.scope) ? detail : { ...detail, readOnly: true };
  }));
  app.put("/api/skills/:scope/:root/:name", guard, scopeGuard({ write: true }), json, handle((request) => manager.writeSkillFile(...target(request), String(request.body?.content ?? ""))));
  app.delete("/api/skills/:scope/:root/:name", guard, scopeGuard({ write: true }), handle((request) => manager.remove(...target(request))));
  app.post("/api/skills/:scope/:root/:name/rename", guard, scopeGuard({ write: true }), json, handle((request) => manager.rename(...target(request), request.body?.name)));
  app.post("/api/skills/:scope/:root/:name/duplicate", guard, scopeGuard({ write: true }), json, handle((request) => { if (request.body?.toScope) assertScope(request, String(request.body.toScope), { write: true }); return manager.duplicate(...target(request), { toScope: request.body?.toScope || request.params.scope, toRoot: Number(request.body?.toRoot || 0), newName: request.body?.name || undefined, author: authorOf(request) }); }));
  app.post("/api/skills/:scope/:root/:name/move", guard, scopeGuard({ write: true }), json, handle((request) => { assertScope(request, String(request.body?.toScope || ""), { write: true }); return manager.move(...target(request), { toScope: String(request.body?.toScope || ""), toRoot: Number(request.body?.toRoot || 0), newName: request.body?.name || request.params.name }); }));
  app.post("/api/skills/:scope/:root/:name/category", guard, scopeGuard({ write: true }), json, handle((request) => manager.setCategory(...target(request), request.body?.category)));
  app.post("/api/skills/:scope/:root/:name/targets", guard, scopeGuard({ write: true }), json, handle((request) => {
    if (request.params.scope !== "global") throw Object.assign(new Error("Only global skills are synced."), { status: 400 });
    return manager.setTarget(request.params.name, String(request.body?.target || ""), Boolean(request.body?.enabled));
  }));
  app.get("/api/skills/:scope/:root/:name/file", guard, scopeGuard(), handle((request) => manager.readFile(...target(request), String(request.query.path || ""))));
  app.put("/api/skills/:scope/:root/:name/file", guard, scopeGuard({ write: true }), bigJson, handle((request) => manager.writeFile(...target(request), String(request.body?.path || ""), { content: request.body?.content ?? null, base64: request.body?.base64 ?? null })));
  app.delete("/api/skills/:scope/:root/:name/file", guard, scopeGuard({ write: true }), handle((request) => manager.deleteFile(...target(request), String(request.query.path || ""))));
}
