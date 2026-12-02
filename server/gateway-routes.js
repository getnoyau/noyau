// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import express from "express";
import { GatewayKeyService, GatewayPolicyService, GatewayProviderService, GatewayUsageService, RateLimiter, modelAllowed } from "./gateway-store.js";
import { gatewayRouter } from "./gateway-relay.js";
import { canonicalModel, resolvePrice } from "./usage-pricing.js";

export async function createGateway({ dataDir, profiles, fetchFn, now, log, ollama = null, engineEnabled, priceOverrides = () => ({}) }) {
  const dir = path.join(path.resolve(dataDir), "gateway");
  const keys = new GatewayKeyService({ dir, profiles, now });
  const providers = new GatewayProviderService({ dir, fetchFn, now, ollama, engineEnabled });
  const policy = new GatewayPolicyService({ dir, profiles });
  const usage = new GatewayUsageService({ dir, now });
  // Coût équivalent API, avec les prix réglés sur la page Usage ; modèle sans tarif = estimation signalée.
  const price = (model) => {
    const overrides = priceOverrides() || {};
    return resolvePrice(overrides[canonicalModel(model)]?.mapTo || model, { overrides });
  };
  await Promise.all([keys.load(), providers.load(), policy.load(), usage.load()]);
  const services = { keys, providers, policy, usage, profiles, limiter: new RateLimiter({ now }) };
  return { ...services, relay: gatewayRouter({ ...services, now, log }), api: gatewayApiRoutes({ ...services, price }) };
}

// Gestion de la passerelle depuis l'interface (session Noyau) : chacun ses clés et son usage, l'admin les fournisseurs et les règles.
// Un jeton nyk_ ou une clé ny_ n'ouvre jamais ces routes : on ne gère pas des clés avec une clé.
export function gatewayApiRoutes({ keys, providers, policy, usage, profiles, price = null }) {
  const router = express.Router();
  const handle = (work) => async (request, response, next) => {
    try { response.set("Cache-Control", "no-store").json(await work(request, response)); } catch (error) { next(error); }
  };
  const nameOf = (id) => profiles.get(id)?.name || null;
  const adminOnly = (request, response, next) => (profiles.isAdmin(request.profile?.id) ? next() : response.status(403).json({ error: "Réservé aux administrateurs." }));

  router.use((request, response, next) => {
    if (request.apiTokenId) return response.status(403).json({ error: "La passerelle se gère depuis une session Noyau, pas avec un jeton API." });
    next();
  });

  router.get("/status", handle(async (request) => {
    await providers.refresh();
    const id = request.profile.id;
    const rule = policy.effective(id);
    const current = policy.get();
    return {
      enabled: current.enabled,
      maxBodyMb: current.maxBodyMb,
      admin: profiles.isAdmin(id),
      rule,
      tokensToday: usage.tokensToday(id),
      models: providers.exposed().filter((model) => modelAllowed(rule, model.id)).map((model) => ({ id: model.id, provider: model.providerName })),
    };
  }));

  router.get("/keys", handle((request) => ({ keys: keys.list(request.profile.id) })));
  router.post("/keys", handle(async (request, response) => { response.status(201); return keys.create(request.profile.id, request.body || {}); }));
  router.delete("/keys/:id", async (request, response, next) => {
    try { response.sendStatus((await keys.revoke(request.profile.id, request.params.id)) ? 204 : 404); } catch (error) { next(error); }
  });
  router.get("/usage", handle((request) => usage.summary({ price, profileId: request.profile.id, days: request.query.days, keyNames: (id) => keys.nameOf(id) })));

  router.use("/admin", adminOnly);
  router.get("/admin/overview", handle(async () => (await providers.refresh(), {
    policy: policy.get(),
    providers: providers.list(),
    models: providers.exposed().map((model) => ({ id: model.id, provider: model.providerName })),
    profiles: profiles.list().map((profile) => ({ id: profile.id, name: profile.name, role: profiles.isAdmin(profile.id) ? "admin" : "user", disabled: Boolean(profile.disabled) })),
    keys: keys.listAll().map((key) => ({ ...key, profileName: nameOf(key.profileId) || key.profileId })),
  })));
  router.put("/admin/policy", handle((request) => policy.set(request.body || {})));
  router.post("/admin/providers", handle(async (request, response) => { response.status(201); return providers.create(request.body || {}); }));
  router.post("/admin/providers/test", handle((request) => providers.test(request.body || {})));
  router.patch("/admin/providers/:id", handle((request) => providers.update(request.params.id, request.body || {})));
  router.post("/admin/providers/:id/import", handle((request) => providers.importModels(request.params.id)));
  router.delete("/admin/providers/:id", async (request, response, next) => {
    try { response.sendStatus((await providers.remove(request.params.id)) ? 204 : 404); } catch (error) { next(error); }
  });
  router.delete("/admin/keys/:id", async (request, response, next) => {
    try { response.sendStatus((await keys.revoke(null, request.params.id)) ? 204 : 404); } catch (error) { next(error); }
  });
  router.get("/admin/usage", handle((request) => usage.summary({ price, profileId: typeof request.query.profile === "string" && request.query.profile ? request.query.profile : null, days: request.query.days, keyNames: (id) => keys.nameOf(id), profileNames: nameOf })));
  return router;
}
