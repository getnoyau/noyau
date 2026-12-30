// SPDX-License-Identifier: AGPL-3.0-only
import { noApiToken } from "../http/no-api-token.js";
import { createRouter } from "./router.js";

// Signed-in devices that unlock with biometrics, and the account's API tokens.
export function authDeviceRoutes({ deviceOf = async () => null, apiTokens, biometricAuth, enrollThrottle, identityCheck, requestAddress, youngGuard }) {
  const router = createRouter();
  router.get("/api/auth/biometric/devices", (request, response) => {
    response.set("Cache-Control", "no-store").json({ devices: biometricAuth.list(request.profile.id) });
  });
  router.post("/api/auth/biometric/devices", async (request, response, next) => {
    const remote = requestAddress(request);
    const retry = enrollThrottle.retryAfter(remote);
    if (retry) return response.status(429).set("Retry-After", String(retry)).json({ error: "Too many attempts. Try again later.", code: "RATE_LIMITED" });
    try {
      const device = await biometricAuth.enroll(request.profile.id, request.body, { deviceId: (await deviceOf(request))?.id || null });
      enrollThrottle.clear(remote);
      response.set("Cache-Control", "no-store").status(201).json(device);
    } catch (error) {
      if (error.statusCode === 401) enrollThrottle.fail(remote);
      next(error);
    }
  });
  router.delete("/api/auth/biometric/devices/:id", async (request, response, next) => {
    try {
      await youngGuard.beforeRemoval(request, [biometricAuth.deviceIdOf(request.profile.id, request.params.id)]);
      await biometricAuth.revoke(request.profile.id, request.params.id);
      response.sendStatus(204);
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/auth/api-tokens", noApiToken, (request, response) => {
    response.set("Cache-Control", "no-store").json({ tokens: apiTokens.list(request.profile.id), confirm: identityCheck.methods(request.profile.id) });
  });
  router.post("/api/auth/api-tokens/confirm/options", noApiToken, async (request, response, next) => {
    try {
      response.set("Cache-Control", "no-store").json(await identityCheck.passkeyOptions(request));
    } catch (error) {
      next(error);
    }
  });
  // A token outlives the session that makes it: a stolen cookie must not turn into lasting access.
  // The machine key (scripts/noyau-api-token.mjs) already opens everything and has no password to give.
  router.post("/api/auth/api-tokens", noApiToken, async (request, response, next) => {
    try {
      if (!request.masterAuthenticated) await identityCheck.confirm(request);
      const token = await apiTokens.create(request.profile.id, request.body, { deviceId: (await deviceOf(request))?.id || null });
      response.set("Cache-Control", "no-store").status(201).json(token);
    } catch (error) {
      next(error);
    }
  });
  router.delete("/api/auth/api-tokens/:id", noApiToken, async (request, response, next) => {
    try {
      await youngGuard.beforeRemoval(request, [apiTokens.deviceIdOf(request.profile.id, request.params.id)]);
      const revoked = await apiTokens.revoke(request.profile.id, request.params.id);
      response.sendStatus(revoked ? 204 : 404);
    } catch (error) {
      next(error);
    }
  });
  return router;
}
