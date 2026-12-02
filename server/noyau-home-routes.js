// SPDX-License-Identifier: AGPL-3.0-only
import { E2E_HEADER } from "./noyau-home-e2e.js";

// How this request reached the instance: through the end-to-end channel, through the relay in clear (browser), or directly.
export const transportOf = (request) => (request.noyauHomeE2e ? "e2e" : request.noyauHome ? "relay" : "direct");

// Administration › Accès depuis l'extérieur › Noyau Connect : appairage, état, activation, coupure.
export function registerNoyauHomeRoutes(app, { isAdmin, home, onChange = async () => {} }) {
  const admin = (handler) => async (request, response, next) => {
    if (!isAdmin(request)) return response.status(403).json({ error: "Réservé aux administrateurs." });
    try {
      const result = await handler(request);
      response.set("Cache-Control", "no-store").json(result);
    } catch (error) {
      if (error.status) return response.status(error.status).json({ error: error.message });
      next(error);
    }
  };
  const changed = async (status) => { await onChange(status); return status; };
  app.get("/api/noyau-home", admin(async (request) => ({ ...home.status(), transport: transportOf(request) })));
  app.post("/api/noyau-home/pair", admin(async (request) => changed(await home.startPairing(typeof request.body?.name === "string" ? request.body.name : ""))));
  app.post("/api/noyau-home/pair/cancel", admin(async () => home.cancelPairing()));
  app.post("/api/noyau-home/enabled", admin(async (request) => {
    if (typeof request.body?.enabled !== "boolean") throw Object.assign(new Error("Indique enabled : true ou false."), { status: 400 });
    return changed(await home.setEnabled(request.body.enabled));
  }));
  app.delete("/api/noyau-home", admin(async () => changed(await home.unpair())));
}

// Requête arrivée par le tunnel : adresse du visiteur, HTTPS de bout en bout côté navigateur, hôte public du relais.
export function relayedRequestMiddleware(home) {
  return (request, _response, next) => {
    if (!home.isRelayed(request)) {
      // L'en-tête secret ne doit jamais atteindre une route s'il n'est pas authentique.
      if (request.headers["x-noyau-home-relay"]) delete request.headers["x-noyau-home-relay"];
      if (request.headers[E2E_HEADER]) delete request.headers[E2E_HEADER];
      return next();
    }
    // Only the instance's own channel endpoint sets this header: the relay's x-noyau-home-* headers are stripped on the way in.
    if (request.headers[E2E_HEADER] === "1") Object.defineProperty(request, "noyauHomeE2e", { value: true });
    const visitor = String(request.headers["x-forwarded-for"] || "").split(",")[0].trim() || "relais";
    Object.defineProperty(request, "noyauHome", { value: true });
    Object.defineProperty(request, "ip", { value: visitor, configurable: true });
    Object.defineProperty(request, "secure", { value: true, configurable: true });
    Object.defineProperty(request, "protocol", { value: "https", configurable: true });
    next();
  };
}
