// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { startFakeTelegram, until } from "./fake-telegram.js";
import { TelegramService } from "./telegram-service.js";

const OWNER_CHAT = { id: 4242, type: "private" };
const FROM = { id: 4242, first_name: "Ada", username: "ada", language_code: "en" };

function fakeNoyau() {
  const calls = [];
  const sessions = [
    { id: "noyau-agent-a1", name: "Atlas", canDrive: true, agentStatus: { state: "available" }, project: { id: "p1", name: "Shop" } },
    { id: "noyau-agent-b2", name: "Orbit", canDrive: true, agentStatus: { state: "working" }, project: null },
    { id: "noyau-agent-c3", name: "Read only", canDrive: false },
  ];
  let prompt = null;
  return {
    calls,
    setPrompt(value) { prompt = value; },
    sessions: async () => { calls.push(["sessions"]); return { sessions, assistants: { claude: true, codex: true } }; },
    projects: async () => ({ projects: [{ id: "p1", name: "Shop" }, { id: "p2", name: "Site" }] }),
    startAgent: async (body) => { calls.push(["start", body]); return { session: { id: "noyau-agent-new", name: body.name } }; },
    send: async (id, text) => { calls.push(["send", id, text]); return { ok: true }; },
    prompt: async (id) => { calls.push(["prompt", id]); return prompt; },
    answer: async (id, body) => { calls.push(["answer", id, body]); return { ok: true }; },
    upload: async (id, file) => { calls.push(["upload", id, file.name, file.buffer.length, file.image]); return { path: `/uploads/${file.name}` }; },
  };
}

async function setup(t, options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-telegram-"));
  const fake = await startFakeTelegram();
  const noyau = fakeNoyau();
  const service = new TelegramService({ dir, baseUrl: fake.baseUrl, noyauFor: () => noyau, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 5))), logger: { warn() {} }, ...options });
  await service.load();
  t.after(async () => { await service.stopAll(); await fake.close(); await fs.rm(dir, { recursive: true, force: true }); });
  return { dir, fake, noyau, service };
}

const lastText = (fake, chatId = OWNER_CHAT.id) => fake.sent().filter((params) => params.chat_id === chatId).at(-1)?.text || "";

async function linked(t, options) {
  const context = await setup(t, options);
  const { fake, service } = context;
  await service.connect("owner", fake.token);
  const { code } = await service.createLinkCode("owner");
  fake.push({ message: { message_id: 1, chat: OWNER_CHAT, from: FROM, text: `/start ${code}` } });
  await until(() => service.store.linked("owner", OWNER_CHAT.id));
  await until(() => lastText(fake).includes("Linked to Noyau"));
  return context;
}

test("the bot token is sealed at rest and never returned; a link code links one private chat", async (t) => {
  const { dir, fake, service } = await linked(t);
  const raw = await fs.readFile(path.join(dir, "bots.json"), "utf8");
  assert.ok(!raw.includes(fake.token), "token sealed on disk");
  const status = await service.status("owner");
  assert.ok(!JSON.stringify(status).includes(fake.token), "token never in the status");
  assert.equal(status.bot.username, "noyau_test_bot");
  assert.deepEqual(status.chats.map((chat) => [chat.id, chat.username]), [["4242", "ada"]]);
  assert.equal(status.linkPending, false, "a code works once");
  assert.ok(status.activity.some((item) => item.action === "telegram.chat.linked"));
  assert.ok(fake.calls.some((call) => call.method === "setMyCommands"));
});

test("unlinked chats, groups and wrong codes are ignored; only a pending code gets a hint", async (t) => {
  const { fake, noyau, service } = await setup(t);
  await service.connect("owner", fake.token);
  fake.push({ message: { message_id: 1, chat: { id: 7, type: "private" }, from: { id: 7 }, text: "hello" } });
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(fake.sent().length, 0);
  const { code } = await service.createLinkCode("owner");
  fake.push({ message: { message_id: 2, chat: { id: -100, type: "group" }, from: { id: 7 }, text: `/start ${code}` } });
  fake.push({ message: { message_id: 3, chat: { id: 7, type: "private" }, from: { id: 7 }, text: "/start WRONGCOD" } });
  await until(() => lastText(fake, 7).includes("not valid"));
  assert.equal(service.store.linked("owner", -100), false);
  assert.equal(service.store.linked("owner", 7), false);
  assert.equal(fake.sent().filter((params) => params.chat_id === -100).length, 0);
  assert.equal(noyau.calls.length, 0, "nothing reached Noyau");
});

