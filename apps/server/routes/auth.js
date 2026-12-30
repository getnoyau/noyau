// SPDX-License-Identifier: AGPL-3.0-only
import { enterThrottles } from "../security.js";
import { sessionTokenExposable } from "../session-exposure.js";
import { createRouter } from "./router.js";

const MAX_IDENTIFIER_CHARS = 254;
const CLEAR_SESSION_COOKIE = "noyau_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0; Secure";

const LOGIN_REFUSED = {
  invalid: [401, "Incorrect username or password.", "invalid-credentials"],
  disabled: [403, "Account disabled. Contact an administrator.", "profile-disabled"],
  pending: [403, "Your account is awaiting an administrator's approval.", "profile-pending"],
};

// Public authentication routes: profile picker, first-run setup, login, signup, invitations, switch, logout, and session check.
export function authRoutes({
  adminAudit,
  authSettings,
  authenticated,
  clearSetupCode,
  ensureProfileRuntime,
  exchangesKey = () => false,
  gate,
  identifierThrottle,
  identifierThrottleKey,
  invitations,
  issueSession,
  loginAttempts,
  loginSessions,
  loginThrottle,
  primaryProfileId,
  profileService,
  requestAddress,
  sendAvatar,
  setupCodeMatches,
  signOutEverywhere,
  oidcStatus = () => ({ enabled: false, providerName: "SSO" }),
  signupThrottle,
  throttled,
  tokenMatches,
}) {
  const router = createRouter();
  const isPickerProfile = (profile) => profileService.isActive(profile.id) && profile.hasPassword;

  const countAttempt = (remote, identifierKey) => { loginThrottle.fail(remote); if (identifierKey) identifierThrottle.fail(identifierKey); };
  // A new device from the Internet: the same answer whatever the credentials were (device-approval.js).
  function waitForApproval(request, response, { result, remote, identifier, method }) {
    const isRight = result.status === "ok";
    loginAttempts.record({ outcome: isRight ? "blocked" : "failed", address: remote, identifier, method, reason: isRight ? "needs-approval" : "invalid-credentials" });
    response.status(202).setHeader("Cache-Control", "no-store");
    response.json(gate.wait(request, { profileId: isRight ? result.profile.id : null, method, remember: Boolean(request.body?.remember) }));
  }

  // Login screen: no account list unless the admin explicitly enables the profile picker (local family use).
  router.get("/api/auth/profiles", (_request, response) => {
    response.setHeader("Cache-Control", "no-store");
    const settings = authSettings();
    const setupNeeded = profileService.setupNeeded();
    const profiles = settings.picker && !setupNeeded
      ? profileService.list()
        .filter(isPickerProfile)
        .map(({ id, name, theme, primary, avatarVersion }) => ({
          id,
          name,
          theme,
          primary,
          avatarUrl: avatarVersion
            ? `/api/auth/profiles/${encodeURIComponent(id)}/avatar?s=128&v=${encodeURIComponent(avatarVersion)}`
            : null,
        }))
      : [];
    response.json({ profiles, picker: settings.picker, signup: settings.signup, setupNeeded, oidc: setupNeeded ? { enabled: false, providerName: "SSO" } : oidcStatus() });
  });

  // The login picker already shows these names before sign-in: their photos follow, and nothing when the picker is off.
  router.get("/api/auth/profiles/:id/avatar", async (request, response, next) => {
    try {
      const profile = authSettings().picker && !profileService.setupNeeded()
        ? profileService.getPublic(request.params.id)
        : null;
      if (!profile || !isPickerProfile(profile)) return response.status(404).end();
      await sendAvatar(request, response, profile);
    } catch (error) {
      next(error);
    }
  });

  // First admin of a fresh install: requires the setup code printed at startup.
  router.post("/api/setup", async (request, response, next) => {
    try {
      const remote = requestAddress(request);
      if (throttled(response, loginThrottle.retryAfter(remote))) return;
      if (!profileService.setupNeeded()) {
        return response.status(409).json({ error: "Setup already completed." });
      }
      // The machine access key remains accepted for installs started before setup codes existed.
      if (!setupCodeMatches(request.body?.code) && !tokenMatches(request.body?.code)) {
        loginThrottle.fail(remote);
        return response.status(401).json({ error: "Incorrect setup code." });
      }
      loginThrottle.clear(remote);
      const profile = await profileService.completeSetup(request.body);
      await clearSetupCode();
      await adminAudit.record({ actorId: profile.id, action: "instance.setup", targetId: profile.id });
      response.json(await issueSession(request, response, profile, { remember: Boolean(request.body?.remember), method: "setup" }));
    } catch (error) {
      next(error);
    }
  });

  // Identifier (username, email, or display name) + password; without an identifier, only the machine access key is accepted.
  router.post("/api/auth", async (request, response, next) => {
    let leave = null;
    try {
      const remote = requestAddress(request);
      const credential = String(request.body?.password || request.body?.token || "");
      const identifier = String(request.body?.identifier || request.body?.profileId || "")
        .trim()
        .toLowerCase()
        .slice(0, MAX_IDENTIFIER_CHARS);
      const identifierKey = identifier
        ? identifierThrottleKey(request, identifier, profileService.findByIdentifier(identifier))
        : null;
      // Parallel attempts share the same budget: a check only starts when a failure would still fit in it.
      leave = await enterThrottles([loginThrottle, remote], ...(identifierKey ? [[identifierThrottle, identifierKey]] : []));
      const retryAfter = identifierKey ? identifierThrottle.retryAfter(identifierKey) : 0;
      if (throttled(response, loginThrottle.retryAfter(remote), retryAfter)) {
        loginAttempts.record({ outcome: "blocked", address: remote, identifier });
        return;
      }
      const method = identifier ? "password" : "access-key";
      // Decided before the check, and counted as an attempt either way: the answer and the limit are the same for a right password.
      const mustWait = gate.mustWait(request, identifier ? profileService.findByIdentifier(identifier) : primaryProfileId, method);
      if (mustWait) countAttempt(remote, identifierKey);
      let result;
      if (identifier) {
        result = await profileService.loginAsync(identifier, credential);
      } else {
        result = tokenMatches(credential)
          ? { status: "ok", profile: { ...profileService.getPublic(primaryProfileId), id: primaryProfileId } }
          : { status: "invalid" };
      }
      if (mustWait) return waitForApproval(request, response, { result, remote, identifier, method });
      if (result.status !== "ok") {
        loginThrottle.fail(remote);
        if (identifierKey) identifierThrottle.fail(identifierKey);
        const [code, error, reason] = LOGIN_REFUSED[result.status] || LOGIN_REFUSED.invalid;
        loginAttempts.record({ outcome: "failed", address: remote, identifier, method, reason });
        return response.status(code).json({ error, code: reason });
      }
      loginAttempts.record({ outcome: "ok", address: remote, identifier: identifier || result.profile?.name, method });
      loginThrottle.clear(remote);
      if (identifierKey) identifierThrottle.clear(identifierKey);
      const session = await issueSession(request, response, result.profile, {
        remember: Boolean(request.body?.remember),
        method,
      });
      response.json(session);
    } catch (error) {
      next(error);
    } finally {
      leave?.();
    }
  });

  // Open or approval-gated registration, controlled by admin settings (closed by default).
  router.post("/api/auth/signup", async (request, response, next) => {
    try {
      const remote = requestAddress(request);
      if (throttled(response, signupThrottle.retryAfter(remote))) return;
      const { signup } = authSettings();
      if (signup === "closed" || profileService.setupNeeded()) {
        return response.status(403).json({
          error: "Sign-ups are closed. Ask an administrator for an invitation.",
          code: "signup-closed",
        });
      }
      signupThrottle.fail(remote);
      const { name, email, password } = request.body || {};
      if (!String(password || "").trim()) return response.status(400).json({ error: "Password required." });
      if (!String(email || "").trim()) return response.status(400).json({ error: "Email address required." });
      const pending = signup === "approval";
      const profile = await profileService.create({ name, email, password, role: "user", pending });
      await ensureProfileRuntime(profile.id);
      await adminAudit.record({ actorId: profile.id, action: pending ? "user.signup-request" : "user.signup", targetId: profile.id });
      if (pending) return response.status(202).json({ ok: true, pending: true });
      response.status(201).json(await issueSession(request, response, profile, { method: "signup" }));
    } catch (error) {
      next(error);
    }
  });

  // Invitation or password-reset link: the user chooses a password with the received code and signs in directly.
  router.get("/api/auth/invitation", (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    const remote = requestAddress(request);
    if (throttled(response, loginThrottle.retryAfter(remote))) return;
    const entry = invitations.peek(String(request.query.code || ""));
    const profile = entry && profileService.isActive(entry.profileId) ? profileService.getPublic(entry.profileId) : null;
    if (!profile) {
      loginThrottle.fail(remote);
      return response.status(404).json({ error: "Invalid or expired invitation." });
    }
    response.json({
      profile: { id: entry.profileId, name: profile.name },
      kind: entry.kind || "invite",
      expiresAt: entry.expiresAt,
    });
  });

  router.post("/api/auth/invitation", async (request, response, next) => {
    try {
      const remote = requestAddress(request);
      if (throttled(response, loginThrottle.retryAfter(remote))) return;
      const entry = invitations.peek(String(request.body?.code || ""));
      if (!entry || !profileService.isActive(entry.profileId)) {
        loginThrottle.fail(remote);
        return response.status(404).json({ error: "Invalid or expired invitation." });
      }
      if (!String(request.body?.password || "").trim()) {
        return response.status(400).json({ error: "Password required." });
      }
      const profile = await profileService.setPassword(entry.profileId, request.body.password);
      await invitations.consume(request.body.code);
      loginThrottle.clear(remote);
      const reset = entry.kind === "reset";
      // New password: revoke all devices still signed in with the previous one.
      if (reset) await signOutEverywhere(profile.id);
      await adminAudit.record({
        actorId: profile.id,
        action: reset ? "user.password-reset-done" : "user.invite-accept",
        targetId: profile.id,
      });
      response.json(await issueSession(request, response, profile, { method: reset ? "reset" : "invite", invitedBy: entry.createdBy || null }));
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/auth/switch", async (request, response, next) => {
    let leave = null;
    try {
      const remote = requestAddress(request);
      const profileId = request.body?.profileId || null;
      if (!profileId) return response.status(400).json({ error: "Profile ID required." });
      const identifierKey = identifierThrottleKey(request, String(profileId).toLowerCase(), String(profileId));
      leave = await enterThrottles([loginThrottle, remote], [identifierThrottle, identifierKey]);
      if (throttled(response, loginThrottle.retryAfter(remote), identifierThrottle.retryAfter(identifierKey))) return;
      const mustWait = gate.mustWait(request, String(profileId), "password");
      if (mustWait) countAttempt(remote, identifierKey);
      const result = await profileService.loginAsync(profileId, request.body?.password || request.body?.token);
      if (mustWait) return waitForApproval(request, response, { result, remote, identifier: String(profileId), method: "password" });
      if (result.status !== "ok") {
        loginThrottle.fail(remote);
        identifierThrottle.fail(identifierKey);
        const [code, error, reason] = LOGIN_REFUSED[result.status] || LOGIN_REFUSED.invalid;
        return response.status(code).json({
          error: result.status === "invalid" ? "Wrong password for this profile." : error,
          code: reason,
        });
      }
      loginThrottle.clear(remote);
      identifierThrottle.clear(identifierKey);
      const session = await issueSession(request, response, result.profile);
      response.json(session);
    } catch (error) {
      next(error);
    } finally {
      leave?.();
    }
  });

  router.post("/api/logout", async (request, response, next) => {
    try {
      if (authenticated(request) && request.loginSessionId) {
        await loginSessions.revoke(request.loginSessionId);
      }
      response.setHeader("Set-Cookie", CLEAR_SESSION_COOKIE);
      response.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  router.get("/api/auth/session", async (request, response, next) => {
    try {
    // An agent token must not be swapped for its owner's login token (that would escape the agent route policy).
    const ok = authenticated(request)
      && !request.agentSessionId
      && profileService.isActive(request.sessionProfileId || primaryProfileId);
    const profile = ok ? profileService.getPublic(request.sessionProfileId || primaryProfileId) : null;
    // The access key is never handed back. An app or a page that still holds it gets a registered session instead, once.
    if (ok && request.masterAuthenticated) {
      return response.json({ authenticated: true, ...(exchangesKey(request) ? await issueSession(request, response, { ...profile, id: primaryProfileId }, { remember: true, method: "access-key" }) : {}), profile });
    }
    if (ok) await gate.keepKnown(request, response);
    // A web page never gets the token back: it authenticates with the HttpOnly cookie only.
    if (!sessionTokenExposable(request)) {
      return response.status(ok ? 200 : 401).json({ authenticated: ok, profile });
    }
    response.status(ok ? 200 : 401).json({ authenticated: ok, profile, token: (ok && request.loginSessionId && request.rawSessionToken) || null });
    } catch (error) { next(error); }
  });

  return router;
}
