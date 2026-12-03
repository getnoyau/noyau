// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import express from "express";
import multer from "multer";
import { AVATAR_MAX_BYTES } from "../profile-avatar.js";
import { createLoginThrottle, verifyPasswordAsync } from "../security.js";

// /api/profiles : accounts, their photo and password. Removal and photo sending stay shared with the auth routes.
export function profileRoutes({ profileService, profileAvatars, primaryProfileId, isAdminRequest, ensureProfileRuntime, adminAudit, signOutEverywhere, resetProfileTodo, removeProfileEverywhere, sendAvatar }) {
  const router = express.Router();
  router.get("/api/profiles", (request, response) => {
    // Un utilisateur voit les autres comptes pour partager avec eux et copier leur apparence, sans leurs chemins ni autres reglages.
    const admin = isAdminRequest(request);
    const profiles = profileService.list().map((profile) => (admin || profile.id === request.profile.id ? profile : { id: profile.id, name: profile.name, theme: profile.theme, appearance: profile.appearance, primary: profile.primary, role: profile.role, disabled: profile.disabled, avatarUrl: profile.avatarUrl }));
    response.json({ profiles, activeProfileId: request.profile.id, primaryProfileId, isAdmin: admin });
  });

  router.post("/api/profiles", async (request, response, next) => {
    try {
      if (!isAdminRequest(request)) return response.status(403).json({ error: "Réservé aux administrateurs." });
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
        throw new Error("Bascule sur profil avant modification.");
      }
      const self = request.profile.id === request.params.id;
      // The Todo file is read and written by the server as is: a member pointing it elsewhere would open another account's list or any host file.
      const current = profileService.get(request.params.id) || {};
      const wantedFile = request.body?.todoFile === undefined ? current.todoFile : String(request.body.todoFile || "").trim() ? path.resolve(String(request.body.todoFile).trim()) : profileService.profileTodoFile(request.params.id);
      const wantedMount = request.body?.todoMountUri === undefined ? current.todoMountUri || null : String(request.body.todoMountUri || "").trim() || null;
      const movesTodo = wantedFile !== current.todoFile || wantedMount !== (current.todoMountUri || null);
      if (movesTodo && (!isAdminRequest(request) || request.agentSessionId || request.apiTokenId)) return response.status(403).json({ error: "Seul un administrateur choisit le fichier Todo d'un compte." });
      const changesPassword = request.body?.password !== undefined;
      const passwordRefused = changesPassword && (passwordChangeRefused(request.params.id, request.body.password, self) || await ownPasswordUnconfirmed(request, self));
      if (passwordRefused) return response.status(passwordRefused[0]).json(passwordRefused[1]);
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
      if (!isAdminRequest(request)) return response.status(403).json({ error: "Réservé aux administrateurs." });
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
    if (!avatarEditable(request)) return response.status(403).json({ error: "Seul ce compte ou un administrateur change sa photo." });
    if (!profileService.get(request.params.id)) return response.status(404).json({ error: "Profil introuvable." });
    avatarUpload.single("avatar")(request, response, async (error) => {
      try {
        if (error) throw Object.assign(new Error(error.code === "LIMIT_FILE_SIZE" ? "Image trop lourde (5 Mo au plus)." : "Envoi invalide."), { statusCode: error.code === "LIMIT_FILE_SIZE" ? 413 : 400 });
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
      if (!avatarEditable(request)) return response.status(403).json({ error: "Seul ce compte ou un administrateur retire sa photo." });
      if (!profileService.get(request.params.id)) return response.status(404).json({ error: "Profil introuvable." });
      await profileAvatars.remove(request.params.id);
      const profile = await profileService.setAvatarVersion(request.params.id, null);
      if (request.profile.id !== request.params.id) await adminAudit.record({ actorId: request.profile.id, action: "user.avatar-remove", targetId: request.params.id });
      response.json({ profile, avatarUrl: null });
    } catch (error) {
      next(error);
    }
  });

  // Un admin ne choisit pas le mot de passe d'un compte déjà actif (il pourrait s'y connecter) : il envoie un lien de réinitialisation.
  // Seul le compte principal peut rester sans mot de passe (la clé de secours de la machine l'ouvre).
  function passwordChangeRefused(profileId, password, self) {
    const target = profileService.get(profileId);
    if (!target) return [404, { error: "Profil introuvable." }];
    if (!self && target.passwordHash) return [403, { error: "Ce compte a déjà un mot de passe : envoie-lui plutôt un lien de réinitialisation.", code: "use-reset-link" }];
    if (!String(password ?? "").trim() && !target.primary) return [400, { error: "Un mot de passe est requis pour ce compte.", code: "password-required" }];
    return null;
  }

  // Changing or clearing one's own password needs the current one: a stolen session cookie must not become a permanent takeover.
  const passwordConfirmThrottle = createLoginThrottle({ limit: 5 });
  async function ownPasswordUnconfirmed(request, self) {
    if (!self) return null;
    if (request.agentSessionId || request.apiTokenId) return [403, { error: "Un agent ou un jeton d'API ne change pas le mot de passe du compte." }];
    const target = profileService.get(request.params.id);
    if (!target?.passwordHash) return null;
    const key = `password-change:${target.id || request.params.id}`;
    const retry = passwordConfirmThrottle.retryAfter(key);
    if (retry) return [429, { error: "Trop de tentatives. Réessaie plus tard.", retryAfter: retry }];
    const current = String(request.body?.currentPassword || "");
    if (current && await verifyPasswordAsync(current, target.passwordHash, target.passwordSalt)) { passwordConfirmThrottle.clear(key); return null; }
    passwordConfirmThrottle.fail(key);
    return [403, { error: current ? "Mot de passe actuel incorrect." : "Indique ton mot de passe actuel pour le changer.", code: "current-password-required" }];
  }

  router.post("/api/profiles/:id/password", async (request, response, next) => {
    try {
      if (request.profile.id !== request.params.id && !isAdminRequest(request)) {
        throw new Error("Bascule sur profil avant modification du mot de passe.");
      }
      const { password } = request.body || {};
      const self = request.profile.id === request.params.id;
      const refused = passwordChangeRefused(request.params.id, password, self) || await ownPasswordUnconfirmed(request, self);
      if (refused) return response.status(refused[0]).json(refused[1]);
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
