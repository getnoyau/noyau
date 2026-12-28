// SPDX-License-Identifier: AGPL-3.0-only
// /api/peers: pairing this Noyau with another, from either side. The owner, signed in in person: never an agent, an API
// token, the machine key, a plugin or a chat channel, since a pairing sends everything this machine holds or takes it in.
import express from "express";
import { isSignedInPerson } from "../http/signed-in-person.js";
import { PeerError } from "../peer/limits.js";
import { formGroup } from "../peer/source-group.js";

export function peerRoutes({ source, keeper, discover, isOwner, adminAudit, state, takeover = null, group = null, auto = null, restart = async () => false, scheduleNow = () => {}, request: ask = null }) {
  // Without a schedule (tests), a run starts at once.
  const request = ask || ((id, options) => { void source.run(id, options).catch(() => {}); });
  const router = express.Router();
  const route = (method, path, handler, action = null) => router[method](`/api/peers${path}`, async (request, response, next) => {
    try {
      if (!isOwner(request) || !isSignedInPerson(request)) return response.status(403).json({ error: "Only the owner of this Noyau, signed in, manages its pairings." });
      response.set("Cache-Control", "no-store");
      const result = await handler(request.body || {}, request.params);
      if (action) await adminAudit.record({ actorId: request.profile.id, action, targetId: request.params.id || null, details: {} }).catch(() => {});
      response.json(result);
    } catch (error) {
      if (error.statusCode) return response.status(error.statusCode).json({ error: error.message, code: error.code });
      next(error);
    }
  });
  const status = async () => ({ ...await source.status(), received: await keeper.received(), window: keeper.windowStatus(), pairing: await source.pairStatus(), ...await state() });

  route("get", "", status);
  route("get", "/discover", async () => ({ found: await discover() }));
  // This machine takes over, or lets its machines do so.
  if (takeover) {
    route("post", "/group", async () => { await formGroup(source); return status(); }, "peer.group");
    route("get", "/takeover/:groupId", async (_body, { groupId }) => takeover.survey(groupId));
    route("post", "/takeover/:groupId", async (body, { groupId }) => {
      // The owner read what it replaces and what could run twice.
      if (body.confirm !== true) throw new PeerError(400, "consent", "Confirm the takeover.");
      const result = await takeover.start(groupId, { copy: typeof body.copy === "string" ? body.copy : undefined });
      return { ...result, restarting: await restart() };
    }, "peer.takeover");
    route("post", "/takeover/:groupId/resume", async (body, { groupId }) => {
      if (body.confirm !== true) throw new PeerError(400, "consent", "Confirm the takeover.");
      await takeover.resume(groupId);
      scheduleNow();
      return status();
    }, "peer.takeover-resume");
    route("post", "/standby/open", async () => { await group.member.openStandby(); return status(); }, "peer.standby-open");
    // A takeover that did not finish is tried again at a start.
    route("post", "/takeover-retry", async () => ({ restarting: await restart() }), "peer.takeover-retry");
    route("delete", "/takeover-result", async () => { await takeover.dismiss(); return status(); });
    // Where the group's machines are, for the owner's phone.
    route("get", "/members", async () => group.member.addresses());
  }
  // A group replaces its active computer on its own.
  if (auto) {
    route("post", "/auto", async (body) => {
      // The owner read that a computer without a majority stops.
      if (typeof body.on !== "boolean" || body.confirm !== true) throw new PeerError(400, "consent", "Confirm the change.");
      const result = await auto.set(body.on);
      return { ...await status(), ...result };
    }, "peer.auto");
  }
  // This machine receives.
  route("post", "/window", async (body) => { await keeper.openWindow(body); return status(); }, "peer.window");
  route("delete", "/window", async () => { keeper.closeWindow(); return status(); });
  route("post", "/window/confirm", async (body) => { keeper.confirm(body); return status(); }, "peer.accept");
  route("put", "/received/:id", async (body, { id }) => { await keeper.setQuota(id, body.quotaBytes); return status(); }, "peer.quota");
  route("post", "/received/:id/revoke", async (_body, { id }) => { await keeper.revoke(id); return status(); }, "peer.revoke");
  route("delete", "/received/:id", async (_body, { id }) => { await keeper.deleteCopy(id); return status(); }, "peer.copy-delete");
  // This machine is copied.
  route("post", "/pair/start", async (body) => { await source.pairStart(body); return status(); }, "peer.pair-start");
  route("post", "/pair/confirm", async (body) => { await source.pairConfirm(body); return status(); });
  route("post", "/pair/activate", async (body) => { await source.pairActivate(body); scheduleNow(); return status(); }, "peer.pair");
  route("delete", "/pair", async () => { await source.pairCancel(); return status(); });
  // Answers at once: the screen follows the progress.
  route("post", "/destinations/:id/run", async (body, { id }) => { await source.destination(id); request(id, { complete: body.complete === true }); return status(); }, "peer.run");
  route("put", "/destinations/:id", async (body, { id }) => {
    await source.destination(id);
    if (typeof body.paused === "boolean") await source.pause(id, body.paused);
    if (body.alertHours !== undefined) await source.setAlert(id, body.alertHours);
    if (body.address !== undefined) await source.setAddress(id, String(body.address));
    return status();
  }, "peer.settings");
  route("delete", "/destinations/:id", async (_body, { id }) => { await source.unpair(id); return status(); }, "peer.unpair");
  return router;
}
