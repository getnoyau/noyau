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
