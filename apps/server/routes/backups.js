// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";

// /api/backups: the whole machine's backup and restore. The owner of the installation only: a backup holds every
// member's data, and a destination is a folder written on this machine. Agent tokens never reach it.
export function backupRoutes({ backup, isOwner, adminAudit, restart }) {
  const router = express.Router();
  const route = (method, path, handler, action = null) => router[method](`/api/backups${path}`, async (request, response, next) => {
    try {
      if (!isOwner(request)) return response.status(403).json({ error: "Only the owner of this Noyau manages its backup." });
      response.set("Cache-Control", "no-store");
      const result = await handler(request.body || {}, request);
      if (action) await adminAudit.record({ actorId: request.profile.id, action, targetId: null, details: {} }).catch(() => {});
      response.json(result);
    } catch (error) {
      if (error.statusCode) return response.status(error.statusCode).json({ error: error.message, code: error.code });
      next(error);
    }
  });

  route("get", "", () => backup.status());
  route("put", "", (body) => backup.update(body), "backup.settings");
  route("post", "/estimate", (body) => backup.estimate(body));
  route("post", "/prepare", (body) => backup.prepare(body));
  route("post", "/activate", (body) => backup.activate(body), "backup.enable");
  route("post", "/recovery-key", () => backup.replaceRecoveryKey(), "backup.recovery-key");
  // Answers at once: the screen follows the progress.
  route("post", "/run", async () => { void backup.run().catch(() => {}); return backup.status(); }, "backup.run");
  route("post", "/confirm-drops", () => backup.confirmDrops(), "backup.confirm-drops");
  route("post", "/forget", (body) => backup.forget(body.path), "backup.forget");
  route("post", "/resume-outgoing", () => backup.resumeOutgoing(), "backup.resume-outgoing");
  route("post", "/delete-set-aside", (body) => backup.deleteSetAside(body.name), "backup.delete-set-aside");
  route("post", "/inspect", (body) => backup.inspect(body.destination));
  route("post", "/snapshots", (body) => backup.snapshots(body.source));
  route("post", "/contents", (body) => backup.contents(body.source, body.snapshot));
  route("post", "/preview", (body) => backup.preview(body));
  route("post", "/restore", (body) => backup.restore(body), "backup.restore");
  route("delete", "/restore", () => backup.cancel(), "backup.restore-cancel");
  route("post", "/restart", async () => ({ restarting: await restart() }), "backup.restart");
  return router;
}
