// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";

// /api/voice : the machine's single microphone, held by one account at a time (claimVoice), and its event stream.
export function voiceRoutes({ voiceService, voiceOwner, voiceBusy, claimVoice, broadcastVoice, voiceClients, assertSessionWritable }) {
  const router = express.Router();
  router.get("/api/voice", async (request, response, next) => {
    try {
      if (voiceOwner() && voiceOwner() !== request.profile.id && voiceBusy()) return response.json({ enabled: false, listening: false, busy: true, installed: await voiceService.installed() });
      response.json({ ...voiceService.state(), installed: await voiceService.installed() });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/voice/start", async (request, response, next) => {
    try {
      claimVoice(request.profile.id);
      response.json({ ...(await voiceService.start()), installed: await voiceService.installed() });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/voice/stop", async (request, response, next) => {
    try {
      claimVoice(request.profile.id);
      response.json(voiceService.stop());
    } catch (error) {
      next(error);
    }
  });

  // Useful without speaking: replays a sentence as if the microphone had heard it.
  router.post("/api/voice/dictation", async (request, response, next) => {
    try {
      const sessionId = String(request.body?.sessionId || "");
      const enabled = request.body?.enabled !== false;
      if (enabled) assertSessionWritable(request.profile.id, sessionId);
      claimVoice(request.profile.id);
      const language = typeof request.body?.language === "string" ? request.body.language : undefined;
      const state = enabled ? await voiceService.startDictation(sessionId, { language }) : voiceService.stopDictation();
      broadcastVoice({ type: "state", state });
      response.json({ ...state, installed: await voiceService.installed() });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/voice/simulate", async (request, response, next) => {
    try {
      claimVoice(request.profile.id);
      const command = await voiceService.handle(String(request.body?.text || ""));
      response.json({ command, state: voiceService.state() });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/voice/alias", async (request, response, next) => {
    try {
      claimVoice(request.profile.id);
      await voiceService.loadAliases();
      const aliases = await voiceService.addAlias(request.body?.name, request.body?.heard, request.profile.id);
      response.json({ aliases });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/voice/say", async (request, response, next) => {
    try {
      claimVoice(request.profile.id);
      response.json({ spoken: await voiceService.say(request.body?.text) });
    } catch (error) {
      next(error);
    }
  });

  // Voice event stream: the interface follows the voice without polling the server in a loop.
  router.get("/api/voice/events", (request, response) => {
    response.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    const mine = !voiceOwner() || voiceOwner() === request.profile.id;
    response.write(`data: ${JSON.stringify({ type: "hello", state: mine ? voiceService.state() : { enabled: false, listening: false, busy: true } })}\n\n`);
    voiceClients.set(response, request.profile.id);
    const beat = setInterval(() => { try { response.write(": ping\n\n"); } catch { /* client parti */ } }, 25_000);
    request.on("close", () => { clearInterval(beat); voiceClients.delete(response); });
  });
  return router;
}
