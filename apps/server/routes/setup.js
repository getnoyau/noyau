// SPDX-License-Identifier: AGPL-3.0-only
import { createRouter } from "./router.js";

const SETUP_STEP_IDS = new Set(["usage", "accounts", "access", "project", "modules"]);
const REMOTE_CHOICES = new Set(["wireguard", "tailscale", "cloudflare", "local", "vpn", "tunnel", "proxy", "direct", "noyau-home"]);
const AUDIENCES = new Set(["solo", "team"]);

function setupValue(body, previous) {
  // Screens left with "Later": the assistant offers them again from Settings.
  const skipped = Array.isArray(body.skipped) ? [...new Set(body.skipped.filter((step) => SETUP_STEP_IDS.has(step)))] : previous.skipped || [];
  return {
    completed: body.completed === true,
    remote: REMOTE_CHOICES.has(body.remote) ? body.remote : previous.remote || null,
    audience: AUDIENCES.has(body.audience) ? body.audience : previous.audience || null,
    skipped,
  };
}

// First-run assistant: what this machine offers, and the choices made so far.
export function setupRoutes({ adminDisabledEngines, agentsStatus, engineProviders, featureStore, isAdminRequest, lanAddresses, noyauHome, phoneUrlFor, port, profileModules, remoteStatus, securePort, serverConfig, systemStatus }) {
  const router = createRouter();
  router.get("/api/setup/status", async (request, response, next) => {
    try {
      const [allAgents, remote, system] = await Promise.all([agentsStatus({ providers: engineProviders }), remoteStatus(), systemStatus()]);
      const hidden = adminDisabledEngines();
      const home = noyauHome.status();
      response.set("Cache-Control", "no-store").json({
        setup: featureStore.get("setup") || { completed: false },
        modules: profileModules(request),
        agents: allAgents.filter((agent) => !hidden.includes(agent.id)),
        remote,
        system,
        lan: lanAddresses(),
        port,
        securePort: securePort(),
        publicUrl: serverConfig.publicUrl || null,
        behindProxy: serverConfig.behindProxy,
        exposure: serverConfig.exposure,
        phoneUrl: phoneUrlFor(remote),
        phoneSeenAt: featureStore.get("phoneSeen")?.at || null,
        noyauHomeUrl: home.phase === "online" ? home.url : null,
        // Importing reads this machine's home folder: offered to the administrator only.
        canImportTools: isAdminRequest(request),
      });
    } catch (error) {
      next(error);
    }
  });
  return router;
}

export function setupProgressRoutes({ featureStore, isAdminRequest }) {
  const router = createRouter();
  // "Getting started" checklist: a phone opened Noyau at least once.
  router.post("/api/setup/phone-seen", async (_request, response, next) => {
    try {
      const at = featureStore.get("phoneSeen")?.at || new Date().toISOString();
      if (!featureStore.get("phoneSeen")) await featureStore.set("phoneSeen", { at });
      response.json({ phoneSeenAt: at });
    } catch (error) {
      next(error);
    }
  });
  // Guided tour done or skipped, per profile: the phone app can lose its local storage between launches.
  router.get("/api/setup/tour-seen", (request, response) => {
    response.set("Cache-Control", "no-store").json({ seen: Boolean(request.profile?.id && featureStore.get("tourSeen")?.[request.profile.id]) });
  });
  router.post("/api/setup/tour-seen", async (request, response, next) => {
    try {
      const id = request.profile?.id;
      if (!id) return response.status(401).json({ error: "Sign in first." });
      const seen = featureStore.get("tourSeen") || {};
      if (!seen[id]) await featureStore.set("tourSeen", { ...seen, [id]: new Date().toISOString() });
      response.json({ seen: true });
    } catch (error) {
      next(error);
    }
  });
  router.put("/api/setup", async (request, response, next) => {
    try {
      if (!isAdminRequest(request)) return response.status(403).json({ error: "Administrators only." });
      const value = setupValue(request.body || {}, featureStore.get("setup") || {});
      await featureStore.set("setup", value);
      response.json({ setup: value });
    } catch (error) {
      next(error);
    }
  });
  return router;
}
