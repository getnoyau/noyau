// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";
import crypto from "node:crypto";
import path from "node:path";
import { applyImport, buildPreview, scanTools } from "./tool-import/index.js";
import { parseOpenWebUiExport } from "./tool-import/open-webui.js";

// /api/admin/import: reads the host's home folder, so the administrator only.
// services: existing(profileId), createProject(profileId, input), addMcpServer, createSkill, createAutomation(profileId, input), createAgent(profileId, input).
export function toolImportRoutes({ adminOnly, projects, projectInput, gateway, notes, services, scan = scanTools, log = console }) {
  const router = express.Router();
  router.use(adminOnly);

  const preview = async (profileId) => buildPreview(await scan(), await services.existing(profileId));

  router.get("/tools", async (request, response, next) => {
    try { response.set("Cache-Control", "no-store").json(await preview(request.profile.id)); } catch (error) { next(error); }
  });

  // The client sends ids only: the preview is rebuilt here, so nothing it sends can point outside what was detected.
  router.post("/tools/apply", async (request, response, next) => {
    try {
      const ids = Array.isArray(request.body?.ids) ? request.body.ids.map(String).slice(0, 2000) : [];
      if (!ids.length) return response.status(400).json({ error: "Nothing selected." });
      const profileId = request.profile.id;
      const current = await preview(profileId);
      const result = await applyImport(current, ids, {
        existing: () => services.existing(profileId),
        createProject: (input) => services.createProject(profileId, input),
        addMcpServer: (input) => services.addMcpServer(input),
        createSkill: (input) => services.createSkill(input),
        createAutomation: (input) => services.createAutomation(profileId, input),
        createAgent: (input) => services.createAgent(profileId, input),
      });
      for (const failure of result.failed) log.warn?.(`[tool-import] ${failure.kind} ${failure.name}: ${failure.error}`);
      response.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.post("/openwebui-json", async (request, response, next) => {
    try {
      const raw = request.body?.raw;
      if (!raw) return response.status(400).json({ error: "An Open WebUI JSON file is required." });
      const parsed = parseOpenWebUiExport(raw);
      const existingUrls = new Set((gateway?.providers?.list?.() || []).map((p) => String(p.baseUrl || "").replace(/\/+$/, "")));
      parsed.providers = parsed.providers.filter((p) => !existingUrls.has(p.baseUrl));
      response.json(parsed);
    } catch (error) {
      if (error instanceof SyntaxError) return response.status(400).json({ error: "Invalid JSON." });
      next(error);
    }
  });

  router.post("/apply", async (request, response, next) => {
    try {
      const body = request.body || {};
      const selectedProjects = Array.isArray(body.projects) ? body.projects : [];
      const selectedProviders = Array.isArray(body.providers) ? body.providers : [];
      const selectedNotes = Array.isArray(body.notes) ? body.notes : [];

      const existingRoots = new Set([...projects.values()].map((p) => path.resolve(String(p.rootPath || ""))));
      let importedProjects = 0;
      for (const item of selectedProjects) {
        const rootPath = typeof item?.path === "string" ? path.resolve(item.path) : "";
        if (!rootPath || existingRoots.has(rootPath)) continue;
        try {
          const id = `project-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
          const project = await projectInput({ name: item.name || path.basename(rootPath), rootPath }, { profileId: request.profile.id, createdAt: new Date().toISOString() });
          await projects.set(id, project);
          existingRoots.add(rootPath);
          importedProjects += 1;
        } catch (err) {
          log.warn?.("[tool-import] skipped project", rootPath, err.message);
        }
      }

      let importedProviders = 0;
      if (gateway?.providers?.create) {
        const existingUrls = new Set(gateway.providers.list().map((p) => String(p.baseUrl || "").replace(/\/+$/, "")));
        for (const provider of selectedProviders) {
          const baseUrl = String(provider?.baseUrl || "").replace(/\/+$/, "");
          if (!baseUrl || existingUrls.has(baseUrl)) continue;
          try {
            await gateway.providers.create({
              name: provider.name || "Imported",
              kind: provider.kind === "anthropic" ? "anthropic" : "openai",
              baseUrl,
              models: Array.isArray(provider.models) ? provider.models : [],
            });
            existingUrls.add(baseUrl);
            importedProviders += 1;
          } catch (err) {
            log.warn?.("[tool-import] skipped provider", baseUrl, err.message);
          }
        }
      }

      let importedNotes = 0;
      if (selectedNotes.length > 0 && notes?.createNotebook && notes?.create) {
        const notebook = await notes.createNotebook(request.profile.id, { name: "Import · Outils externes" });
        for (const item of selectedNotes.slice(0, 200)) {
          try {
            await notes.create(request.profile.id, {
              notebookId: notebook.id,
              title: String(item.title || "Imported note").slice(0, 120),
              content: String(item.content || ""),
              tags: ["import", String(item.kind || "note")].filter(Boolean),
            });
            importedNotes += 1;
          } catch (err) {
            log.warn?.("[tool-import] skipped note", err.message);
          }
        }
      }

      response.json({ ok: true, importedProjects, importedProviders, importedNotes });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
