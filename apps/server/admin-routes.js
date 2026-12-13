// SPDX-License-Identifier: AGPL-3.0-only
// Admin control centre: accounts, roles, invitations, shares, disk and activity, action log.
// An admin governs access without reading content: they can remove a share, never grant themselves one.
import express from "express";
import { RESET_TTL_MS } from "./invitations.js";
import { cleanGrants } from "./profile-service.js";

const fail = (statusCode, message, publicCode) => Object.assign(new Error(message), { statusCode, ...(publicCode ? { publicCode } : {}) });

// Without a sandbox, a member who launches agents or opens a terminal acts on the host with Noyau's rights.
const HOST_GRANTS = Object.freeze(["agents", "terminal"]);
const SANDBOX_MISSING = "Sandbox unavailable (bwrap): this member would act on the machine with Noyau's privileges and could read other accounts' data. Confirm explicitly to enable anyway, or install bwrap.";
export function hostExposed({ role, primary, disabled, pending, grants }) {
  if (primary || role === "admin" || disabled || pending) return false;
  const clean = cleanGrants(grants, true);
  return HOST_GRANTS.some((key) => clean[key]);
}

export function adminRoutes({ loginAttempts = null, system = null, profiles, audit, invitations, activity, usage, shares, revokeShare, toggleShare = null, shareAgent = null, shareableAgents = null, sessions, signOut, settings, onCreated = async () => {}, onRemoved = async () => {}, onDisabled = async () => {}, onGrantsChanged = async () => {}, sandboxed = () => true }) {
  const router = express.Router();
  router.use((request, response, next) => (profiles.isAdmin(request.profile?.id) && !request.apiTokenId && !request.agentSessionId ? next() : response.status(403).json({ error: "Administrators only." })));
  const handle = (fn) => async (request, response, next) => {
    try { response.json(await fn(request, response)); } catch (error) { next(error); }
  };
  const log = (request, action, targetId = null, details = null) => audit.record({ actorId: request.profile.id, action, targetId, details });
  // Switching an account to "active with execution rights" without bwrap: refused unless confirmUnsandboxed, and the confirmation is logged.
  const guardSandbox = async (request, before, after, targetId) => {
    if (sandboxed() || !hostExposed(after) || (before && hostExposed(before))) return;
    if (request.body?.confirmUnsandboxed !== true) throw fail(409, SANDBOX_MISSING, "sandbox-missing");
    await log(request, "user.unsandboxed", targetId, { grants: HOST_GRANTS.filter((key) => cleanGrants(after.grants, true)[key]) });
  };
  // getPublic() omits the id.
  const publicProfile = (id) => (profiles.get(id) ? { ...profiles.getPublic(id), id } : null);
  const target = (id) => {
    const profile = publicProfile(id);
    if (!profile) throw fail(404, "User not found.");
    return profile;
  };
  // Whoever holds the primary account owns this machine: other administrators cannot open a way into it.
  const primaryGuard = (request, profile) => {
    if (profile.primary && request.params.id !== request.profile.id) throw fail(403, "Only the primary account can change its own sign-in.", "primary-account");
  };
  const view = async (profile) => ({
    id: profile.id,
    name: profile.name,
    avatarUrl: profile.avatarUrl || null,
    role: profile.primary ? "admin" : profile.role,
    primary: Boolean(profile.primary),
    disabled: Boolean(profile.disabled),
    disabledAt: profile.disabledAt || null,
    pending: Boolean(profile.pending),
    email: profile.email || null,
    limits: profile.limits || { engines: null, maxAgents: null },
    grants: cleanGrants(profile.grants, true),
    sessions: sessions.list(profile.id).length,
    hasPassword: Boolean(profile.hasPassword),
    createdAt: profile.createdAt || null,
    appearance: profile.appearance || null,
    invitation: invitations.pending(profile.id),
    activity: activity.get(profile.id),
    usage: await usage(profile.id),
  });

  router.get("/users", handle(async () => ({ users: await Promise.all(profiles.list().map(view)) })));

  router.post("/users", handle(async (request, response) => {
    const { name, role, password, email, limits, grants } = request.body || {};
    await guardSandbox(request, null, { role: role === "admin" ? "admin" : "user", grants: cleanGrants(grants, false) }, null);
    const profile = await profiles.create({ name, email, limits, grants, role: role === "admin" ? "admin" : "user", password: password || null });
    await onCreated(profile);
    await log(request, "user.create", profile.id, { name: profile.name, role: profile.role });
    let invitation = null;
    if (!password) {
      invitation = await invitations.create(profile.id, { createdBy: request.profile.id });
      await log(request, "user.invite", profile.id);
    }
    response.status(201);
    return { user: await view(publicProfile(profile.id)), invitation };
  }));

  router.patch("/users/:id", handle(async (request) => {
    const before = target(request.params.id);
    const { name, role, disabled, email, limits, grants } = request.body || {};
    if (disabled === true && request.params.id === request.profile.id) throw fail(400, "Cannot disable your own account.");
    const current = profiles.get(request.params.id) || {};
    await guardSandbox(request, { ...before, grants: current.grants }, {
      ...before,
      role: role !== undefined ? role : before.role,
      disabled: typeof disabled === "boolean" ? disabled : before.disabled,
      grants: grants !== undefined ? cleanGrants(grants, cleanGrants(current.grants, true)) : current.grants,
    }, request.params.id);
    if (name !== undefined && name !== before.name) {
      await profiles.update(request.params.id, { name });
      await log(request, "user.rename", request.params.id, { from: before.name, to: name });
    }
    if (email !== undefined && (email || null) !== before.email) {
      primaryGuard(request, before);
      await profiles.setEmail(request.params.id, email);
      await log(request, "user.email", request.params.id);
    }
    if (limits !== undefined) {
      await profiles.setLimits(request.params.id, limits);
      await log(request, "user.limits", request.params.id, profiles.get(request.params.id).limits);
    }
    if (grants !== undefined) {
      const was = cleanGrants(before.grants, true);
      const next = cleanGrants((await profiles.setGrants(request.params.id, grants)).grants, true);
      await onGrantsChanged(request.params.id, was, next);
      await log(request, "user.grants", request.params.id, next);
    }
    if (role !== undefined && role !== before.role) {
      await profiles.setRole(request.params.id, role);
      await log(request, "user.role", request.params.id, { from: before.role, to: role });
    }
    if (typeof disabled === "boolean" && disabled !== Boolean(before.disabled)) {
      await profiles.setDisabled(request.params.id, disabled);
      if (disabled) {
        await invitations.revoke(request.params.id);
        await signOut(request.params.id);
        // Gateway keys: a re-activation revives none.
        await onDisabled(request.params.id);
      }
      await log(request, disabled ? "user.disable" : "user.enable", request.params.id);
    }
    return { user: await view(publicProfile(request.params.id)) };
  }));

  router.delete("/users/:id", handle(async (request) => {
    const profile = target(request.params.id);
    if (request.params.id === request.profile.id) throw fail(400, "Cannot delete your own account.");
    await profiles.remove(request.params.id);
    await invitations.revoke(request.params.id);
    await sessions.revokeProfile(request.params.id);
    await activity.forget(request.params.id);
    await onRemoved(request.params.id);
    await log(request, "user.remove", request.params.id, { name: profile.name });
    return { ok: true };
  }));

  router.post("/users/:id/invitation", handle(async (request) => {
    const profile = target(request.params.id);
    primaryGuard(request, profile);
    if (profile.disabled) throw fail(400, "Re-enable the account before inviting it.");
    const invitation = await invitations.create(request.params.id, { createdBy: request.profile.id });
    await log(request, "user.invite", request.params.id);
    return { invitation };
  }));

  router.delete("/users/:id/invitation", handle(async (request) => {
    target(request.params.id);
    await invitations.revoke(request.params.id);
    await log(request, "user.invite-cancel", request.params.id);
    return { ok: true };
  }));

  router.post("/users/:id/approve", handle(async (request) => {
    const profile = target(request.params.id);
    if (!profile.pending) throw fail(400, "This account is not awaiting approval.");
    const current = profiles.get(request.params.id) || {};
    await guardSandbox(request, { ...profile, grants: current.grants }, { ...profile, pending: false, grants: current.grants }, request.params.id);
    await profiles.approve(request.params.id);
    await log(request, "user.approve", request.params.id);
    return { user: await view(publicProfile(request.params.id)) };
  }));

  // Single-use reset link, valid 24 h: the admin passes it on, never sees the chosen password.
  router.post("/users/:id/reset-link", handle(async (request) => {
    const profile = target(request.params.id);
    primaryGuard(request, profile);
    if (profile.disabled) throw fail(400, "Re-enable the account before resetting its password.");
    if (profile.pending) throw fail(400, "Approve this account's sign-up first.");
    const invitation = await invitations.create(request.params.id, { createdBy: request.profile.id, kind: "reset", ttlMs: RESET_TTL_MS });
    await log(request, "user.reset-link", request.params.id);
    return { invitation };
  }));

  // Forced sign-out of all devices; on one's own account, the current session is kept.
  router.post("/users/:id/sign-out", handle(async (request) => {
    target(request.params.id);
    const self = request.params.id === request.profile.id;
    const count = await signOut(request.params.id, { except: self ? request.loginSessionId : null });
    await log(request, "user.sign-out", request.params.id, { sessions: count });
    return { ok: true, count };
  }));

  router.get("/sessions", handle(async (request) => ({
    sessions: sessions.list().map((session) => ({ ...session, name: profiles.get(session.profileId)?.name || session.profileId, current: session.id === request.loginSessionId })),
  })));

  router.delete("/sessions/:id", handle(async (request) => {
    const session = sessions.list().find((item) => item.id === request.params.id);
    if (!session) throw fail(404, "Session not found.");
    await sessions.revoke(session.id);
    await log(request, "session.revoke", session.profileId, { device: session.device });
    return { ok: true };
  }));

  router.get("/settings", handle(async () => settings.get()));

  router.put("/settings", handle(async (request) => {
    const before = settings.get();
    const next = await settings.set(request.body || {});
    if (next.picker !== before.picker || next.signup !== before.signup) await log(request, "instance.auth-settings", null, { picker: next.picker, signup: next.signup });
    const access = (value) => JSON.stringify([value.memberAccess, value.memberAccessOverrides, value.apiKey]);
    if (access(next) !== access(before)) await log(request, "instance.member-access", null, { memberAccess: next.memberAccess, overrides: next.memberAccessOverrides, apiKey: next.apiKey?.configured ? next.apiKey.hint : null });
    return next;
  }));

  router.post("/users/:id/password", handle(async (request) => {
    const profile = target(request.params.id);
    primaryGuard(request, profile);
    // One's own password changes from the account settings, which ask for the current one.
    if (profile.hasPassword && request.params.id === request.profile.id) throw fail(403, "Change your own password from your account settings.", "current-password-required");
    // Account already active: reset link only, the admin must not be able to sign in with it.
    if (profile.hasPassword) throw fail(403, "This account already has a password: send it a reset link instead.");
    await profiles.setPassword(request.params.id, request.body?.password ?? null);
    await log(request, request.body?.password ? "user.password-reset" : "user.password-clear", request.params.id);
    return { user: await view(publicProfile(request.params.id)) };
  }));

  const SHARE_KINDS = ["project", "agent", "todo-folder", "files-folder", "note", "notebook"];

  router.get("/shares", handle(async (request) => ({
    shares: await shares(),
    ...(shareableAgents ? { shareableAgents: await shareableAgents(request.profile.id) } : {}),
  })));

  router.post("/shares", handle(async (request) => {
    if (!shareAgent) throw fail(501, "Not supported.");
    const { kind, key, userId, access } = request.body || {};
    if (kind !== "agent" || typeof key !== "string" || typeof userId !== "string") throw fail(400, "Invalid share.");
    if (!["read", "write"].includes(access || "read")) throw fail(400, "Invalid access level.");
    const ok = await shareAgent({ ownerId: request.profile.id, sessionId: key, userId, access: access || "read" });
    if (!ok) throw fail(404, "Agent or user not found.");
    await log(request, "share.grant", userId, { kind, key, access: access || "read" });
    return { shares: await shares() };
  }));

  router.patch("/shares", handle(async (request) => {
    if (!toggleShare) throw fail(501, "Not supported.");
    const { kind, key, paused } = request.body || {};
    if (!SHARE_KINDS.includes(kind) || typeof key !== "string" || typeof paused !== "boolean") throw fail(400, "Invalid share.");
    if (!(await toggleShare({ kind, key, paused }))) throw fail(404, "Share not found.");
    await log(request, paused ? "share.pause" : "share.resume", key, { kind });
    return { shares: await shares() };
  }));

  router.delete("/shares", handle(async (request) => {
    const { kind, key, userId } = request.body || {};
    if (!SHARE_KINDS.includes(kind) || typeof key !== "string" || typeof userId !== "string") throw fail(400, "Invalid share.");
    if (!(await revokeShare({ kind, key, userId }))) throw fail(404, "Share not found.");
    await log(request, "share.revoke", userId, { kind, key });
    return { shares: await shares() };
  }));

  // Security: sign-in attempts since the server started (memory only).
  router.get("/login-attempts", handle(async (request) => ({
    attempts: loginAttempts ? loginAttempts.list({ limit: Math.min(Math.max(Number(request.query.limit) || 100, 1), 300) }) : [],
    summary: loginAttempts ? loginAttempts.summary() : null,
  })));

  router.get("/system", handle(async () => (system ? system() : {})));

  router.get("/audit", handle(async (request) => ({
    entries: await audit.list({ limit: Math.min(Math.max(Number(request.query.limit) || 200, 1), 1000), targetId: request.query.user ? String(request.query.user) : null }),
  })));

  return router;
}
