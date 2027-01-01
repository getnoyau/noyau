// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// /api/remote-screen: whether this computer can show its screen to its owner, the owner's switch, the fresh confirmation, and Stop.
import { httpError } from "../http-error.js";
import { isSignedInPerson } from "../http/signed-in-person.js";
import { createRouter } from "./router.js";

const SWITCHED_OFF = "The screen inside Noyau is switched off: its owner turns it on in Remote control.";

/** @param {{ remoteScreen: any, tickets: any, identityCheck: any, isAvailable: () => boolean, primaryProfileId: string, isEnabled: () => boolean, setEnabled: (isOn: boolean, actorId: string) => Promise<void> }} deps */
export function remoteScreenRoutes({ remoteScreen, tickets, identityCheck, isAvailable, primaryProfileId, isEnabled, setEnabled }) {
  const router = createRouter();
  const handle = (work) => async (/** @type {any} */ request, /** @type {any} */ response, /** @type {any} */ next) => {
    try {
      if (request.agentSessionId || request.apiTokenId || request.profile?.id !== primaryProfileId) throw httpError("Only the computer owner sees this screen.", 403);
      response.set("Cache-Control", "no-store").json(await work(request));
    } catch (error) {
      if (error.retryAfter) response.set("Retry-After", String(error.retryAfter));
      if (error.confirmRequired) return response.status(error.statusCode).json({ error: error.message, confirmRequired: true });
      next(error);
    }
  };
  const assertOn = () => { if (!isEnabled()) throw httpError(SWITCHED_OFF, 403); };
  // Off until the owner turns it on, by hand in their own session: never a token or an agent of this computer.
  router.put("/api/remote-screen", handle(async (request) => {
    if (!isSignedInPerson(request)) throw httpError("Only the computer owner, signed in, turns this on or off.", 403);
    const isOn = request.body?.enabled === true;
    await setEnabled(isOn, request.profile.id);
    if (!isOn) await remoteScreen.stop("stopped");
    return { enabled: isEnabled() };
  }));
  router.get("/api/remote-screen", handle(async (request) => ({ available: isAvailable(), enabled: isEnabled(), methods: identityCheck.methods(request.profile.id), active: remoteScreen.state() })));
  router.post("/api/remote-screen/passkey-options", handle((request) => { assertOn(); return identityCheck.passkeyOptions(request); }));
  router.post("/api/remote-screen/unlock", handle(async (request) => {
    assertOn();
    await identityCheck.confirm(request);
    return { ticket: tickets.issue({ profileId: request.profile.id, loginId: request.loginSessionId || "" }) };
  }));
  router.post("/api/remote-screen/stop", handle(async () => { await remoteScreen.stop("stopped"); return { active: remoteScreen.state() }; }));
  return router;
}
