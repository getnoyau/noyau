// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// /api/remote-control: how to reach the RustDesk of the computer that runs Noyau, for its owner only.
import { httpError } from "../http-error.js";
import { createRouter } from "./router.js";

/** @param {{ remoteControl: ReturnType<typeof import("../remote-control.js").createRemoteControl>, primaryProfileId: string }} deps */
export function remoteControlRoutes({ remoteControl, primaryProfileId }) {
  const router = createRouter();
  // An agent or an API token must not send the owner to type the computer's password somewhere else.
  const handle = (work) => async (/** @type {any} */ request, /** @type {any} */ response, /** @type {any} */ next) => {
    try {
      if (request.agentSessionId || request.apiTokenId || request.profile?.id !== primaryProfileId) throw httpError("Only the computer owner controls this computer.", 403);
      await work(request);
      response.set("Cache-Control", "no-store").json(await remoteControl.read(request.socket.localAddress || ""));
    } catch (error) {
      next(error);
    }
  };
  router.get("/api/remote-control", handle(async () => {}));
  router.put("/api/remote-control", handle((request) => remoteControl.save(request.body?.address)));
  return router;
}
