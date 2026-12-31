// SPDX-License-Identifier: AGPL-3.0-only
// One profile's bot: long polling (or webhook updates), commands, agent replies, approvals and files.
// Only private chats linked with a one-time code are served; every other update is dropped without a reply.
import crypto from "node:crypto";
import { agentMessageChunks, escapeMarkdown, exactChunks } from "./telegram-format.js";
import { TelegramError } from "./telegram-api.js";

const POLL_TIMEOUT_S = 30;
const POLL_ERROR_BACKOFF_MS = [2_000, 5_000, 15_000, 60_000];
// Longest wait for the updates being handled: a transcription can last minutes, and stopping must not.
const STOP_DRAIN_MS = 3_000;
const ACTION_TTL_MS = 24 * 3_600_000;
const MAX_ACTIONS = 500;
const MAX_LISTED = 20;
const MAX_BUTTONS = 6;
const LINK_ATTEMPTS = 5;
const LINK_WINDOW_MS = 10 * 60_000;
const PHOTO_LIMIT_BYTES = 10 * 1024 * 1024;
const DOCUMENT_LIMIT_BYTES = 50 * 1024 * 1024;
const DEFAULT_ENGINES = ["claude", "codex", "antigravity"];
// Without a known last request (after a restart), files from this far back count as the turn's output.
const FILES_LOOKBACK_MS = 30 * 60_000;
const STATE_LABELS = { working: "working", waiting: "waiting for you", available: "ready", error: "error" };

export const TELEGRAM_COMMANDS = [
  { command: "agents", description: "List your agents" },
  { command: "use", description: "Talk to an agent: /use <name>" },
  { command: "new", description: "Start an agent in a project" },
  { command: "projects", description: "List your projects" },
  { command: "help", description: "What this bot can do" },
];

const HELP = [
  "*Noyau on Telegram*",
  "",
  "/agents \\- list your agents and pick one",
  "/use name \\- talk to an agent",
  "/new project: task \\- start an agent in a project",
  "/projects \\- list your projects",
  "",
  "Plain messages, photos, files and voice notes go to the current agent\\. You get its replies, its questions with buttons to answer them, and the files it produces\\.",
].join("\n");

const textOf = (message) => String(message.text ?? message.caption ?? "");
const plain = (value) => String(value ?? "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").trim();

// Exact name, then prefix, then substring; a number picks from the listed order.
export function matchByName(items, query) {
  const wanted = plain(query);
  if (!wanted) return null;
  if (/^\d+$/.test(wanted)) return items[Number(wanted) - 1] || null;
  return items.find((item) => plain(item.name) === wanted)
    || items.find((item) => plain(item.name).startsWith(wanted))
    || items.find((item) => plain(item.name).includes(wanted))
    || null;
}

export class TelegramBot {
  constructor({ profileId, api, store, noyau, audit = null, transcribe = null, agentFiles = null, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = () => Date.now(), logger = console, stopDrainMs = STOP_DRAIN_MS }) {
    Object.assign(this, { profileId, api, store, noyau, audit, transcribe, agentFiles, sleep, now, logger, stopDrainMs });
    this.actions = new Map();
    this.askedAt = new Map();
    this.chains = new Map();
    this.linkAttempts = new Map();
    this.pendingNew = new Map();
    this.controller = null;
    this.running = false;
    this.error = null;
    this.lastPollAt = null;
  }

  status() { return { running: this.running, error: this.error, lastPollAt: this.lastPollAt }; }

  record(action, targetId = null, details = null) {
    return this.audit?.record({ actorId: this.profileId, action, targetId, details }).catch?.(() => {});
  }

  // ---- Polling -------------------------------------------------------------------------------------------------------

  start() {
    if (this.running) return;
    this.running = true;
    this.controller = new AbortController();
    this.loop = this.poll(this.controller.signal).finally(() => { this.running = false; });
    this.api.call("setMyCommands", { commands: TELEGRAM_COMMANDS }).catch(() => {});
  }

  async stop() {
    this.controller?.abort();
    await this.loop?.catch(() => {});
    await this.drain();
    this.running = false;
  }

