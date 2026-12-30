// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import express from "express";
import multer from "multer";
import { AVATAR_MAX_BYTES } from "../profile-avatar.js";
import { createLoginThrottle, verifyPasswordAsync } from "../security.js";

// /api/profiles : accounts, their photo and password. Removal and photo sending stay shared with the auth routes.
export function profileRoutes({ profileService, profileAvatars, primaryProfileId, isAdminRequest, ensureProfileRuntime, adminAudit, signOutEverywhere, resetProfileTodo, removeProfileEverywhere, sendAvatar, youngGuard }) {
  const router = express.Router();
  router.get("/api/profiles", (request, response) => {
    // A user sees the other accounts to share with them and copy their appearance, without their paths or other settings.
    const admin = isAdminRequest(request);
    const profiles = profileService.list().map((profile) => (admin || profile.id === request.profile.id ? profile : { id: profile.id, name: profile.name, theme: profile.theme, appearance: profile.appearance, primary: profile.primary, role: profile.role, disabled: profile.disabled, avatarUrl: profile.avatarUrl }));
    response.json({ profiles, activeProfileId: request.profile.id, primaryProfileId, isAdmin: admin });
  });

  router.post("/api/profiles", async (request, response, next) => {
    try {
      if (!isAdminRequest(request)) return response.status(403).json({ error: "Administrators only." });
      const profile = await profileService.create(request.body);
      await ensureProfileRuntime(profile.id);
      await adminAudit.record({ actorId: request.profile.id, action: "user.create", targetId: profile.id, details: { name: profile.name, role: profile.role } });
      response.status(201).json({ profile });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/api/profiles/:id", async (request, response, next) => {
    try {
      if (request.profile.id !== request.params.id && !isAdminRequest(request)) {
        throw new Error("Switch to the profile before editing.");
      }
      const self = request.profile.id === request.params.id;
      // The Todo file is read and written by the server as is: a member pointing it elsewhere would open another account's list or any host file.
      const current = profileService.get(request.params.id) || {};
      const wantedFile = request.body?.todoFile === undefined ? current.todoFile : String(request.body.todoFile || "").trim() ? path.resolve(String(request.body.todoFile).trim()) : profileService.defaultTodoFile(request.params.id, current.primary);
      const wantedMount = request.body?.todoMountUri === undefined ? current.todoMountUri || null : String(request.body.todoMountUri || "").trim() || null;
      const movesTodo = wantedFile !== current.todoFile || wantedMount !== (current.todoMountUri || null);
      if (movesTodo && (!isAdminRequest(request) || request.agentSessionId || request.apiTokenId)) return response.status(403).json({ error: "Only an administrator can choose an account's Todo file." });
      const changesPassword = request.body?.password !== undefined;
      const passwordRefused = changesPassword && (passwordChangeRefused(request.params.id, request.body.password, self) || await ownPasswordUnconfirmed(request, self));
      if (passwordRefused) return response.status(passwordRefused[0]).json(passwordRefused[1]);
      if (changesPassword && self) await youngGuard.beforePassword(request);
      const profile = await profileService.update(request.params.id, request.body);
      if (changesPassword && self) await signOutEverywhere(request.params.id, { except: request.loginSessionId || "-" });
      resetProfileTodo(profile.id);
      response.json({ profile });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/api/profiles/:id", async (request, response, next) => {
    try {
      if (!isAdminRequest(request)) return response.status(403).json({ error: "Administrators only." });
      await removeProfileEverywhere(request.params.id, { actorId: request.profile.id, action: "user.remove" });
      response.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  function avatarEditable(request) {
    return request.profile.id === request.params.id || isAdminRequest(request);
  }

  router.get("/api/profiles/:id/avatar", async (request, response, next) => {
    try {
      const profile = profileService.getPublic(request.params.id);
      if (!profile) return response.status(404).end();
      await sendAvatar(request, response, profile);
    } catch (error) {
      next(error);
    }
  });

  const avatarUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: AVATAR_MAX_BYTES, files: 1, fields: 0 } });
  router.post("/api/profiles/:id/avatar", (request, response, next) => {
    if (!avatarEditable(request)) return response.status(403).json({ error: "Only this account or an administrator can change its photo." });
    if (!profileService.get(request.params.id)) return response.status(404).json({ error: "Profile not found." });
    avatarUpload.single("avatar")(request, response, async (error) => {
      try {
        if (error) throw Object.assign(new Error(error.code === "LIMIT_FILE_SIZE" ? "Image too large (5 MB at most)." : "Invalid upload."), { statusCode: error.code === "LIMIT_FILE_SIZE" ? 413 : 400 });
        await profileAvatars.save(request.params.id, request.file?.buffer);
        const profile = await profileService.setAvatarVersion(request.params.id, Date.now().toString(36));
        if (request.profile.id !== request.params.id) await adminAudit.record({ actorId: request.profile.id, action: "user.avatar-set", targetId: request.params.id });
        response.json({ profile, avatarUrl: profile.avatarUrl });
      } catch (reason) {
        next(reason);
      }
    });
  });

  router.delete("/api/profiles/:id/avatar", async (request, response, next) => {
    try {
      if (!avatarEditable(request)) return response.status(403).json({ error: "Only this account or an administrator can remove its photo." });
      if (!profileService.get(request.params.id)) return response.status(404).json({ error: "Profile not found." });
      await profileAvatars.remove(request.params.id);
      const profile = await profileService.setAvatarVersion(request.params.id, null);
      if (request.profile.id !== request.params.id) await adminAudit.record({ actorId: request.profile.id, action: "user.avatar-remove", targetId: request.params.id });
      response.json({ profile, avatarUrl: null });
    } catch (error) {
      next(error);
    }
  });

  // An admin does not choose the password of an already active account (they could log in as it): they send a reset link.
  // Only the main account may stay without a password (the machine's backup key opens it).
  function passwordChangeRefused(profileId, password, self) {
    const target = profileService.get(profileId);
    if (!target) return [404, { error: "Profile not found." }];
    if (!self && target.passwordHash) return [403, { error: "This account already has a password: send a reset link instead.", code: "use-reset-link" }];
    if (!String(password ?? "").trim() && !target.primary) return [400, { error: "This account needs a password.", code: "password-required" }];
    return null;
  }

  // Changing or clearing one's own password needs the current one: a stolen session cookie must not become a permanent takeover.
  const passwordConfirmThrottle = createLoginThrottle({ limit: 5 });
  async function ownPasswordUnconfirmed(request, self) {
    if (!self) return null;
    if (request.agentSessionId || request.apiTokenId) return [403, { error: "An agent or API token cannot change the account password." }];
    const target = profileService.get(request.params.id);
    if (!target?.passwordHash) return null;
    const key = `password-change:${target.id || request.params.id}`;
    const retry = passwordConfirmThrottle.retryAfter(key);
    if (retry) return [429, { error: "Too many attempts. Try again later.", retryAfter: retry }];
    const current = String(request.body?.currentPassword || "");
    passwordConfirmThrottle.fail(key);
    if (current && await verifyPasswordAsync(current, target.passwordHash, target.passwordSalt)) { passwordConfirmThrottle.clear(key); return null; }
    return [403, { error: current ? "Current password is incorrect." : "Enter your current password to change it.", code: "current-password-required" }];
  }

  router.post("/api/profiles/:id/password", async (request, response, next) => {
    try {
      if (request.profile.id !== request.params.id && !isAdminRequest(request)) {
        throw new Error("Switch to the profile before changing the password.");
      }
      const { password } = request.body || {};
      const self = request.profile.id === request.params.id;
      const refused = passwordChangeRefused(request.params.id, password, self) || await ownPasswordUnconfirmed(request, self);
      if (refused) return response.status(refused[0]).json(refused[1]);
      if (self) await youngGuard.beforePassword(request);
      const profile = await profileService.setPassword(request.params.id, password);
      if (self) await signOutEverywhere(request.params.id, { except: request.loginSessionId || "-" });
      if (!self) await adminAudit.record({ actorId: request.profile.id, action: password ? "user.password-reset" : "user.password-clear", targetId: request.params.id });
      response.json({ profile });
    } catch (error) {
      next(error);
    }
  });
  return router;
}
