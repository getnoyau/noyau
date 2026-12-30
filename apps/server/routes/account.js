// SPDX-License-Identifier: AGPL-3.0-only
import { buildAccountExport } from "../account-export.js";
import { noApiToken } from "../http/no-api-token.js";
import { createRouter } from "./router.js";

const CLEAR_SESSION_COOKIE = "noyau_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0; Secure";

// Authenticated account self-service routes: active login sessions, GDPR export, and self-deletion.
export function accountRoutes({
  gate,
  youngGuard,
  loginSessions,
  loginThrottle,
  loopbackApi,
  profileService,
  removeProfileEverywhere,
  requestAddress,
  signOutEverywhere,
  throttled,
  verifyPasswordAsync,
}) {
  const router = createRouter();

  // Signed-in devices: each user sees and revokes only their own sessions.
  router.get("/api/auth/sessions", (request, response) => {
    const sessions = loginSessions.list(request.profile.id).map((session) => ({
      ...session,
      current: session.id === request.loginSessionId,
    }));
    response.json({ sessions });
  });

  router.delete("/api/auth/sessions/:id", async (request, response, next) => {
    try {
      const session = loginSessions.list(request.profile.id).find((item) => item.id === request.params.id);
      if (!session) return response.status(404).json({ error: "Session not found." });
      await youngGuard.beforeRemoval(request, [session.deviceId]);
      await loginSessions.revoke(session.id);
      // A device signed out from the list is one the person no longer trusts: it needs an approval again.
      if (session.deviceId) await gate.forgetDevice(request.profile.id, session.deviceId);
      response.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  // Self-deletion (App Store 5.1.1(v)): re-checks password; the primary server account cannot be deleted.
  router.delete("/api/auth/account", noApiToken, async (request, response, next) => {
    try {
      const self = profileService.get(request.profile.id);
      if (request.sessionProfileId !== request.profile.id || !self) {
        return response.status(403).json({ error: "Only the signed-in person can delete their account." });
      }
      if (self.primary) {
        return response.status(409).json({
          error: "The server owner’s primary account cannot be deleted. Uninstalling Noyau deletes everything.",
          code: "primary-account",
        });
      }
      // Checked before signing out everywhere, so a refusal leaves the sessions alone.
      if (self.role === "admin" && !profileService.activeAdminIds(self.id).length) {
        return response.status(409).json({
          error: "You are the only administrator of this server: first make someone else an administrator (Administration › Accounts), then delete your account.",
          code: "last-admin",
        });
      }
      const remote = requestAddress(request);
      if (throttled(response, loginThrottle.retryAfter(remote))) return;
      const password = String(request.body?.password || "");
      loginThrottle.fail(remote);
      const ok = self.passwordHash && password
        ? await verifyPasswordAsync(password, self.passwordHash, self.passwordSalt)
        : false;
      if (!ok) {
        return response.status(403).json({ error: "Incorrect password.", code: "invalid-password" });
      }
      loginThrottle.clear(remote);
      const id = request.profile.id;
      await signOutEverywhere(id);
      await removeProfileEverywhere(id, { actorId: id, action: "user.self-remove", erase: true });
      response.setHeader("Set-Cookie", CLEAR_SESSION_COOKIE);
      response.json({ ok: true });
    } catch (error) {
      if (/administrateur/.test(error.message || "")) error.statusCode = 409;
      next(error);
    }
  });

  // Export of one's own data (GDPR access and portability), using the routes this person can already read.
  router.get("/api/auth/account/export", noApiToken, async (request, response, next) => {
    try {
      if (request.sessionProfileId !== request.profile.id || !profileService.get(request.profile.id)) {
        return response.status(403).json({ error: "Only the signed-in person can export their data." });
      }
      const exported = await buildAccountExport(loopbackApi(request), { server: request.headers.host || "" });
      const day = exported.exportedAt.slice(0, 10);
      response.setHeader("Content-Disposition", `attachment; filename="noyau-export-${day}.json"`);
      response.setHeader("Cache-Control", "no-store");
      response.json(exported);
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/auth/sessions/sign-out-others", async (request, response, next) => {
    try {
      await gate.deviceOf(request);
      await youngGuard.beforeRemoval(request, null);
      await gate.forgetAll(request.profile.id, { exceptSession: request.loginSessionId });
      const count = await loginSessions.revokeProfile(request.profile.id, { except: request.loginSessionId || "-" });
      response.json({ ok: true, count });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