  // Updates already received still write to the store and the audit log after the polling has ended.
  async drain() {
    let timer;
    const limit = new Promise((resolve) => { timer = setTimeout(resolve, this.stopDrainMs); });
    await Promise.race([Promise.all(this.chains.values()), limit]);
    clearTimeout(timer);
  }

  async poll(signal) {
    let failures = 0;
    while (!signal.aborted) {
      try {
        const offset = this.store.get(this.profileId)?.offset || 0;
        const updates = await this.api.call("getUpdates", { offset, timeout: POLL_TIMEOUT_S, allowed_updates: ["message", "callback_query"] }, { signal, timeoutMs: (POLL_TIMEOUT_S + 15) * 1000 });
        this.lastPollAt = new Date(this.now()).toISOString();
        this.error = null;
        failures = 0;
        let next = offset;
        for (const update of updates || []) {
          next = Math.max(next, Number(update.update_id) + 1);
          this.dispatch(update);
        }
        if (next !== offset) await this.store.setOffset(this.profileId, next);
      } catch (error) {
        if (signal.aborted) break;
        if (error.code === 401 || error.code === 404) { this.error = "Telegram refused the bot token. Paste a new token from @BotFather."; break; }
        this.error = error.code === 409 ? "Another program reads this bot's updates. Stop it, or revoke the token in @BotFather and paste the new one." : error.message;
        await this.sleep(POLL_ERROR_BACKOFF_MS[Math.min(failures, POLL_ERROR_BACKOFF_MS.length - 1)]);
        failures += 1;
      }
    }
  }

  // Updates of one chat run in order; different chats do not wait for each other.
  dispatch(update) {
    const chatId = update.message?.chat?.id ?? update.callback_query?.message?.chat?.id ?? "none";
    const run = (this.chains.get(chatId) || Promise.resolve()).then(() => this.handleUpdate(update)).catch((error) => this.logger.warn?.(`Telegram update: ${error.message}`));
    this.chains.set(chatId, run);
    run.finally(() => { if (this.chains.get(chatId) === run) this.chains.delete(chatId); });
    return run;
  }

  async handleUpdate(update) {
    if (update.callback_query) return this.handleCallback(update.callback_query);
    if (update.message) return this.handleMessage(update.message);
  }

  linkedChat(chat) {
    return chat?.type === "private" && this.store.linked(this.profileId, chat.id);
  }

  // ---- Sending ------------------------------------------------------------------------------------------------------

  // MarkdownV2 first; if Telegram cannot parse a chunk, the same text goes out unformatted.
  async sendText(chatId, markdown, extra = {}) {
    try {
      return await this.api.call("sendMessage", { chat_id: chatId, text: markdown, parse_mode: "MarkdownV2", link_preview_options: { is_disabled: true }, ...extra });
    } catch (error) {
      if (!(error instanceof TelegramError) || error.code !== 400 || !/parse|entit/i.test(error.message)) throw error;
      return this.api.call("sendMessage", { chat_id: chatId, text: markdown.replace(/\\(.)/g, "$1"), link_preview_options: { is_disabled: true }, ...extra });
    }
  }

  async sendLong(chatId, heading, body, extra = {}) {
    const chunks = agentMessageChunks(body || "");
    const head = heading ? `*${escapeMarkdown(heading)}*` : "";
    if (!chunks.length) return this.sendText(chatId, head, extra);
    let last = null;
    for (const [index, chunk] of chunks.entries()) {
      const text = index === 0 && head ? `${head}\n\n${chunk}` : chunk;
      // The heading can push the first chunk past the limit: it then goes alone.
      if (text.length > 4096) { await this.sendText(chatId, head); last = await this.sendText(chatId, chunk, index === chunks.length - 1 ? extra : {}); continue; }
      last = await this.sendText(chatId, text, index === chunks.length - 1 ? extra : {});
    }
    return last;
  }

  // The exact command comes last before the buttons; the agent's own words are marked as such.
  async sendPermission(chatId, heading, asked, keyboard) {
    await this.sendText(chatId, `*${escapeMarkdown(heading)}*`);
    for (const chunk of exactChunks(asked.text)) await this.sendText(chatId, chunk);
    const notes = [asked.purpose && `In the agent's words: ${asked.purpose}`, asked.isShortened && "Only a part is known here. Read the rest in Noyau, then answer there."].filter(Boolean);
    return this.sendText(chatId, escapeMarkdown(notes.join("\n\n").slice(0, 1500) || "Permission requested"), keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {});
  }