test("/agents lists drivable agents, a button picks one, plain messages go to it", async (t) => {
  const { fake, noyau, service } = await linked(t);
  fake.push({ message: { message_id: 2, chat: OWNER_CHAT, from: FROM, text: "/agents" } });
  await until(() => lastText(fake).includes("Your agents"));
  const list = fake.sent().at(-1);
  assert.match(list.text, /Atlas/);
  assert.doesNotMatch(list.text, /Read only/);
  const button = list.reply_markup.inline_keyboard.flat().find((item) => item.text === "Orbit");
  fake.push({ callback_query: { id: "cb1", from: FROM, data: button.callback_data, message: { message_id: 9, chat: OWNER_CHAT } } });
  await until(() => lastText(fake).includes("Now talking to *Orbit*"));
  fake.push({ message: { message_id: 3, chat: OWNER_CHAT, from: FROM, text: "Fix the login bug." } });
  await until(() => noyau.calls.some((call) => call[0] === "send"));
  assert.deepEqual(noyau.calls.find((call) => call[0] === "send"), ["send", "noyau-agent-b2", "Fix the login bug."]);
  await until(() => fake.calls.some((call) => call.method === "setMessageReaction"));
  fake.push({ message: { message_id: 4, chat: OWNER_CHAT, from: FROM, text: "/use atl" } });
  await until(() => service.store.currentAgent("owner", OWNER_CHAT.id) === "noyau-agent-a1");
  const audit = await fs.readFile(path.join(service.store.dir, "audit.jsonl"), "utf8");
  assert.match(audit, /telegram\.message\.sent/);
  assert.ok(!audit.includes("Fix the login bug"), "the audit log keeps no message text");
});

test("/new starts an agent in a project with the task", async (t) => {
  const { fake, noyau, service } = await linked(t);
  fake.push({ message: { message_id: 2, chat: OWNER_CHAT, from: FROM, text: "/new shop: add a dark mode toggle" } });
  await until(() => noyau.calls.some((call) => call[0] === "start"));
  const [, body] = noyau.calls.find((call) => call[0] === "start");
  assert.deepEqual({ projectId: body.projectId, prompt: body.prompt, assistant: body.assistant }, { projectId: "p1", prompt: "add a dark mode toggle", assistant: "claude" });
  await until(() => service.store.currentAgent("owner", OWNER_CHAT.id) === "noyau-agent-new");
  fake.push({ message: { message_id: 3, chat: OWNER_CHAT, from: FROM, text: "/new site" } });
  await until(() => lastText(fake).includes("What should the new agent do"));
  fake.push({ message: { message_id: 4, chat: OWNER_CHAT, from: FROM, text: "write the changelog" } });
  await until(() => noyau.calls.filter((call) => call[0] === "start").length === 2);
  assert.equal(noyau.calls.filter((call) => call[0] === "start")[1][1].projectId, "p2");
});

test("a finished agent's whole reply arrives split under 4096 characters, with the files it produced", async (t) => {
  const files = [{ name: "chart.png", buffer: Buffer.from("png-bytes"), image: true }];
  const { fake, service } = await linked(t, { agentFiles: async () => files });
  await service.store.useAgent("owner", OWNER_CHAT.id, "noyau-agent-a1");
  const reply = Array.from({ length: 400 }, (_, index) => `Line ${index}: all tests pass (100%).`).join("\n");
  const before = fake.sent().length;
  const sent = await service.notify({ profileId: "owner", sessionId: "noyau-agent-a1", payload: { title: "Shop · Atlas", kind: "done", body: "Done" }, message: reply, watched: true });
  assert.equal(sent, 1);
  const messages = fake.sent().slice(before);
  assert.ok(messages.length >= 3);
  assert.ok(messages.every((params) => params.text.length <= 4096 && params.parse_mode === "MarkdownV2"));
  assert.match(messages[0].text, /^\*Shop · Atlas\*/);
  const photo = fake.calls.find((call) => call.method === "sendPhoto");
  assert.ok(photo?.params.multipart && photo.params.body.includes("png-bytes"));
});

test("an agent nobody follows is announced only when no screen shows it", async (t) => {
  const { fake, service } = await linked(t);
  const before = fake.sent().length;
  assert.equal(await service.notify({ profileId: "owner", sessionId: "noyau-agent-b2", payload: { title: "Orbit", kind: "done", body: "Done" }, watched: true }), 0);
  assert.equal(await service.notify({ profileId: "owner", sessionId: "noyau-agent-b2", payload: { title: "Orbit", kind: "done", body: "Done" }, watched: false }), 1);
  assert.equal(fake.sent().length, before + 1);
});

