// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { SessionsStore, inlineConversationHistory } from "./conversation-history.js";
import { readAgentConversation, setConversationHistoryReader } from "./agent-conversation.js";

const quiet = { warn() {} };
const history = (count, prefix = "m") => Array.from({ length: count }, (_, index) => ({ direction: index % 2 ? "out" : "in", text: `${prefix}${index}`, at: `2026-12-0${1 + (index % 3)}T10:00:00.000Z` }));

async function tempDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-history-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

test("an inline history is moved out at load, the original kept aside, and restore puts it back", async (t) => {
  const dir = await tempDir(t);
  const file = path.join(dir, "sessions.json");
  const original = { a: { name: "Atlas", assistant: "claude", conversationHistory: history(3) }, b: { name: "Shell", assistant: "shell" } };
  await fs.writeFile(file, JSON.stringify(original, null, 2));

  const store = new SessionsStore(file, { log: quiet });
  await store.load();
  assert.deepEqual(store.get("a"), { name: "Atlas", assistant: "claude", conversationHistoryRef: "a" });
  assert.deepEqual(store.get("b"), original.b);
  assert.deepEqual(await store.conversationHistory(store.get("a")), history(3));
  const onDisk = JSON.parse(await fs.readFile(file, "utf8"));
  assert.equal(onDisk.a.conversationHistory, undefined);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, "conversation-history", "a.json"), "utf8")), history(3));
  assert.deepEqual(JSON.parse(await fs.readFile(`${file}.pre-history`, "utf8")), original);

  // A second start has nothing left to migrate and keeps the first backup.
  const again = new SessionsStore(file, { log: quiet });
  await again.load();
  assert.deepEqual(again.get("a"), store.get("a"));

  assert.equal(await inlineConversationHistory(file), 1);
  assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")), original);
});

test("writers keep the old contract: set stores, null clears, leaving it out keeps it", async (t) => {
  const dir = await tempDir(t);
  const file = path.join(dir, "sessions.json");
  const store = new SessionsStore(file, { log: quiet });
  await store.load();
  await store.set("a", { name: "Atlas", conversationHistory: history(2) });
  await store.set("a", { ...store.get("a"), agentState: "working" });
  assert.deepEqual(await store.conversationHistory(store.get("a")), history(2));
  assert.ok(!(await fs.readFile(file, "utf8")).includes("m1"), "sessions.json holds no message");

  // A copy under another id gets its own file: removing the source keeps it.
  await store.set("b", { ...store.get("a"), name: "Copie" });
  assert.equal(store.get("b").conversationHistoryRef, "b");
  await store.remove("a");
  await assert.rejects(fs.access(path.join(dir, "conversation-history", "a.json")));
  assert.deepEqual(await new SessionsStore(file, { log: quiet }).conversationHistory(store.get("b")), history(2));

  await store.set("b", { ...store.get("b"), conversationHistory: null });
  assert.equal(store.get("b").conversationHistoryRef, undefined);
  assert.deepEqual(await store.conversationHistory(store.get("b")), []);
  await assert.rejects(fs.access(path.join(dir, "conversation-history", "b.json")));
});

test("quick successive histories land in order, odd ids get a safe file name", async (t) => {
  const dir = await tempDir(t);
  const store = new SessionsStore(path.join(dir, "sessions.json"), { log: quiet });
  await store.load();
  await Promise.all([1, 2, 3].map((count) => store.set("../x", { conversationHistory: history(count) })));
  const files = await fs.readdir(path.join(dir, "conversation-history"));
  assert.equal(files.length, 1);
  assert.match(files[0], /^h-[0-9a-f]{32}\.json$/);
  const fresh = new SessionsStore(path.join(dir, "sessions.json"), { log: quiet });
  assert.deepEqual(await fresh.conversationHistory(store.get("../x")), history(3));
});