  reply(chatId, text) { return this.sendText(chatId, escapeMarkdown(text)); }

  action(payload) {
    if (this.actions.size >= MAX_ACTIONS) {
      const now = this.now();
      for (const [key, entry] of this.actions) if (entry.expiresAt < now || this.actions.size >= MAX_ACTIONS) this.actions.delete(key);
    }
    const key = crypto.randomBytes(6).toString("base64url");
    this.actions.set(key, { ...payload, expiresAt: this.now() + ACTION_TTL_MS });
    return key;
  }

  // ---- Incoming messages --------------------------------------------------------------------------------------------

  async handleMessage(message) {
    const chat = message.chat;
    if (!this.linkedChat(chat)) return this.tryLink(message);
    const text = textOf(message).trim();
    const command = /^\/([a-z_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i.exec(message.text || "");
    if (command) return this.handleCommand(chat.id, command[1].toLowerCase(), (command[2] || "").trim());
    if (message.voice || message.audio) return this.handleVoice(chat.id, message);
    if (message.photo || message.document) return this.handleFile(chat.id, message);
    if (!text) return null;
    const pending = this.pendingNew.get(chat.id);
    if (pending) { this.pendingNew.delete(chat.id); return this.startAgent(chat.id, pending.projectId, text); }
    return this.forward(chat.id, text, message.message_id);
  }

  async tryLink(message) {
    const chat = message.chat;
    if (chat?.type !== "private" || !this.store.linkPending(this.profileId)) return null;
    const candidate = (/^\/start\s+(\S+)/.exec(message.text || "")?.[1]) || message.text || "";
    const now = this.now();
    const attempts = (this.linkAttempts.get(chat.id) || []).filter((at) => now - at < LINK_WINDOW_MS);
    if (attempts.length >= LINK_ATTEMPTS) return null;
    if (!this.store.codeMatches(this.profileId, candidate)) {
      this.linkAttempts.set(chat.id, [...attempts, now]);
      await this.record("telegram.link.failed", String(chat.id));
      if (/^\/start\b/.test(message.text || "") || /^[A-Za-z0-9 -]{6,12}$/.test(candidate.trim())) {
        return this.reply(chat.id, "This code is not valid or has expired. Create a new one in Noyau: Settings > Telegram.");
      }
      return null;
    }
    this.linkAttempts.delete(chat.id);
    const name = [message.from?.first_name, message.from?.last_name].filter(Boolean).join(" ") || null;
    await this.store.linkChat(this.profileId, { id: chat.id, name, username: message.from?.username || null });
    await this.record("telegram.chat.linked", String(chat.id), { username: message.from?.username || null });
    return this.sendText(chat.id, `*Linked to Noyau\\.*\n\n${HELP}`);
  }

  async handleCommand(chatId, name, args) {
    if (name === "start" || name === "help") return this.sendText(chatId, HELP);
    if (name === "agents") return this.listAgents(chatId);
    if (name === "use") return this.useByName(chatId, args);
    if (name === "projects") return this.listProjects(chatId);
    if (name === "new") return this.newAgent(chatId, args);
    if (name === "cancel") { this.pendingNew.delete(chatId); return this.reply(chatId, "Cancelled."); }
    return this.reply(chatId, "Unknown command. Send /help.");
  }

  async drivableAgents() {
    const { sessions = [] } = await this.noyau.sessions();
    return sessions.filter((session) => session.canDrive !== false && !session.archived).sort((a, b) => String(a.name).localeCompare(String(b.name))).map((session) => ({
      id: session.id,
      name: session.name || session.id,
      state: session.agentStatus?.state || null,
      project: session.project?.name || null,
    }));
  }

  async listAgents(chatId) {
    const agents = await this.drivableAgents();
    if (!agents.length) return this.reply(chatId, "No agent yet. Start one with /new.");
    const current = this.store.currentAgent(this.profileId, chatId);
    const listed = agents.slice(0, MAX_LISTED);
    const lines = listed.map((agent, index) => `${index + 1}\\. ${agent.id === current ? "▶ " : ""}*${escapeMarkdown(agent.name)}*${agent.project ? ` · ${escapeMarkdown(agent.project)}` : ""}${agent.state ? ` · _${escapeMarkdown(STATE_LABELS[agent.state] || agent.state)}_` : ""}`);
    if (agents.length > listed.length) lines.push(escapeMarkdown(`…and ${agents.length - listed.length} more: /use name`));
    const keyboard = [];
    for (let index = 0; index < Math.min(listed.length, 10); index += 2) {
      keyboard.push(listed.slice(index, index + 2).map((agent) => ({ text: agent.name.slice(0, 40), callback_data: `a:${this.action({ type: "use", sessionId: agent.id })}` })));
    }
    return this.sendText(chatId, `*Your agents*\n\n${lines.join("\n")}`, { reply_markup: { inline_keyboard: keyboard } });
  }

  async useByName(chatId, query) {
    if (!query) return this.listAgents(chatId);
    const agent = matchByName(await this.drivableAgents(), query);
    if (!agent) return this.reply(chatId, `No agent matches "${query}". Send /agents to see them.`);
    return this.useAgent(chatId, agent);
  }

  async useAgent(chatId, agent) {
    await this.store.useAgent(this.profileId, chatId, agent.id);
    return this.sendText(chatId, `Now talking to *${escapeMarkdown(agent.name)}*\\. Plain messages go to this agent\\.`);
  }

  async listProjects(chatId) {
    const { projects = [] } = await this.noyau.projects();
    if (!projects.length) return this.reply(chatId, "No project yet. Create one in Noyau.");
    const lines = projects.slice(0, MAX_LISTED).map((project, index) => `${index + 1}\\. ${escapeMarkdown(project.name)}`);
    return this.sendText(chatId, `*Your projects*\n\n${lines.join("\n")}\n\n${escapeMarkdown("Start an agent: /new project: task")}`);
  }

  async newAgent(chatId, args) {
    const { projects = [] } = await this.noyau.projects();
    const [projectQuery, ...rest] = args.split(":");
    const prompt = rest.join(":").trim();
    const project = projectQuery.trim() ? matchByName(projects, projectQuery) : null;
    if (projectQuery.trim() && !project) return this.reply(chatId, `No project matches "${projectQuery.trim()}". Send /projects to see them.`);
    if (project && prompt) return this.startAgent(chatId, project.id, prompt);
    if (project) {
      this.pendingNew.set(chatId, { projectId: project.id });
      return this.sendText(chatId, `What should the new agent do in *${escapeMarkdown(project.name)}*? Send the task, or /cancel\\.`);
    }
    if (!projects.length) return this.reply(chatId, "No project yet. Create one in Noyau.");
    const keyboard = projects.slice(0, 10).map((item) => [{ text: item.name.slice(0, 60), callback_data: `a:${this.action({ type: "new", projectId: item.id })}` }]);
    return this.sendText(chatId, "Pick the project for the new agent:", { reply_markup: { inline_keyboard: keyboard } });
  }

  async startAgent(chatId, projectId, prompt) {
    const { assistants = {} } = await this.noyau.sessions();
    const assistant = DEFAULT_ENGINES.find((engine) => assistants[engine] !== false && assistants[engine] !== undefined) || DEFAULT_ENGINES.find((engine) => assistants[engine] !== false) || "claude";
    const name = prompt.replace(/\s+/g, " ").split(" ").slice(0, 5).join(" ").slice(0, 48) || "Telegram agent";
    const { session } = await this.noyau.startAgent({ assistant, projectId, prompt, name });
    await this.store.useAgent(this.profileId, chatId, session.id);
    await this.record("telegram.agent.started", session.id, { projectId, assistant });
    return this.sendText(chatId, `Started *${escapeMarkdown(session.name || name)}*\\. You will get its reply here\\.`);
  }

  async currentOrHint(chatId) {
    const id = this.store.currentAgent(this.profileId, chatId);
    if (id) return id;
    await this.reply(chatId, "Pick an agent first: /agents");
    return null;
  }

  async forward(chatId, text, messageId = null) {
    const sessionId = await this.currentOrHint(chatId);
    if (!sessionId) return null;
    await this.noyau.send(sessionId, text);
    this.askedAt.set(sessionId, this.now());
    await this.store.useAgent(this.profileId, chatId, sessionId);
    await this.record("telegram.message.sent", sessionId, { chars: text.length });
    if (messageId) await this.api.call("setMessageReaction", { chat_id: chatId, message_id: messageId, reaction: [{ type: "emoji", emoji: "👀" }] }).catch(() => {});
    return true;
  }

  async handleFile(chatId, message) {
    const sessionId = await this.currentOrHint(chatId);
    if (!sessionId) return null;
    const photo = message.photo ? message.photo[message.photo.length - 1] : null;
    const document = message.document || null;
    const { buffer } = await this.api.download((photo || document).file_id);
    const image = Boolean(photo) || /^image\//.test(document?.mime_type || "");
    const name = document?.file_name || `telegram-photo-${message.message_id}.jpg`;
    const saved = await this.noyau.upload(sessionId, { buffer, name, type: document?.mime_type || "image/jpeg", image });
    await this.record("telegram.file.received", sessionId, { bytes: buffer.length, image });
    const caption = textOf(message).trim();
    return this.forward(chatId, [caption, `Attached file: ${saved.path}`].filter(Boolean).join("\n\n"), message.message_id);
  }

  async handleVoice(chatId, message) {
    const sessionId = await this.currentOrHint(chatId);
    if (!sessionId) return null;
    const media = message.voice || message.audio;
    const { buffer } = await this.api.download(media.file_id);
    const text = this.transcribe ? await this.transcribe(buffer, { type: media.mime_type || "audio/ogg", language: message.from?.language_code || "en" }).catch(() => null) : null;
    if (!text) return this.reply(chatId, "Voice notes cannot be transcribed on this server (it needs ffmpeg and the Noyau voice model). Send text instead.");
    await this.record("telegram.voice.transcribed", sessionId, { seconds: media.duration || null });
    await this.sendText(chatId, `_${escapeMarkdown(`Heard: ${text}`)}_`);
    return this.forward(chatId, text, message.message_id);
  }

  // ---- Buttons ------------------------------------------------------------------------------------------------------

  async handleCallback(query) {
    const chat = query.message?.chat;
    if (!this.linkedChat(chat)) return null;
    const answer = (text = "") => this.api.call("answerCallbackQuery", { callback_query_id: query.id, ...(text ? { text } : {}) }).catch(() => {});
    if (query.data === "noop") return answer();
    const key = /^a:([\w-]{8})$/.exec(query.data || "")?.[1];
    const action = key ? this.actions.get(key) : null;
    if (!action || action.expiresAt < this.now()) return answer("This button has expired.");
    try {
      if (action.type === "use") {
        const agent = (await this.drivableAgents()).find((item) => item.id === action.sessionId);
        await answer();
        return agent ? this.useAgent(chat.id, agent) : this.reply(chat.id, "This agent is gone.");
      }
      if (action.type === "new") {
        this.pendingNew.set(chat.id, { projectId: action.projectId });
        await answer();
        return this.reply(chat.id, "What should the new agent do? Send the task, or /cancel.");
      }
      if (action.type === "answer") {
        await this.noyau.answer(action.sessionId, { fingerprint: action.fingerprint, ...(action.asked ? { asked: action.asked } : {}), labels: action.labels, option: action.option });
        for (const sibling of action.siblings) this.actions.delete(sibling);
        await this.record("telegram.prompt.answered", action.sessionId, { option: action.label });
        await answer(action.label);
        return this.api.call("editMessageReplyMarkup", { chat_id: chat.id, message_id: query.message.message_id, reply_markup: { inline_keyboard: [[{ text: `✓ ${action.label}`.slice(0, 60), callback_data: "noop" }]] } }).catch(() => {});
      }
    } catch (error) {
      return answer(String(error.message || "Failed.").slice(0, 190));
    }
    return answer();
  }

  // ---- Outgoing events ----------------------------------------------------------------------------------------------

  // A chat gets an agent's alert when it talks to that agent, or when no screen is open on it (same rule as push).
  recipients(sessionId, watched) {
    return this.store.chats(this.profileId).map((chat) => chat.id).filter((chatId) => this.store.follows(this.profileId, chatId, sessionId) || !watched);
  }

  async notify({ sessionId = null, payload, message = "", watched = false }) {
    const chats = sessionId ? this.recipients(sessionId, watched) : this.store.chats(this.profileId).map((chat) => chat.id);
    if (!chats.length) return 0;
    const waiting = payload.kind === "waiting";
    const prompt = waiting && sessionId ? await this.noyau.prompt(sessionId).catch(() => null) : null;
    let sent = 0;
    for (const chatId of chats) {
      const body = waiting ? [payload.excerpt || payload.body, prompt?.question && prompt.question !== payload.excerpt ? prompt.question : ""].filter(Boolean).join("\n\n") : (message || payload.excerpt || payload.body);
      const keyboard = prompt ? this.promptKeyboard(sessionId, prompt) : null;
      try {
        if (prompt?.asked) await this.sendPermission(chatId, payload.title, prompt.asked, keyboard);
        else await this.sendLong(chatId, payload.title, body, keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {});
        sent += 1;
      } catch (error) {
        this.logger.warn?.(`Telegram alert: ${error.message}`);
      }
    }
    if (payload.kind === "done" && sessionId && this.agentFiles) await this.sendTurnFiles(sessionId, payload.title);
    return sent;
  }

  // Files the agent deposited during the turn that just ended go to the chats that talk to it.
  async sendTurnFiles(sessionId, agentName) {
    const since = this.askedAt.get(sessionId) ?? this.now() - FILES_LOOKBACK_MS;
    this.askedAt.set(sessionId, this.now());
    const files = await this.agentFiles(sessionId, since).catch(() => []);
    for (const file of files) await this.deliverFile({ sessionId, agentName, ...file });
  }

  // One button per choice; free-text and multi-choice questions are answered in Noyau.
  promptKeyboard(sessionId, prompt) {
    const options = (prompt.options || []).filter((option) => !option.freeText);
    if (prompt.multi || prompt.asked?.isShortened || !options.length) return null;
    const labels = prompt.options.map((option) => option.label);
    const keys = [];
    const rows = options.slice(0, MAX_BUTTONS).map((option) => {
      const key = this.action({ type: "answer", sessionId, fingerprint: prompt.fingerprint, ...(prompt.asked ? { asked: prompt.asked.key } : {}), labels, option: option.index, label: String(option.label).slice(0, 60), siblings: keys });
      keys.push(key);
      return [{ text: String(option.label).slice(0, 60), callback_data: `a:${key}` }];
    });
    return rows;
  }

  async deliverFile({ sessionId, agentName = null, name, buffer, image = false }) {
    const chats = this.store.chats(this.profileId).map((chat) => chat.id).filter((chatId) => this.store.follows(this.profileId, chatId, sessionId));
    const caption = escapeMarkdown(`${agentName ? `${agentName}: ` : ""}${name}`).slice(0, 1000);
    for (const chatId of chats) {
      try {
        if (buffer.length > DOCUMENT_LIMIT_BYTES) await this.reply(chatId, `${name} is too large for Telegram (50 MB). Open it in Noyau.`);
        else if (image && buffer.length <= PHOTO_LIMIT_BYTES) await this.api.upload("sendPhoto", { chat_id: chatId, caption, parse_mode: "MarkdownV2" }, { field: "photo", name, buffer });
        else await this.api.upload("sendDocument", { chat_id: chatId, caption, parse_mode: "MarkdownV2" }, { field: "document", name, buffer });
        await this.record("telegram.file.sent", sessionId, { bytes: buffer.length });
      } catch (error) {
        this.logger.warn?.(`Telegram file: ${error.message}`);
      }
    }
    return chats.length;
  }

  async goodbye(chatId) {
    await this.reply(chatId, "This Telegram account is no longer linked to Noyau.").catch(() => {});
  }
}
