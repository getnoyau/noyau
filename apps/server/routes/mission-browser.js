// SPDX-License-Identifier: AGPL-3.0-only
// /api/sessions/:id/browser: the mission browser. The agent drives it with its own token; the computer owner watches,
// takes over, annotates and records. Other accounts' agents are refused: the browser runs on this computer's network.
// A Chrome tab the user lent from Noyau for Chrome (lent-tabs.js) takes its place for open, go, read, click, type,
// press, scroll and close; that tab runs in the user's own browser, so the owner rule above does not apply to it.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { createRouter } from "./router.js";
import { validSessionId } from "../tmux.js";

const STREAM_PING_MS = 25_000;
const httpError = (message, statusCode) => Object.assign(new Error(message), { statusCode });

export function missionBrowserRoutes({ missionBrowsers, lentTabs = null, primaryProfileId, profileUploadDir, sessionVisible, store }) {
  const router = createRouter();
  const lentOf = (sessionId) => lentTabs?.get(sessionId) || null;
  const notInLentTab = (sessionId) => {
    if (lentOf(sessionId)) throw httpError("Not available in a tab lent from Chrome: use read, click, type, press and scroll.", 409);
  };

  function actorOf(request) {
    const id = request.params.id;
    const entry = validSessionId(id) ? store.get(id) : null;
    if (!entry) throw httpError("Agent not found.", 404);
    if (lentOf(id)) {
      if (request.agentSessionId) {
        if (request.agentSessionId !== id) throw httpError("An agent can only drive its own browser.", 403);
        return "agent";
      }
      if (request.apiTokenId || !sessionVisible(request.profile?.id, id)) throw httpError("Agent not found.", 404);
      return "user";
    }
    if ((entry.profileId || primaryProfileId) !== primaryProfileId) throw httpError("The mission browser is reserved for the computer owner's agents.", 403);
    if (request.agentSessionId) {
      if (request.agentSessionId !== id) throw httpError("An agent can only drive its own browser.", 403);
      return "agent";
    }
    if (request.apiTokenId || request.profile?.id !== primaryProfileId || !sessionVisible(request.profile.id, id)) throw httpError("The mission browser is reserved for the computer owner.", 403);
    return "user";
  }

  function openSession(request) {
    const session = missionBrowsers.get(request.params.id);
    if (!session) throw httpError("The mission browser is not open.", 404);
    return session;
  }

  const handle = (work) => async (request, response, next) => {
    try {
      const actor = actorOf(request);
      const result = await work({ request, response, actor, sessionId: request.params.id });
      if (result !== undefined && !response.headersSent) response.set("Cache-Control", "no-store").json(result);
    } catch (error) {
      next(error);
    }
  };

  async function saveAnnotationImage(sessionId, buffer) {
    const dir = profileUploadDir(store.get(sessionId)?.profileId || primaryProfileId);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const filename = `${sessionId}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}.png`;
    const target = path.join(dir, filename);
    await fs.writeFile(target, buffer, { mode: 0o600 });
    return target;
  }

  router.get("/api/sessions/:id/browser", handle(async ({ sessionId }) => {
    const lent = lentOf(sessionId);
    if (lent) return { open: false, lent: lent.state(), recordings: [] };
    const session = missionBrowsers.get(sessionId);
    return { open: Boolean(session), state: session?.state() || null, recordings: await missionBrowsers.listRecordings(sessionId) };
  }));

  router.post("/api/sessions/:id/browser/open", handle(async ({ request, actor, sessionId }) => {
    const lent = lentOf(sessionId);
    if (lent) {
      if (request.body?.url) await lent.act(actor, { type: "navigate", url: request.body.url }, { blockedPorts: lentTabs.blockedPorts });
      return lent.state();
    }
    const session = await missionBrowsers.open(sessionId, { viewport: request.body?.viewport });
    if (request.body?.url) await session.act(actor, { type: "navigate", url: request.body.url });
    return session.state();
  }));

  router.delete("/api/sessions/:id/browser", handle(async ({ sessionId }) => {
    // Closing hands a lent tab back to the user; the tab itself stays open in their browser.
    if (lentOf(sessionId)) return { closed: lentTabs.stop(sessionId, "agent"), lent: true };
    return { closed: await missionBrowsers.close(sessionId) };
  }));

  router.post("/api/sessions/:id/browser/action", handle(async ({ request, actor, sessionId }) => {
    const lent = lentOf(sessionId);
    if (lent) {
      if (actor !== "agent") throw httpError("Act in the lent tab itself, in Chrome.", 409);
      const step = await lent.act(actor, request.body || {}, { blockedPorts: lentTabs.blockedPorts });
      return { step, state: lent.state() };
    }
    const session = openSession(request);
    const step = await session.act(actor, request.body || {});
    return { step, state: session.state() };
  }));

  router.get("/api/sessions/:id/browser/read", handle(({ request, sessionId }) => (lentOf(sessionId) || openSession(request)).read()));

  router.get("/api/sessions/:id/browser/screenshot", handle(async ({ request, response, sessionId }) => {
    notInLentTab(sessionId);
    const image = await openSession(request).screenshot();
    response.set({ "Content-Type": "image/png", "Cache-Control": "no-store" }).send(image);
  }));

  router.post("/api/sessions/:id/browser/control", handle(({ request, actor, sessionId }) => {
    notInLentTab(sessionId);
    if (actor !== "user") throw httpError("Only the user can take over or hand back the browser.", 403);
    return openSession(request).setController(request.body?.controller);
  }));

  router.post("/api/sessions/:id/browser/viewport", handle(({ request, sessionId }) => { notInLentTab(sessionId); return openSession(request).setViewport(request.body?.viewport); }));

  router.post("/api/sessions/:id/browser/annotations", handle(async ({ request, actor, sessionId }) => {
    notInLentTab(sessionId);
    if (actor !== "user") throw httpError("Annotations come from the user.", 403);
    const annotation = await openSession(request).annotate({ ...request.body, saveImage: (buffer) => saveAnnotationImage(sessionId, buffer) });
    return { ...annotation, imageUrl: annotation.imagePath ? `/api/uploads/files/${encodeURIComponent(path.basename(annotation.imagePath))}` : null };
  }));

  router.get("/api/sessions/:id/browser/annotations", handle(({ sessionId }) => ({ annotations: missionBrowsers.get(sessionId)?.annotations || [] })));

  router.post("/api/sessions/:id/browser/recordings", handle(({ request, sessionId }) => { notInLentTab(sessionId); return openSession(request).startRecording({ title: request.body?.title }); }));

  router.post("/api/sessions/:id/browser/recordings/stop", handle(({ sessionId }) => missionBrowsers.stopRecording(sessionId)));

  router.get("/api/sessions/:id/browser/recordings", handle(async ({ sessionId }) => ({ recordings: await missionBrowsers.listRecordings(sessionId) })));

  router.get("/api/sessions/:id/browser/recordings/:recordingId", handle(async ({ request, sessionId }) => {
    const recording = await missionBrowsers.readRecording(sessionId, request.params.recordingId);
    if (!recording) throw httpError("Recording not found.", 404);
    return recording;
  }));

  router.get("/api/sessions/:id/browser/recordings/:recordingId/video", handle(async ({ request, response, sessionId }) => {
    const filePath = await missionBrowsers.recordingFile(sessionId, request.params.recordingId, "video");
    if (!filePath) throw httpError("Video not found.", 404);
    response.set({ "Content-Type": "video/webm", "Cache-Control": "private, max-age=3600" }).sendFile(filePath);
  }));

  router.get("/api/sessions/:id/browser/recordings/:recordingId/frames/:index", handle(async ({ request, response, sessionId }) => {
    const filePath = await missionBrowsers.recordingFile(sessionId, request.params.recordingId, "frame", Number(request.params.index));
    if (!filePath) throw httpError("Frame not found.", 404);
    response.set({ "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=3600" }).sendFile(filePath);
  }));

  // Live view: frames and state as server-sent events, so a phone watches without a WebSocket.
  router.get("/api/sessions/:id/browser/stream", handle(({ request, response, sessionId }) => {
    notInLentTab(sessionId);
    const session = openSession(request);
    response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
    const send = (event, payload) => response.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    const unsubscribe = session.subscribe(send);
    const beat = setInterval(() => response.write(": ping\n\n"), STREAM_PING_MS);
    request.on("close", () => {
      clearInterval(beat);
      unsubscribe();
    });
  }));

  return router;
}
