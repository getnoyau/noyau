// SPDX-License-Identifier: AGPL-3.0-only
// Telegram access for every profile: one bot each, started at boot, reached by long polling or by an optional webhook.
import crypto from "node:crypto";
import path from "node:path";
import { AdminAudit } from "../admin-audit.js";
import { BOT_TOKEN, TelegramApi } from "./telegram-api.js";
import { TelegramBot } from "./telegram-bot.js";
import { TelegramStore } from "./telegram-store.js";

const ACTIVITY_SHOWN = 12;
const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

export class TelegramService {
  constructor({ dir, noyauFor, transcribe = null, agentFiles = null, profileAllowed = () => true, publicUrl = () => null, fetchFn = fetch, baseUrl = undefined, sleep = undefined, now = () => Date.now(), logger = console , held = () => false}) {
    Object.assign(this, { held, noyauFor, transcribe, agentFiles, profileAllowed, publicUrl, fetchFn, baseUrl, sleep, now, logger });
    this.store = new TelegramStore({ dir, now });
    this.audit = new AdminAudit({ file: path.join(dir, "audit.jsonl"), now });
    this.bots = new Map();
  }

  async load() {
    await this.store.load();
    this.startAll();
    return this;
  }

  /** Starts the bot of every linked account; none while outgoing actions are paused. */
  startAll() {
    for (const profileId of this.store.profiles()) {
      if (this.profileAllowed(profileId) && !this.bots.has(profileId)) this.startBot(profileId);
    }
  }

  apiFor(token) {
    return new TelegramApi({ token, fetchFn: this.fetchFn, ...(this.baseUrl ? { baseUrl: this.baseUrl } : {}), ...(this.sleep ? { sleep: this.sleep } : {}) });
  }

  startBot(profileId) {
    const token = this.store.token(profileId);
    if (!token || this.held()) return null;
    const bot = new TelegramBot({
      profileId,
      api: this.apiFor(token),
      store: this.store,
      noyau: this.noyauFor(profileId),
      audit: this.audit,
      transcribe: this.transcribe,
      agentFiles: this.agentFiles,
      now: this.now,
      logger: this.logger,
      ...(this.sleep ? { sleep: this.sleep } : {}),
    });
    this.bots.set(profileId, bot);
    if (!this.store.get(profileId)?.webhook) bot.start();
    return bot;
  }

  async stopBot(profileId) {
    const bot = this.bots.get(profileId);
    this.bots.delete(profileId);
    await bot?.stop();
  }

  async stopAll() { await Promise.all([...this.bots.keys()].map((profileId) => this.stopBot(profileId))); }

  record(profileId, action, details = null) { return this.audit.record({ actorId: profileId, action, targetId: null, details }); }

  assertAllowed(profileId) {
    if (!this.profileAllowed(profileId)) throw fail("Your account cannot drive agents, so it cannot use Telegram.", 403);
  }

  async connect(profileId, token) {
    this.assertAllowed(profileId);
    const value = String(token || "").trim();
    if (!BOT_TOKEN.test(value)) throw fail("This is not a bot token. @BotFather gives one shaped like 123456789:AA…");
    const api = this.apiFor(value);
    let bot;
    try { bot = await api.call("getMe"); } catch (error) {
      throw fail(error.code === 401 || error.code === 404 ? "Telegram refused this token. Copy it again from @BotFather." : `Telegram could not be reached: ${error.message}`, error.code === 401 || error.code === 404 ? 400 : 502);
    }
    if (!bot?.is_bot) throw fail("This token does not belong to a bot.");
    await this.stopBot(profileId);
    await this.store.setBot(profileId, { token: value, bot });
    // A webhook left by another program would make long polling fail with a conflict.
    await api.call("deleteWebhook", { drop_pending_updates: false }).catch(() => {});
    this.startBot(profileId);
    await this.record(profileId, "telegram.bot.connected", { username: bot.username || null });
    return this.status(profileId);
  }

  async disconnect(profileId) {
    const token = this.store.token(profileId);
    if (!token) throw fail("No bot is connected.", 404);
    await this.stopBot(profileId);
    if (this.store.get(profileId)?.webhook) await this.apiFor(token).call("deleteWebhook").catch(() => {});
    await this.store.removeBot(profileId);
    await this.record(profileId, "telegram.bot.removed");
    return this.status(profileId);
  }

