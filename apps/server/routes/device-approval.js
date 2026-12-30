// SPDX-License-Identifier: AGPL-3.0-only
import { DeviceApprovals } from "../device-approval.js";
import { isSignedInPerson } from "../http/signed-in-person.js";
import { takeOver } from "../waiting-cookie.js";
import { createRouter } from "./router.js";

const LASTING_ACCESS = [
  [/^\/api\/auth\/passkeys$/, "Passkey"],
  [/^\/api\/auth\/biometric\/devices$/, "Biometric unlock"],
  [/^\/api\/auth\/api-tokens$/, "API token"],
  [/^\/api\/extension\/(?:pair-requests\/[^/]+\/approve|pairing-codes)$/, "Chrome extension"],
  [/^\/api\/gateway\/keys$/, "Model gateway key"],
];

/** Before the session check: the waiting device asks whether it was let in. */
export function deviceApprovalPublicRoutes({ gate, issueSession, profileService }) {
  const router = createRouter();
  router.post("/api/auth/device-approval", async (request, response, next) => {
    try {
      response.set("Cache-Control", "no-store");
      const result = gate.collect(request.body?.request);
      if (result.status !== "approved" || !profileService.isActive(result.entry.profileId)) return response.json({ status: result.status === "expired" ? "expired" : "waiting" });
      const { profileId, method, remember, approvedBy } = result.entry;
      const profile = { ...profileService.getPublic(profileId), id: profileId };
      response.json({ status: "approved", ...(await issueSession(request, response, profile, { method, remember, approvedBy })) });
    } catch (error) { next(error); }
  });
  // After a single sign-on, the page asks for the request its own sign-in opened.
  router.post("/api/auth/device-approval/resume", (request, response) => {
    response.set("Cache-Control", "no-store").json({ waiting: takeOver(request, response) });
  });
  return router;
}

/** Tells the owner when a device that is itself new makes an access that outlives its session. */
export function lastingAccessAlerts({ gate }) {
  return (request, response, next) => {
    const label = request.method === "POST" && LASTING_ACCESS.find(([path]) => path.test(request.originalUrl.split("?")[0]))?.[1];
    if (label) response.once("finish", () => { if (response.statusCode < 300) void gate.lastingAccess(request, label); });
    next();
  };
}

export function deviceApprovalRoutes({ approvals, gate, isAdmin, isLocalCommand, settings, identityCheck, youngGuard, youngCheck, adminAudit }) {
  const router = createRouter();
  const refuse = (response) => response.status(403).json({ error: "Only a person signed in to this account can do this.", code: "person-only" });
  const answer = (handler) => async (request, response, next) => {
    response.set("Cache-Control", "no-store");
    try { await handler(request, response); } catch (error) {
      if (error.statusCode) return response.status(error.statusCode).json({ error: error.message, ...(error.code ? { code: error.code } : {}), ...(error.confirmRequired ? { confirmRequired: true } : {}) });
      next(error);
    }
  };

  router.get("/api/auth/device-requests", answer(async (request, response) => {
    const isCommand = isLocalCommand(request);
    if (!isCommand && !isSignedInPerson(request)) return refuse(response);
    response.json({ requests: approvals.list(isCommand ? null : request.sessionProfileId).map(DeviceApprovals.view) });
  }));
  // A person answers with the id of the request on screen; the command on this computer with the code the new device shows.
  router.post("/api/auth/device-requests/answer", answer(async (request, response) => {
    const { id, code, approve } = request.body || {};
    if (typeof approve !== "boolean") return response.status(400).json({ error: "Say whether to allow or refuse." });
    if (isLocalCommand(request)) { approvals.decide({ code: String(code || ""), approve }); return response.json({ ok: true }); }
    if (!isSignedInPerson(request)) return refuse(response);
    // Before the decision, which stays synchronous.
    const device = await gate.deviceOf(request);
    approvals.decide({ profileId: request.sessionProfileId, id: String(id || "-"), approve, approvedBy: device?.id || null });
    response.json({ ok: true });
  }));

  router.post("/api/auth/devices/:id/not-me", answer(async (request, response) => {
    if (!isSignedInPerson(request)) return refuse(response);
    const own = await gate.deviceOf(request);
    if (own?.id === request.params.id) return response.status(409).json({ error: "This is the device you are using.", code: "current-device" });
    await youngGuard.beforeRemoval(request, [request.params.id]);
    const count = await gate.disown(request.sessionProfileId, request.params.id, { except: own?.id });
    void adminAudit.record({ actorId: request.sessionProfileId, action: "device.not-me", targetId: request.sessionProfileId, details: { deviceId: request.params.id } });
    response.json({ ok: true, count });
  }));

  // What a device signed in for less than 24 hours can confirm a removal with.
  router.get("/api/auth/devices/confirm", answer(async (request, response) => {
    if (!isSignedInPerson(request)) return refuse(response);
    response.json({ confirm: youngCheck.methods(request.profile.id) });
  }));
  router.post("/api/auth/devices/confirm/options", answer(async (request, response) => {
    if (!isSignedInPerson(request)) return refuse(response);
    response.json(await youngCheck.passkeyOptions(request));
  }));

  const admin = (handler) => answer(async (request, response) => {
    if (!isAdmin(request) || !isSignedInPerson(request)) return response.status(403).json({ error: "Administrators only." });
    await handler(request, response);
  });
  const view = (request) => ({ ...settings.get(), confirm: identityCheck.methods(request.profile.id) });
  router.get("/api/auth/device-approval/settings", admin(async (request, response) => { response.json(view(request)); }));
  router.post("/api/auth/device-approval/settings/confirm", admin(async (request, response) => { response.json(await identityCheck.passkeyOptions(request)); }));
  router.put("/api/auth/device-approval/settings", admin(async (request, response) => {
    const { enabled } = request.body || {};
    if (typeof enabled !== "boolean") return response.status(400).json({ error: "Say whether to turn the approval on or off." });
    if (!enabled) await identityCheck.confirm(request);
    await settings.set(enabled);
    void adminAudit.record({ actorId: request.profile.id, action: "device-approval.settings", details: { enabled } });
    response.json(view(request));
  }));
  return router;
}