test("readAgentConversation shows the stored history of an agent without a transcript", async (t) => {
  const dir = await tempDir(t);
  const store = new SessionsStore(path.join(dir, "sessions.json"), { log: quiet });
  await store.load();
  await store.set("a", { assistant: "shell", conversationHistory: history(4) });
  setConversationHistoryReader((metadata) => store.conversationHistory(metadata));
  t.after(() => setConversationHistoryReader(null));
  const result = await readAgentConversation(store.get("a"), { handover: {}, agentMap: new Map() });
  assert.equal(result.available, true);
  assert.deepEqual(result.messages, history(4));
});

test("stored history hides unmarked handover prompts in English and French", async (t) => {
  const dir = await tempDir(t);
  const file = path.join(dir, "current.jsonl");
  const prompts = [
    "Tu reprends le travail d'un agent Claude dans /project. Aucun historique lisible n'a été retrouvé.",
    "You are taking over from a Claude agent in /project. No readable history was found.",
    "Continue reviewing the changes.",
  ];
  await fs.writeFile(file, prompts.map((content) => JSON.stringify({ type: "user", message: { role: "user", content } })).join("\n"));
  const saved = history(1);
  setConversationHistoryReader(async () => saved);
  t.after(() => setConversationHistoryReader(null));
  const result = await readAgentConversation(
    { assistant: "claude", agentSessionId: "current", cwd: dir, conversationHistoryRef: "previous" },
    { handover: { claudeFile: async () => file }, agentMap: new Map() },
  );
  assert.deepEqual(result.messages.map(({ text }) => text), [saved[0].text, prompts.at(-1)]);
});

test("a damaged history file reads as empty and is kept aside", async (t) => {
  const dir = await tempDir(t);
  const store = new SessionsStore(path.join(dir, "sessions.json"), { log: quiet });
  await store.load();
  await store.set("a", { conversationHistory: history(1) });
  await fs.writeFile(path.join(dir, "conversation-history", "a.json"), "[{");
  const fresh = new SessionsStore(path.join(dir, "sessions.json"), { log: quiet });
  assert.deepEqual(await fresh.conversationHistory(store.get("a")), []);
  assert.ok((await fs.readdir(path.join(dir, "conversation-history"))).some((name) => name.startsWith("a.json.corrupt-")));
});

test("a state set, or an agent removed, while a long history is being saved is not undone", async (t) => {
  const dir = await tempDir(t);
  const file = path.join(dir, "sessions.json");
  const store = new SessionsStore(file, { log: quiet });
  await store.load();
  await store.set("a", { name: "Atlas", agentState: "working" });
  await store.set("b", { name: "Birch" });
  const saving = store.set("a", { ...store.get("a"), conversationHistory: history(4) });
  await store.set("a", { ...store.get("a"), agentState: "waiting" });
  const savingRemoved = store.set("b", { ...store.get("b"), conversationHistory: history(4) });
  const removing = store.remove("b");
  await Promise.all([saving, savingRemoved, removing]);
  assert.equal(store.get("a").agentState, "waiting");
  assert.deepEqual(await store.conversationHistory(store.get("a")), history(4));
  assert.equal(store.get("b"), null);
  await assert.rejects(fs.access(store.historyFile("b")), { code: "ENOENT" });
  const onDisk = JSON.parse(await fs.readFile(file, "utf8"));
  assert.equal(onDisk.a.agentState, "waiting");
  assert.equal(onDisk.b, undefined);
});

test("a history that could not be written fails the save and is not shown as saved", async (t) => {
  const dir = await tempDir(t);
  const store = new SessionsStore(path.join(dir, "sessions.json"), { log: quiet });
  await store.load();
  await store.set("a", { name: "Atlas", conversationHistory: history(2) });
  await fs.rm(store.historyDir, { recursive: true });
  await fs.writeFile(store.historyDir, "not a folder");
  await assert.rejects(store.set("a", { ...store.get("a"), conversationHistory: history(5) }));
  await fs.rm(store.historyDir);
  assert.deepEqual(await store.conversationHistory(store.get("a")), []);
  // The queue is not blocked by the failure.
  await store.set("a", { ...store.get("a"), conversationHistory: history(3) });
  assert.deepEqual(await store.conversationHistory(store.get("a")), history(3));
});
