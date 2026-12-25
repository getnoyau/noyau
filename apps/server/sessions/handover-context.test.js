// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AgentMemoryService } from "../agent-memory.js";
import { memoryBudgets } from "../../../packages/shared/memory-levels.js";
import { HandoverContext } from "./handover-context.js";
import { SessionHandover } from "./session-handover.js";

const id = "noyau-agent-1";
const line = (role, text, index) => JSON.stringify({ type: role, uuid: `${role}-${index}`, timestamp: new Date(Date.UTC(2026, 11, 25, 8, index)).toISOString(), message: { role, stop_reason: role === "assistant" ? "end_turn" : null, content: role === "user" ? text : [{ type: "text", text }] } });

async function fixture(t, { turns, level = "balanced", env = false }) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-packet-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, "thread.jsonl");
  await fs.writeFile(file, `${turns.map(([role, text], index) => line(role, text, index)).join("\n")}\n`);
  const metadata = { name: "Atlas", assistant: "claude", agentId: id, cwd: root, profileId: "p", projectId: "project", transcriptPath: file };
  const store = { get: () => metadata, set: async () => {}, all: () => ({ [id]: metadata }) };
  const agentMemory = new AgentMemoryService({ root: path.join(root, "memory"), store, claudeRoot: path.join(root, "none"), script: "/opt/noyau-agent.mjs", budgets: () => memoryBudgets(level), isLegacy: () => env });
  const engineFiles = { claudeFile: async () => file, prompt: async () => "Old prompt." };
  const context = new HandoverContext({ handover: engineFiles, agentMap: {}, agentMemory, tmux: {}, openTodos: async () => [{ projectId: "project", ref: "NOY-1", text: "Write the docs", status: "todo" }, { projectId: "other", text: "Not ours" }] });
  const sessions = new SessionHandover({ store, tmux: {}, handover: engineFiles, agentMemory, context });
  const session = { id, name: "Atlas", assistant: "claude", cwd: root };
  return { agentMemory, metadata, prompt: (options) => sessions.prompt({ session, metadata, target: "codex", ...options }) };
}

test("the next engine gets the whole last reply, the first request and what the agent was doing", async (t) => {
  const table = `| step | state |\n|---|---|\n${Array.from({ length: 40 }, (_, index) => `| ${index} | done |`).join("\n")}\nLAST LINE`;
  const { agentMemory, prompt } = await fixture(t, { turns: [["user", "Build the memory of the project"], ["assistant", "Started."], ["user", "Show the table"], ["assistant", table]] });
  await agentMemory.setWork(id, { doing: "phase 1", next: "phase 2" });
  const { prompt: text, history } = await prompt();
  assert.equal(history, true);
  for (const expected of [table, "Build the memory of the project", "Doing: phase 1", "NOY-1 Write the docs", 'you ARE "Atlas"']) assert.ok(text.includes(expected), expected);
  assert.doesNotMatch(text, /Not ours/);
});

test("a long conversation stays in the budget, keeps its first request, and the rest can be read back", async (t) => {
  const turns = [["user", "FIRST GOAL of the work"], ...Array.from({ length: 600 }, (_, index) => [index % 2 ? "user" : "assistant", `message ${index} ${"detail ".repeat(80)}`])];
  const { agentMemory, prompt } = await fixture(t, { turns });
  const { prompt: text } = await prompt();
  assert.ok(text.length <= memoryBudgets("balanced").handover * 4, `${text.length} characters`);
  assert.match(text, /FIRST GOAL of the work/);
  const omitted = /Left out\n\d+ older messages?: ([a-f0-9]{6}\.\d+)/.exec(text)?.[1];
  assert.match((await agentMemory.recall(id, omitted)).text, /message \d+ detail/);
});

test("secrets of the conversation are not carried, and a remote receiver is given no command to run here", async (t) => {
  const { prompt } = await fixture(t, { turns: [["user", "Use password: hunter2hunter2 to connect"], ["assistant", "word ".repeat(9000)]], level: "saver" });
  const { prompt: text } = await prompt({ isRemote: true });
  assert.doesNotMatch(text, /hunter2/);
  assert.doesNotMatch(text, /noyau-agent\.mjs/);
});

test("the recap asked from the old engine comes with the conversation, not instead of it", async (t) => {
  const { prompt } = await fixture(t, { turns: [["user", "Fix the login"], ["assistant", "Fixed."]] });
  const { prompt: text } = await prompt({ summary: "The login needed a new token." });
  assert.match(text, /The login needed a new token/);
  assert.match(text, /Fix the login/);
});

test("the setting that brings the old context back uses the old prompt", async (t) => {
  const { prompt } = await fixture(t, { turns: [["user", "Fix the login"]], env: true });
  assert.match((await prompt()).prompt, /^Old prompt\./);
});
