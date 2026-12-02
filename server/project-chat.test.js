// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ProjectChatService, projectChatSystemPrompt } from "./project-chat.js";

test("chat projet: historique gardé, réponse via le proxy, une seule à la fois", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-chat-"));
  const calls = [];
  const chat = new ProjectChatService({ dir, llm: async (request) => { calls.push(request); return { text: "Salut", backend: "codex:default" }; }, context: async () => "SYSTEM" });
  const sent = await chat.send("p1", "Bonjour", { backend: "claude" });
  await assert.rejects(() => chat.send("p1", "Encore"), /déjà en cours/);
  await sent.job;
  const view = await chat.view("p1");
  assert.equal(view.pending, false);
  assert.deepEqual(view.messages.map((message) => [message.role, message.text]), [["user", "Bonjour"], ["assistant", "Salut"]]);
  assert.equal(view.messages[1].backend, "codex:default");
  assert.deepEqual(calls[0].messages, [{ role: "system", content: "SYSTEM" }, { role: "user", content: "Bonjour" }]);
  assert.equal(calls[0].backend, "claude");
  const reloaded = new ProjectChatService({ dir, llm: async () => ({ text: "" }) });
  assert.equal((await reloaded.view("p1")).messages.length, 2);
  await chat.clear("p1");
  assert.equal((await chat.view("p1")).messages.length, 0);
});

test("chat projet: échec du proxy affiché sans être renvoyé comme historique", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-chat-"));
  const calls = [];
  let fail = true;
  const chat = new ProjectChatService({ dir, llm: async (request) => { calls.push(request); if (fail) throw new Error("llm-proxy 503"); return { text: "ok" }; } });
  await (await chat.send("p1", "A")).job;
  assert.match((await chat.view("p1")).messages[1].text, /llm-proxy 503/);
  fail = false;
  await (await chat.send("p1", "B")).job;
  assert.deepEqual(calls[1].messages.slice(1).map((message) => message.content), ["A", "B"]);
  await assert.rejects(() => chat.send("../x", "A"), /Projet invalide/);
});

test("contexte du chat: projet, agents et notes", () => {
  const text = projectChatSystemPrompt({ project: { name: "Atlas", rootPath: "/p" }, agents: [{ name: "SEO", assistant: "claude", status: "working" }], knowledge: "- note" });
  assert.match(text, /« Atlas »/);
  assert.match(text, /SEO \(claude, working\)/);
  assert.match(text, /- note/);
});
