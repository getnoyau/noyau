// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";

// /api/subscription-shares: which of my subscriptions I share with whom, and what others share with me.
export function subscriptionShareRoutes({ shares, subscriptionItems, profiles, canManage, canUse }) {
  const router = express.Router();
  const people = (me) => profiles.list().filter((profile) => profile.id !== me && !profile.disabled && !profile.pending);
  const brief = (item) => ({ key: item.key, engine: item.engine, name: item.name || null, plan: item.plan?.label || null });

  router.get("/api/subscription-shares", (request, response) => {
    if (!canManage(request)) return response.status(403).json({ error: "Your account is not allowed to manage subscriptions." });
    const me = request.profile.id;
    const others = people(me);
    const ids = others.map((profile) => profile.id);
    response.set("Cache-Control", "no-store").json({
      mine: subscriptionItems(me).map(brief),
      people: others.map(({ id, name, avatarVersion = null }) => ({ id, name, avatarVersion })),
      given: shares.given(me, ids),
      // What each person shares with me, resolved to their subscriptions' names.
      received: shares.received(me, ids).map(({ profileId, grant }) => {
        const theirs = subscriptionItems(profileId).filter((item) => canUse(me, item.key));
        return { profileId, grant, items: theirs.map(brief) };
      }),
    });
  });

  router.put("/api/subscription-shares/:recipient", async (request, response, next) => {
    try {
      if (!canManage(request)) return response.status(403).json({ error: "Your account is not allowed to manage subscriptions." });
      const me = request.profile.id;
      const recipient = request.params.recipient;
      if (!people(me).some((profile) => profile.id === recipient)) return response.status(404).json({ error: "Person not found." });
      const value = request.body?.accounts;
      if (Array.isArray(value)) {
        const owned = new Set(subscriptionItems(me).map((item) => item.key));
        if (!value.every((key) => owned.has(key))) return response.status(400).json({ error: "You can only share your own subscriptions." });
      }
      const grant = await shares.set(me, recipient, value);
      response.json({ ok: true, profileId: recipient, grant });
    } catch (error) {
      if (error.statusCode) return response.status(error.statusCode).json({ error: error.message });
      next(error);
    }
  });
  return router;
}
