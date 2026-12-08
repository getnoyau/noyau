// SPDX-License-Identifier: AGPL-3.0-only
// One Telegram bot per profile. The bot token and the webhook secret are sealed at rest (AES-256-GCM, local key):
// only the bot's public name and the linked chats are readable, and no route ever returns the token.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { SecretBox, writePrivate } from "../secret-box.js";

const LINK_CODE_TTL_MS = 10 * 60_000;
const LINK_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const LINK_CODE_LENGTH = 8;
const MAX_CHATS = 10;
const MAX_FOLLOWED = 20;

const hash = (value) => crypto.createHash("sha256").update(String(value)).digest("hex");
const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
export const normalizeLinkCode = (value) => String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

export class TelegramStore {
  constructor({ dir, now = () => Date.now() }) {
    Object.assign(this, { dir, now });
    this.file = path.join(dir, "bots.json");
    this.box = new SecretBox(path.join(dir, "secret.key"));
    this.bots = {};
    this.queue = Promise.resolve();
  }

  async load() {
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
    await this.box.load();
    try {
      const data = JSON.parse(await fs.readFile(this.file, "utf8"));
      this.bots = data && typeof data.bots === "object" ? data.bots : {};
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    return this;
  }

  save() {
    const snapshot = JSON.stringify({ bots: this.bots });
    this.queue = this.queue.catch(() => {}).then(() => writePrivate(this.file, snapshot));
    return this.queue;
  }

  profiles() { return Object.keys(this.bots).filter((profileId) => this.token(profileId)); }
  get(profileId) { return this.bots[profileId] || null; }
  token(profileId) { return this.box.open(this.bots[profileId]?.token) || null; }
  webhookSecret(profileId) { return this.box.open(this.bots[profileId]?.webhook?.secret) || null; }
  ownerOfBot(botId) { return Object.keys(this.bots).find((profileId) => String(this.bots[profileId].botId) === String(botId)) || null; }

  async setBot(profileId, { token, bot }) {
    const owner = this.ownerOfBot(bot.id);
    if (owner && owner !== profileId) throw fail("This bot is already connected to another account. Create a separate bot with @BotFather.", 409);
    const previous = this.bots[profileId];
    // A different bot starts clean: chats linked to the old one never carry over.
    const sameBot = previous && String(previous.botId) === String(bot.id);
    this.bots[profileId] = {
      token: this.box.seal(token),
      botId: bot.id,
      username: bot.username || null,
      name: bot.first_name || null,
      chats: sameBot ? previous.chats || [] : [],
      current: sameBot ? previous.current || {} : {},
      followed: sameBot ? previous.followed || {} : {},
      offset: 0,
      webhook: null,
      linkCode: null,
      updatedAt: new Date(this.now()).toISOString(),
    };
    await this.save();
    return this.bots[profileId];
  }

  async removeBot(profileId) {
    delete this.bots[profileId];
    await this.save();
  }

  // The code is shown once in Settings; only its hash is kept.
  async createLinkCode(profileId) {
    const entry = this.bots[profileId];
    if (!entry) throw fail("Connect a bot first.", 409);
    const code = Array.from(crypto.randomBytes(LINK_CODE_LENGTH), (byte) => LINK_CODE_ALPHABET[byte % LINK_CODE_ALPHABET.length]).join("");
    const expiresAt = this.now() + LINK_CODE_TTL_MS;
    entry.linkCode = { hash: hash(code), expiresAt };
    await this.save();
    return { code, expiresAt };
  }

  linkPending(profileId) {
    const code = this.bots[profileId]?.linkCode;
    return Boolean(code && code.expiresAt > this.now());
  }

  codeMatches(profileId, candidate) {
    const code = this.bots[profileId]?.linkCode;
    const value = normalizeLinkCode(candidate);
    if (!code || code.expiresAt <= this.now() || value.length !== LINK_CODE_LENGTH) return false;
    return crypto.timingSafeEqual(Buffer.from(hash(value)), Buffer.from(code.hash));
  }

  linked(profileId, chatId) { return Boolean(this.bots[profileId]?.chats?.some((chat) => String(chat.id) === String(chatId))); }
  chats(profileId) { return this.bots[profileId]?.chats || []; }

  async linkChat(profileId, chat) {
    const entry = this.bots[profileId];
    if (!entry) throw fail("No bot.", 409);
    if (!this.linked(profileId, chat.id) && entry.chats.length >= MAX_CHATS) throw fail("Too many linked Telegram accounts.", 409);
    entry.chats = [...entry.chats.filter((item) => String(item.id) !== String(chat.id)), { id: chat.id, name: chat.name || null, username: chat.username || null, linkedAt: new Date(this.now()).toISOString() }];
    entry.linkCode = null;
    await this.save();
  }

  async unlinkChat(profileId, chatId) {
    const entry = this.bots[profileId];
    if (!entry || !this.linked(profileId, chatId)) throw fail("This Telegram account is not linked.", 404);
    entry.chats = entry.chats.filter((chat) => String(chat.id) !== String(chatId));
    delete entry.current?.[chatId];
    delete entry.followed?.[chatId];
    await this.save();
  }

  currentAgent(profileId, chatId) { return this.bots[profileId]?.current?.[chatId] || null; }

  // The current agent is also followed: its replies and files come to this chat even while a screen shows it.
  async useAgent(profileId, chatId, sessionId) {
    const entry = this.bots[profileId];
    if (!entry) return;
    entry.current = { ...entry.current, [chatId]: sessionId };
    entry.followed = { ...entry.followed, [chatId]: [sessionId, ...(entry.followed?.[chatId] || []).filter((id) => id !== sessionId)].slice(0, MAX_FOLLOWED) };
    await this.save();
  }

  follows(profileId, chatId, sessionId) { return Boolean(this.bots[profileId]?.followed?.[chatId]?.includes(sessionId)); }

  async setOffset(profileId, offset) {
    const entry = this.bots[profileId];
    if (!entry || entry.offset === offset) return;
    entry.offset = offset;
    await this.save();
  }

  async setWebhook(profileId, url) {
    const entry = this.bots[profileId];
    if (!entry) throw fail("Connect a bot first.", 409);
    if (!url) { entry.webhook = null; await this.save(); return null; }
    const secret = crypto.randomBytes(32).toString("base64url");
    entry.webhook = { url, secret: this.box.seal(secret), since: new Date(this.now()).toISOString() };
    await this.save();
    return secret;
  }
}
