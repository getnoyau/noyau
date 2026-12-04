// SPDX-License-Identifier: AGPL-3.0-only
import { noApiToken } from "../http/no-api-token.js";
import { createRouter } from "./router.js";

// Signed-in devices that unlock with biometrics, and the account's API tokens.
export function authDeviceRoutes({ apiTokens, biometricAuth, enrollThrottle, requestAddress }) {
  const router = createRouter();
  router.get("/api/auth/biometric/devices", (request, response) => {
    response.set("Cache-Control", "no-store").json({ devices: biometricAuth.list(request.profile.id) });
  });
  router.post("/api/auth/biometric/devices", async (request, response, next) => {
    const remote = requestAddress(request);
    const retry = enrollThrottle.retryAfter(remote);
    if (retry) return response.status(429).set("Retry-After", String(retry)).json({ error: "Too many attempts. Try again later.", code: "RATE_LIMITED" });
    try {
      const device = await biometricAuth.enroll(request.profile.id, request.body);
      enrollThrottle.clear(remote);
      response.set("Cache-Control", "no-store").status(201).json(device);
    } catch (error) {
      if (error.statusCode === 401) enrollThrottle.fail(remote);
      next(error);
    }
  });
  router.delete("/api/auth/biometric/devices/:id", async (request, response, next) => {
    try {
      await biometricAuth.revoke(request.profile.id, request.params.id);
      response.sendStatus(204);
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/auth/api-tokens", noApiToken, (request, response) => {
    response.set("Cache-Control", "no-store").json({ tokens: apiTokens.list(request.profile.id) });
  });
  router.post("/api/auth/api-tokens", noApiToken, async (request, response, next) => {
    try {
      const token = await apiTokens.create(request.profile.id, request.body);
      response.set("Cache-Control", "no-store").status(201).json(token);
    } catch (error) {
      next(error);
    }
  });
  router.delete("/api/auth/api-tokens/:id", noApiToken, async (request, response, next) => {
    try {
      const revoked = await apiTokens.revoke(request.profile.id, request.params.id);
      response.sendStatus(revoked ? 204 : 404);
    } catch (error) {
      next(error);
    }
  });
  return router;
}
