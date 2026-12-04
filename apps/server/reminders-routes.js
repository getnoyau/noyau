// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";

// /api/reminders and /api/notifications/feed: reserved to the interface, each profile only sees its own.
export function remindersRoutes({ reminders }) {
  const handle = (work) => async (request, response, next) => {
    try {
      if (request.apiTokenId || request.agentSessionId) throw Object.assign(new Error("Only available from the Noyau interface."), { statusCode: 403 });
      response.set("Cache-Control", "no-store").json(await work(request, response));
    } catch (error) {
      if (!error.statusCode) return next(error);
      response.status(error.statusCode).json({ error: error.message });
    }
  };
  const text = (value) => (typeof value === "string" ? value.slice(0, 120) : undefined);

  const rems = express.Router();
  rems.get("/", handle((request) => ({ reminders: reminders.list(request.profile.id, { kind: text(request.query.kind), id: text(request.query.id) }) })));
  rems.post("/", handle(async (request, response) => { response.status(201); return { reminder: await reminders.create(request.profile.id, request.body || {}) }; }));
  rems.patch("/:id", handle(async (request) => ({ reminder: await reminders.update(request.profile.id, request.params.id, request.body || {}) })));
  rems.delete("/:id", handle((request) => reminders.remove(request.profile.id, request.params.id)));

  const feed = express.Router();
  feed.get("/", handle((request) => reminders.feed(request.profile.id, { limit: request.query.limit })));
  feed.post("/read", handle((request) => {
    const ids = Array.isArray(request.body?.ids) ? request.body.ids.map(String).slice(0, 200) : null;
    return reminders.markRead(request.profile.id, ids);
  }));
  feed.delete("/:id", handle((request) => reminders.dismiss(request.profile.id, request.params.id)));
  feed.delete("/", handle((request) => reminders.dismiss(request.profile.id, null)));

  return { reminders: rems, feed };
}