test("a permission shows the exact command, and has no button when only a part is known", async (t) => {
  const { fake, noyau, service } = await linked(t);
  const asked = { key: "call:1", source: "call", text: "npm run wipe ``` *all*", purpose: "List the orders", isShortened: false };
  const prompt = { question: "List the orders Do you want to proceed?", fingerprint: "fp2", multi: false, options: [{ index: 1, label: "Yes", selected: true }, { index: 2, label: "No" }], asked };
  const notify = async (value) => {
    const before = fake.sent().length;
    noyau.setPrompt(value);
    await service.notify({ profileId: "owner", sessionId: "noyau-agent-a1", payload: { title: "Atlas", kind: "waiting", ask: "approval", body: "Atlas asks for approval" } });
    return fake.sent().slice(before);
  };
  const messages = await notify(prompt);
  assert.ok(messages.some((message) => message.text === "```\nnpm run wipe \\`\\`\\` *all*\n```"));
  assert.match(messages.at(-1).text, /In the agent's words: List the orders/);
  const [yes] = messages.at(-1).reply_markup.inline_keyboard.flat();
  fake.push({ callback_query: { id: "cb9", from: FROM, data: yes.callback_data, message: { message_id: 11, chat: OWNER_CHAT } } });
  await until(() => noyau.calls.some((call) => call[0] === "answer"));
  assert.equal(noyau.calls.find((call) => call[0] === "answer")[2].asked, "call:1");
  const cut = await notify({ ...prompt, asked: { ...asked, isShortened: true } });
  assert.match(cut.at(-1).text, /Only a part is known here/);
  assert.equal(cut.at(-1).reply_markup, undefined);
});

test("a permission request comes with buttons that answer it in the terminal", async (t) => {
  const { fake, noyau, service } = await linked(t);
  noyau.setPrompt({ question: "Allow Bash: npm test?", fingerprint: "fp1", multi: false, options: [{ index: 1, label: "Yes", selected: true }, { index: 2, label: "Yes, don't ask again" }, { index: 3, label: "No, tell Claude", freeText: true }] });
  await service.notify({ profileId: "owner", sessionId: "noyau-agent-a1", payload: { title: "Atlas", kind: "waiting", ask: "approval", body: "Atlas asks for approval" } });
  const alert = fake.sent().at(-1);
  const buttons = alert.reply_markup.inline_keyboard.flat();
  assert.deepEqual(buttons.map((item) => item.text), ["Yes", "Yes, don't ask again"]);
  assert.match(alert.text, /Allow Bash: npm test\?/);
  fake.push({ callback_query: { id: "cb2", from: FROM, data: buttons[1].callback_data, message: { message_id: 10, chat: OWNER_CHAT } } });
  await until(() => noyau.calls.some((call) => call[0] === "answer"));
  assert.deepEqual(noyau.calls.find((call) => call[0] === "answer"), ["answer", "noyau-agent-a1", { fingerprint: "fp1", labels: ["Yes", "Yes, don't ask again", "No, tell Claude"], option: 2 }]);
  await until(() => fake.calls.some((call) => call.method === "editMessageReplyMarkup"));
  // The other button of the same question no longer works.
  fake.push({ callback_query: { id: "cb3", from: FROM, data: buttons[0].callback_data, message: { message_id: 10, chat: OWNER_CHAT } } });
  await until(() => fake.calls.some((call) => call.method === "answerCallbackQuery" && call.params.callback_query_id === "cb3"));
  assert.equal(noyau.calls.filter((call) => call[0] === "answer").length, 1);
});

test("photos are uploaded to the agent, voice notes are transcribed or politely refused", async (t) => {
  const heard = [];
  const { fake, noyau, service } = await linked(t, { transcribe: async (buffer, options) => { heard.push([buffer.toString(), options.language]); return "run the tests"; } });
  await service.store.useAgent("owner", OWNER_CHAT.id, "noyau-agent-a1");
  fake.addFile("photo-big", Buffer.from("jpeg-bytes"));
  fake.push({ message: { message_id: 5, chat: OWNER_CHAT, from: FROM, caption: "What is wrong here?", photo: [{ file_id: "photo-small" }, { file_id: "photo-big" }] } });
  await until(() => noyau.calls.some((call) => call[0] === "send"));
  assert.deepEqual(noyau.calls.find((call) => call[0] === "upload"), ["upload", "noyau-agent-a1", "telegram-photo-5.jpg", 10, true]);
  assert.equal(noyau.calls.find((call) => call[0] === "send")[2], "What is wrong here?\n\nAttached file: /uploads/telegram-photo-5.jpg");
  fake.addFile("voice-1", Buffer.from("ogg"));
  fake.push({ message: { message_id: 6, chat: OWNER_CHAT, from: FROM, voice: { file_id: "voice-1", duration: 2, mime_type: "audio/ogg" } } });
  await until(() => noyau.calls.filter((call) => call[0] === "send").length === 2);
  assert.deepEqual(heard, [["ogg", "en"]]);
  assert.equal(noyau.calls.filter((call) => call[0] === "send")[1][2], "run the tests");
  service.bots.get("owner").transcribe = null;
  fake.push({ message: { message_id: 7, chat: OWNER_CHAT, from: FROM, voice: { file_id: "voice-1", duration: 2 } } });
  await until(() => lastText(fake).includes("cannot be transcribed"));
});

test("unlinking says goodbye and drops the chat; a bot taken by another account is refused", async (t) => {
  const { fake, noyau, service } = await linked(t);
  await service.unlink("owner", String(OWNER_CHAT.id));
  assert.match(lastText(fake), /no longer linked/);
  assert.equal(service.store.linked("owner", OWNER_CHAT.id), false);
  fake.push({ message: { message_id: 8, chat: OWNER_CHAT, from: FROM, text: "still there?" } });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(noyau.calls.filter((call) => call[0] === "send").length, 0);
  await assert.rejects(service.connect("other", fake.token), (error) => error.statusCode === 409);
  await service.disconnect("owner");
  assert.equal((await service.status("owner")).configured, false);
});

test("webhook updates need the secret Telegram was given", async (t) => {
  const { fake, service } = await linked(t, { publicUrl: () => "https://noyau.example.com" });
  await service.setWebhook("owner", true);
  const setWebhook = fake.calls.find((call) => call.method === "setWebhook").params;
  assert.equal(setWebhook.url, `https://noyau.example.com/api/webhooks/telegram/${fake.bot.id}`);
  assert.equal(service.bots.get("owner").running, false, "no polling while the webhook is on");
  const update = { update_id: 99, message: { message_id: 11, chat: OWNER_CHAT, from: FROM, text: "/help" } };
  assert.equal(service.handleWebhook(String(fake.bot.id), "wrong", update), false);
  assert.equal(service.handleWebhook(String(fake.bot.id), setWebhook.secret_token, update), true);
  await until(() => lastText(fake).includes("Noyau on Telegram"));
  await service.setWebhook("owner", false);
  assert.ok(fake.calls.some((call) => call.method === "deleteWebhook"));
  assert.equal(service.handleWebhook(String(fake.bot.id), setWebhook.secret_token, update), false);
});

test("a refused token and a conflicting reader show up in the status", async (t) => {
  const { fake, service } = await setup(t);
  await assert.rejects(service.connect("owner", "123456:WRONGwrongWRONGwrongWRONGwrong1234"), /refused this token/);
  fake.fail("getUpdates", 409, { times: 50, description: "Conflict: terminated by other getUpdates request" });
  await service.connect("owner", fake.token);
  await until(async () => (await service.status("owner")).error?.includes("Another program"));
});

test("stopping waits for the update being handled, but not for one that never ends", async (t) => {
  const { fake, noyau, service } = await linked(t);
  const bot = service.bots.get("owner");
  const useAgent = service.store.useAgent.bind(service.store);
  let writing = false;
  let written = false;
  service.store.useAgent = async (...args) => {
    writing = true;
    await new Promise((resolve) => setTimeout(resolve, 80));
    await useAgent(...args);
    written = true;
  };
  fake.push({ message: { message_id: 2, chat: OWNER_CHAT, from: FROM, text: "/new shop: add a dark mode toggle" } });
  await until(() => writing);
  await bot.stop();
  assert.equal(written, true, "the store write ended before stop() returned");

  noyau.projects = () => new Promise(() => {});
  bot.stopDrainMs = 50;
  void bot.dispatch({ message: { message_id: 3, chat: OWNER_CHAT, from: FROM, text: "/projects" } });
  const outcome = await Promise.race([bot.stop().then(() => "stopped"), new Promise((resolve) => setTimeout(resolve, 2_000, "blocked"))]);
  assert.equal(outcome, "stopped");
});