  async createLinkCode(profileId) {
    this.assertAllowed(profileId);
    const { code, expiresAt } = await this.store.createLinkCode(profileId);
    const username = this.store.get(profileId)?.username;
    await this.record(profileId, "telegram.link.code");
    return { code, expiresAt, link: username ? `https://t.me/${username}?start=${code}` : null };
  }

  async unlink(profileId, chatId) {
    const chat = this.store.chats(profileId).find((item) => String(item.id) === String(chatId));
    await this.store.unlinkChat(profileId, chatId);
    if (chat) await this.bots.get(profileId)?.goodbye(chat.id);
    await this.record(profileId, "telegram.chat.unlinked", { chatId: String(chatId) });
    return this.status(profileId);
  }

  webhookBase() {
    const base = String(this.publicUrl() || "").replace(/\/+$/, "");
    return /^https:\/\/[^/]+/.test(base) ? base : null;
  }

  // Webhook mode is optional: it needs a public HTTPS address; long polling needs nothing.
  async setWebhook(profileId, enabled) {
    this.assertAllowed(profileId);
    const entry = this.store.get(profileId);
    const token = this.store.token(profileId);
    if (!entry || !token) throw fail("Connect a bot first.", 409);
    const api = this.apiFor(token);
    if (enabled) {
      const base = this.webhookBase();
      if (!base) throw fail("Webhooks need a public HTTPS address (Administration > Remote access). Long polling works without one.", 409);
      const url = `${base}/api/webhooks/telegram/${entry.botId}`;
      await this.stopBot(profileId);
      const secret = await this.store.setWebhook(profileId, url);
      try {
        await api.call("setWebhook", { url, secret_token: secret, allowed_updates: ["message", "callback_query"] });
      } catch (error) {
        await this.store.setWebhook(profileId, null);
        this.startBot(profileId);
        throw fail(`Telegram refused the webhook: ${error.message}`, 502);
      }
      this.startBot(profileId);
    } else {
      await api.call("deleteWebhook").catch(() => {});
      await this.store.setWebhook(profileId, null);
      await this.stopBot(profileId);
      this.startBot(profileId);
    }
    await this.record(profileId, enabled ? "telegram.webhook.enabled" : "telegram.webhook.disabled");
    return this.status(profileId);
  }

  // Returns false when the bot is unknown or the secret header is wrong: the caller answers 404 either way.
  handleWebhook(botId, secret, update) {
    const profileId = this.store.ownerOfBot(botId);
    const expected = profileId ? this.store.webhookSecret(profileId) : null;
    const given = String(secret || "");
    if (!expected || given.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))) return false;
    const bot = this.bots.get(profileId);
    if (!bot || !update || typeof update !== "object") return false;
    void bot.dispatch(update);
    return true;
  }

  async status(profileId) {
    const entry = this.store.get(profileId);
    const bot = this.bots.get(profileId);
    const activity = entry ? (await this.audit.list({ limit: 200, targetId: profileId })).filter((item) => item.actorId === profileId).slice(0, ACTIVITY_SHOWN) : [];
    return {
      configured: Boolean(entry && this.store.token(profileId)),
      allowed: this.profileAllowed(profileId),
      bot: entry ? { id: entry.botId, username: entry.username, name: entry.name, link: entry.username ? `https://t.me/${entry.username}` : null } : null,
      chats: (entry?.chats || []).map(({ id, name, username, linkedAt }) => ({ id: String(id), name, username, linkedAt })),
      linkPending: this.store.linkPending(profileId),
      mode: entry?.webhook ? "webhook" : "polling",
      webhookAvailable: Boolean(this.webhookBase()),
      running: entry?.webhook ? Boolean(bot) : Boolean(bot?.running),
      error: bot?.error || null,
      lastPollAt: bot?.lastPollAt || null,
      activity: activity.map(({ at, action, details }) => ({ at, action, ...(details ? { details } : {}) })),
    };
  }

  notify(event) {
    const bot = this.bots.get(event.profileId);
    return bot ? bot.notify(event).catch((error) => { this.logger.warn?.(`Telegram alert: ${error.message}`); return 0; }) : Promise.resolve(0);
  }
}
