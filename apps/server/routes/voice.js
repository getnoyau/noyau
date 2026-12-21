// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";
import { voiceClientId } from "../voice-holder.js";

// /api/voice : the machine's single voice recognition, held by one client of one account at a time (voice-holder.js), and its event stream.
export function voiceRoutes({ voiceService, voiceHolder, broadcastVoice, voiceClients, replayVoice = () => 0, assertSessionWritable, adminOnly = (_request, _response, next) => next() }) {
  const router = express.Router();
  const clientOf = (request) => voiceClientId(request.body?.client ?? request.query.client);
  // A command, its confirmation and its log entry belong to the account that spoke, never to another one signed in here.
  const refuseOtherAccount = (request) => {
    const holder = voiceHolder.profileId();
    if (holder && holder !== request.profile.id) throw Object.assign(new Error("This voice command belongs to another account."), { statusCode: 403 });
  };
  const engines = async () => { const languages = await voiceService.installedLanguages(); return { installed: languages.length > 0, languages }; };
  router.get("/api/voice", async (request, response, next) => {
    try {
      response.json({ ...voiceHolder.view(request.profile.id, clientOf(request)), ...(await engines()) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/voice/start", async (request, response, next) => {
    try {
      voiceHolder.claim(request.profile.id, clientOf(request));
      const language = typeof request.body?.language === "string" ? request.body.language : undefined;
      response.json({ ...(await voiceService.start(language)), ...(await engines()) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/voice/stop", async (request, response, next) => {
    try {
      const client = clientOf(request);
      voiceHolder.claim(request.profile.id);
      // Another device of the same person never cuts a dictation it does not hold.
      const { clientId } = voiceHolder.audience();
      if (clientId === null || clientId === client) broadcastVoice({ type: "state", state: await voiceService.finish() }, { profileId: request.profile.id, clientId });
      response.json({ ...voiceHolder.view(request.profile.id, client), ...(await engines()) });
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
      const client = clientOf(request);
      const isMine = () => voiceHolder.isHolder(request.profile.id, client);
      // Sent with a browser microphone the server has since given to another window: nothing to start, and never the host's microphone.
      if (request.body?.microphone === "browser" && voiceHolder.hasLost(request.profile.id, client)) return response.json({ ...voiceHolder.view(request.profile.id, client), ...(await engines()), moved: true });
      voiceHolder.claim(request.profile.id, client);
      const language = typeof request.body?.language === "string" ? request.body.language : undefined;
      const state = enabled ? await voiceService.startDictation(sessionId, { language }) : voiceService.stopDictation();
      if (isMine()) broadcastVoice({ type: "state", state });
      const installed = await engines();
      // Another window may have taken the voice meanwhile: this one must not show that dictation as its own.
      response.json({ ...(isMine() ? state : { ...voiceHolder.view(request.profile.id, client), moved: true }), ...installed });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/voice/simulate", async (request, response, next) => {
    try {
      voiceHolder.claim(request.profile.id);
      const command = await voiceService.handle(String(request.body?.text || ""));
      response.json({ command, state: voiceService.state() });
    } catch (error) {
      next(error);
    }
  });

  // The buttons of a confirmation or choice card: the same answer as saying yes, no or a name.
  router.post("/api/voice/pending", async (request, response, next) => {
    try {
      refuseOtherAccount(request);
      const id = typeof request.body?.id === "string" ? request.body.id : "";
      if (!id) throw Object.assign(new Error("Say which voice command this answers."), { statusCode: 400 });
      const answer = ["confirm", "cancel", "choose"].includes(request.body?.answer) ? request.body.answer : "cancel";
      const index = Number.isInteger(request.body?.index) ? request.body.index : -1;
      const values = request.body?.values && typeof request.body.values === "object" && !Array.isArray(request.body.values) ? request.body.values : null;
      const result = await voiceService.answerPending({ answer, index, values, client: clientOf(request) || null }, "", id);
      response.json({ answered: Boolean(result) });
    } catch (error) {
      next(error);
    }
  });

  // A plugin page tells what it shows after a link of the assistant (docs/plugins.md, noyau:opened).
  router.post("/api/voice/opened", (request, response) => {
    const { opening, link, showing } = request.body || {};
    response.json({ known: voiceService.confirmOpening({ opening, link: typeof link === "string" ? link : null, showing }) });
  });

  // The log of voice commands: the owner sees it, turns it off and clears it.
  router.get("/api/voice/log", adminOnly, async (_request, response, next) => {
    try { response.json(await voiceService.logSettings()); } catch (error) { next(error); }
  });
  router.put("/api/voice/log", adminOnly, async (request, response, next) => {
    try { response.json(await voiceService.setLogEnabled(request.body?.enabled !== false)); } catch (error) { next(error); }
  });
  router.delete("/api/voice/log", adminOnly, async (_request, response, next) => {
    try { response.json(await voiceService.clearLog()); } catch (error) { next(error); }
  });

  // The model behind the table: on by default, the owner turns it off to keep every request local.
  router.get("/api/voice/assistant", adminOnly, async (_request, response, next) => {
    try { response.json(await voiceService.assistantSettings()); } catch (error) { next(error); }
  });
  router.put("/api/voice/assistant", adminOnly, async (request, response, next) => {
    try { response.json(await voiceService.setAssistantEnabled(request.body?.enabled !== false)); } catch (error) { next(error); }
  });

  // "Not what I meant" on a result: the sentence is marked in the local log.
  router.post("/api/voice/utterances/:id/mark", async (request, response, next) => {
    try {
      refuseOtherAccount(request);
      response.json({ marked: await voiceService.markUtterance(String(request.params.id || "")) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/voice/alias", async (request, response, next) => {
    try {
      voiceHolder.claim(request.profile.id);
      await voiceService.loadAliases();
      const aliases = await voiceService.addAlias(request.body?.name, request.body?.heard, request.profile.id);
      response.json({ aliases });
    } catch (error) {
      next(error);
    }
  });

  router.post("/api/voice/say", async (request, response, next) => {
    try {
      voiceHolder.claim(request.profile.id);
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
    const clientId = clientOf(request);
    response.write(`data: ${JSON.stringify({ type: "hello", state: voiceHolder.view(request.profile.id, clientId) })}\n\n`);
    voiceClients.set(response, { profileId: request.profile.id, clientId });
    // What was said while no page listened (just opened, reconnecting) is not lost.
    replayVoice({ profileId: request.profile.id, clientId }, (text) => response.write(`data: ${text}\n\n`));
    const beat = setInterval(() => { try { response.write(": ping\n\n"); } catch { /* client parti */ } }, 25_000);
    request.on("close", () => { clearInterval(beat); voiceClients.delete(response); voiceHolder.clientGone(request.profile.id, clientId); });
  });
  return router;
}
