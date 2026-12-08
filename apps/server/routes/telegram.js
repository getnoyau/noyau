// SPDX-License-Identifier: AGPL-3.0-only
import express from "express";
import { createRouter } from "./router.js";

const MAX_WEBHOOK_BODY = "1mb";

// Settings > Telegram: the bot token goes in once and never comes back out; link codes are shown once.
export function telegramRoutes({ telegram }) {
  const router = createRouter();
  const handle = (work) => async (request, response, next) => {
    try {
      response.set("Cache-Control", "no-store").json(await work(request));
    } catch (error) {
      next(error);
    }
  };
  router.get("/api/telegram", handle((request) => telegram.status(request.profile.id)));
  router.put("/api/telegram/bot", handle((request) => telegram.connect(request.profile.id, request.body?.token)));
  router.delete("/api/telegram/bot", handle((request) => telegram.disconnect(request.profile.id)));
  router.post("/api/telegram/link-code", handle((request) => telegram.createLinkCode(request.profile.id)));
  router.delete("/api/telegram/chats/:chatId", handle((request) => telegram.unlink(request.profile.id, request.params.chatId)));
  router.put("/api/telegram/webhook", handle((request) => telegram.setWebhook(request.profile.id, request.body?.enabled === true)));
  return router;
}

// Public: Telegram calls it with the secret it was given; anything else gets the same 404.
export function telegramWebhookRoutes({ telegram }) {
  const router = express.Router();
  router.post("/:botId", express.json({ limit: MAX_WEBHOOK_BODY }), (request, response) => {
    const accepted = /^\d{1,20}$/.test(request.params.botId) && telegram.handleWebhook(request.params.botId, request.get("x-telegram-bot-api-secret-token"), request.body);
    response.status(accepted ? 200 : 404).json(accepted ? { ok: true } : { error: "Not found." });
  });
  return router;
}
