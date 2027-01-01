// SPDX-License-Identifier: AGPL-3.0-only
import { cleanAllowedWidgets } from "../../../packages/shared/home-widgets.js";
import { resolveModules, sanitizeModuleRoles, sanitizeModules } from "../app-modules.js";
import { sanitizeContextCompact } from "../context-autocompact.js";
import { DEFAULT_MEMORY_LEVEL, isMemoryLevel } from "../../../packages/shared/memory-levels.js";
import { createRouter } from "./router.js";

const ADMIN_ONLY = "Administrators only.";
const ADMIN_SETTING = "Only an administrator can change this setting.";

// Instance-wide settings read by every profile and changed by an administrator.
export function configRoutes({ applyCoreAgent, claudeAccounts, contextAutoCompact, contextCompactConfig, coreAgentEnabled, featureStore, isAdminRequest, plugins, profileModules, store, workspaceRoot, platform = process.platform }) {
  const router = createRouter();
  const coreAgentView = () => {
    let core = null;
    for (const [id, session] of Object.entries(store.all())) {
      if (session.core && !session.corePersonal) {
        core = { id, name: session.name || null };
        break;
      }
    }
    return { enabled: coreAgentEnabled(), agent: core };
  };
  const modulesView = (request) => ({
    modules: profileModules(request),
    instance: resolveModules(featureStore.get("modules")),
    roles: featureStore.get("moduleRoles") || {},
  });

  router.get("/api/config", (request, response) => {
    const setup = featureStore.get("setup");
    response.json({
      workspaceRoot,
      // What the stop shortcut of screen control calls its middle key on this computer.
      stopKeyName: platform === "darwin" ? "Option" : "Alt",
      modules: profileModules(request),
      homeWidgets: cleanAllowedWidgets(featureStore.get("homeWidgets")),
      setupCompleted: setup?.completed === true,
      setupSkipped: setup?.skipped || [],
    });
  });
  router.get("/api/config/context-compact", (request, response) => {
    response.json({ ...contextCompactConfig(), admin: isAdminRequest(request) });
  });
  router.get("/api/config/context-compact/status", (request, response) => {
    if (!isAdminRequest(request)) return response.status(403).json({ error: ADMIN_ONLY });
    response.json(contextAutoCompact.status());
  });
  router.put("/api/config/context-compact", async (request, response, next) => {
    try {
      if (!isAdminRequest(request)) return response.status(403).json({ error: ADMIN_SETTING });
      const value = sanitizeContextCompact(request.body, contextCompactConfig());
      await featureStore.set("contextCompact", value);
      await claudeAccounts.applyAutoCompactAll(value.enabled ? value.thresholdTokens : null);
      response.json(value);
    } catch (error) {
      next(error);
    }
  });

  // Messages between agents read from an inbox instead of typed into the terminal. Off until tried on real agents.
  router.get("/api/config/agent-inbox", (request, response) => {
    response.json({ enabled: featureStore.get("agentInbox")?.enabled === true, admin: isAdminRequest(request) });
  });
  router.put("/api/config/agent-inbox", async (request, response, next) => {
    try {
      if (!isAdminRequest(request)) return response.status(403).json({ error: ADMIN_SETTING });
      const value = { enabled: request.body?.enabled === true };
      await featureStore.set("agentInbox", value);
      response.json(value);
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/config/terse-replies", (request, response) => {
    response.json({ enabled: featureStore.get("terseReplies")?.enabled === true, admin: isAdminRequest(request) });
  });
  router.put("/api/config/terse-replies", async (request, response, next) => {
    try {
      if (!isAdminRequest(request)) return response.status(403).json({ error: ADMIN_SETTING });
      const value = { enabled: request.body?.enabled === true };
      await featureStore.set("terseReplies", value);
      response.json(value);
    } catch (error) {
      next(error);
    }
  });

  // One slider for the memory agents receive: each level is a full set of token budgets (packages/shared/memory-levels.js).
  const memoryLevel = () => (isMemoryLevel(featureStore.get("memoryLevel")?.level) ? featureStore.get("memoryLevel").level : DEFAULT_MEMORY_LEVEL);
  router.get("/api/config/memory-level", (request, response) => {
    response.json({ level: memoryLevel(), admin: isAdminRequest(request) });
  });
  router.put("/api/config/memory-level", async (request, response, next) => {
    try {
      if (!isAdminRequest(request)) return response.status(403).json({ error: ADMIN_SETTING });
      if (!isMemoryLevel(request.body?.level)) return response.status(400).json({ error: "Unknown memory level." });
      await featureStore.set("memoryLevel", { level: request.body.level });
      response.json({ level: memoryLevel() });
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/config/core-agent", (request, response) => {
    response.set("Cache-Control", "no-store").json({ ...coreAgentView(), admin: isAdminRequest(request) });
  });
  router.put("/api/config/core-agent", async (request, response, next) => {
    try {
      if (!isAdminRequest(request)) return response.status(403).json({ error: ADMIN_ONLY });
      await featureStore.set("core-agent", { enabled: request.body?.enabled !== false });
      await applyCoreAgent();
      response.json(coreAgentView());
    } catch (error) {
      next(error);
    }
  });

  // Home widgets the administrator allows for every profile; each profile then picks its own.
  router.put("/api/config/home-widgets", async (request, response, next) => {
    try {
      if (!isAdminRequest(request)) return response.status(403).json({ error: "Only an administrator can hide widgets for everyone." });
      const changes = {};
      for (const [widget, visible] of Object.entries(request.body?.homeWidgets || {})) {
        if (typeof visible === "boolean") changes[widget] = visible;
      }
      const current = cleanAllowedWidgets(featureStore.get("homeWidgets"));
      const homeWidgets = cleanAllowedWidgets({ ...current, ...changes });
      await featureStore.set("homeWidgets", homeWidgets);
      response.json({ homeWidgets });
    } catch (error) {
      next(error);
    }
  });

  // Administration > Plugins and modules: the instance's state (not the viewing admin's) and roles.
  router.get("/api/config/modules", (request, response) => {
    if (!isAdminRequest(request)) return response.status(403).json({ error: ADMIN_ONLY });
    response.json(modulesView(request));
  });
  router.put("/api/config/modules", async (request, response, next) => {
    try {
      if (!isAdminRequest(request)) return response.status(403).json({ error: "Only an administrator can change the modules." });
      // Calendar, Groceries and Budget: the legacy switch now drives their plugin.
      const core = {};
      for (const [module, enabled] of Object.entries(request.body?.modules || {})) {
        const handledByPlugin = typeof enabled === "boolean" && await plugins.setLegacy(module, enabled);
        if (!handledByPlugin) core[module] = enabled;
      }
      await featureStore.set("modules", sanitizeModules(core, resolveModules(featureStore.get("modules"))));
      if (request.body?.roles) await featureStore.set("moduleRoles", sanitizeModuleRoles(request.body.roles, featureStore.get("moduleRoles") || {}));
      response.json(modulesView(request));
    } catch (error) {
      next(error);
    }
  });
  return router;
}
