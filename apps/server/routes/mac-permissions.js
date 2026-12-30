// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// /api/mac-permissions: what macOS allows this Noyau, for the computer owner only.
import { httpError } from "../http-error.js";
import { createRouter } from "./router.js";

/** @param {{ macPermissions: ReturnType<typeof import("../mac-permissions.js").createMacPermissions>, primaryProfileId: string }} deps */
export function macPermissionsRoutes({ macPermissions, primaryProfileId }) {
  const router = createRouter();
  // An agent or an API token must not make macOS ask its owner anything.
  const handle = (work) => async (/** @type {any} */ request, /** @type {any} */ response, /** @type {any} */ next) => {
    try {
      if (request.agentSessionId || request.apiTokenId || request.profile?.id !== primaryProfileId) throw httpError("Only the computer owner manages its permissions.", 403);
      await work(request);
      response.set("Cache-Control", "no-store").json(await macPermissions.view());
    } catch (error) {
      next(error);
    }
  };
  router.get("/api/mac-permissions", handle(async () => {}));
  router.post("/api/mac-permissions/ask", handle(async (request) => {
    if (!macPermissions.ask(String(request.body?.folder || ""))) throw httpError("This folder cannot be asked for.", 400);
  }));
  router.post("/api/mac-permissions/settings", handle(() => macPermissions.openSettings()));
  return router;
}
