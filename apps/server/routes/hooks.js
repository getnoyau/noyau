// SPDX-License-Identifier: AGPL-3.0-only
import { createRouter } from "./router.js";

export function hookRoutes({ turnHooks }) {
  const router = createRouter();
  router.post("/api/hooks/notify", async (request, response, next) => {
    try {
      const { status, body, after } = await turnHooks.handle(request);
      response.status(status).json(body);
      if (after) after();
    } catch (error) {
      next(error);
    }
  });
  return router;
}
