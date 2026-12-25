// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { agentTranscriptFile, readAgentConversation } from "./agent-conversation.js";
import { HandoverService } from "./handover.js";
import { createMemberRoot } from "./member-transcripts.js";
import { TmuxController } from "./tmux.js";
import { UsageService } from "./usage.js";

const CWD = "/example/project";
const FOLDER = "-example-project";
const THREAD = "01a2a336-df2e-74a3-b507-593b2f7377a7";
const CLAUDE_SESSION = "2cfd71c9-1268-4f7d-b103-8649690e4444";
const ACCOUNT = "claude-0123456789abcdef01234567";
const DAY = "2026/12/23";

const claudeReply = (text) => `${JSON.stringify({ type: "assistant", timestamp: "2026-12-24T20:40:50.000Z", message: { role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text }] } })}\n`;
const codexReply = (text) => `${JSON.stringify({ type: "response_item", timestamp: "2026-12-23T14:10:54.000Z", payload: { type: "message", role: "assistant", phase: "final_answer", content: [{ type: "output_text", text }] } })}\n`;

async function write(file, text) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
  return file;
}

async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "noyau-member-transcripts-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const owner = path.join(dir, "owner");
  const home = path.join(dir, "homes", "guest");
  const accounts = path.join(dir, "accounts", "guest");
  await fs.mkdir(home, { recursive: true });
  const memberRoot = createMemberRoot({ applies: (id) => id === "guest", homeFor: () => home, accountsFor: () => accounts });
  const roots = {
    codexRoot: path.join(owner, ".codex", "sessions"),
    claudeRoot: path.join(owner, ".claude", "projects"),
    claudeRootForAccount: (id) => path.join(owner, "accounts", id, "projects"),
    antigravityRoot: path.join(owner, "antigravity"),
    memberRoot,
  };
  return { dir, owner, home, accounts, memberRoot, handover: new HandoverService(roots), usage: new UsageService(roots) };
}

test("a sandboxed member's Claude conversation is read from its private account copy", async (t) => {
  const { owner, accounts, handover, usage } = await setup(t);
  const stale = await write(path.join(owner, "accounts", ACCOUNT, "projects", FOLDER, `${CLAUDE_SESSION}.jsonl`), claudeReply("old copy"));
  const real = await write(path.join(accounts, ACCOUNT, "projects", FOLDER, `${CLAUDE_SESSION}.jsonl`), claudeReply("latest reply"));
  const member = { assistant: "claude", profileId: "guest", claudeAccountId: ACCOUNT, agentSessionId: CLAUDE_SESSION, transcriptPath: real, cwd: CWD };
  const view = await readAgentConversation(member, { handover, agentMap: {} });
  assert.deepEqual(view.messages.map((message) => message.text), ["latest reply"]);
  assert.equal((await handover.messages(member)).at(-1).text, "latest reply");
  assert.equal(await usage.discoverClaudeTranscript(CWD, CLAUDE_SESSION, ACCOUNT, "guest"), real);
  assert.equal(await agentTranscriptFile({ ...member, profileId: "admin", transcriptPath: stale }, handover), stale);
});

test("a sandboxed member's Codex conversation is read from its own home, then resumed", async (t) => {
  const { owner, home, memberRoot, handover, usage } = await setup(t);
  const name = `rollout-2026-12-23T15-03-32-${THREAD}.jsonl`;
  const file = await write(path.join(home, ".codex", "sessions", DAY, name), codexReply("The archive is ready"));
  const member = { assistant: "codex", profileId: "guest", threadId: THREAD, cwd: CWD };
  const view = await readAgentConversation(member, { handover, agentMap: {} });
  assert.deepEqual(view.messages.map((message) => message.text), ["The archive is ready"]);
  assert.equal(await usage.codexFile(THREAD, member), file);
  assert.equal(await handover.codexFile({ ...member, profileId: "admin", strict: true }), null);
  const tmux = new TmuxController({ store: { get: () => null }, workspaceRoot: owner, codexSessionsRoot: path.join(owner, ".codex", "sessions") });
  tmux.memberRoot = memberRoot;
  assert.equal(await tmux.codexThreadResumable(THREAD, member), true);
  assert.equal(await tmux.codexThreadResumable(THREAD, { profileId: "admin" }), false);
});

test("a member never reads the owner's threads, by id or through a planted link", async (t) => {
  const { owner, home, accounts, handover, usage } = await setup(t);
  const name = `rollout-2026-12-23T15-03-32-${THREAD}.jsonl`;
  const secret = await write(path.join(owner, ".codex", "sessions", DAY, name), codexReply("owner secret"));
  const member = { profileId: "guest", threadId: THREAD, agentSessionId: CLAUDE_SESSION, cwd: CWD };
  assert.equal(await handover.codexFile(member), null);
  await fs.mkdir(path.join(home, ".codex", "sessions", DAY), { recursive: true });
  await fs.symlink(secret, path.join(home, ".codex", "sessions", DAY, name));
  assert.equal(await handover.codexFile(member), null);
  assert.equal(await usage.codexFile(THREAD, member), null);
  await fs.rm(path.join(home, ".codex"), { recursive: true });
  await fs.symlink(path.join(owner, ".codex"), path.join(home, ".codex"));
  assert.equal(await handover.codexFile(member), null);
  await fs.mkdir(path.join(accounts, ACCOUNT, "projects", FOLDER), { recursive: true });
  await fs.symlink(secret, path.join(accounts, ACCOUNT, "projects", FOLDER, `${CLAUDE_SESSION}.jsonl`));
  assert.equal(await handover.claudeFile({ ...member, claudeAccountId: ACCOUNT }), null);
});

test("a thread recorded after its first lookup is found", async (t) => {
  const { owner, usage } = await setup(t);
  await fs.mkdir(path.join(owner, ".codex", "sessions"), { recursive: true });
  assert.equal(await usage.codexFile(THREAD), null);
  const file = await write(path.join(owner, ".codex", "sessions", DAY, `rollout-2026-12-23T15-03-32-${THREAD}.jsonl`), "");
  assert.equal(await usage.codexFile(THREAD), file);
});

test("recent Claude Code records and very long lines do not hide the replies", async (t) => {
  const { owner, handover } = await setup(t);
  const line = (entry) => `${JSON.stringify(entry)}\n`;
  const blob = (bytes) => line({ type: "api-request-blob", hash: "h", message: { role: "user", content: [{ type: "text", text: "x".repeat(bytes) }] } });
  const file = await write(path.join(owner, ".claude", "projects", FOLDER, `${CLAUDE_SESSION}.jsonl`), [
    line({ type: "user", heldToWeb: true, timestamp: "2026-12-24T20:39:00.000Z", message: { role: "user", content: "Audit the accounts" } }),
    blob(937 * 1024), blob(3 * 1024 * 1024),
    ...["api-request-shape", "call-started", "atis-latch", "isolation-latch", "cost-state"].map((type) => line({ type, sessionId: CLAUDE_SESSION })),
    claudeReply("Here is the audit"),
    blob(937 * 1024),
  ].join(""));
  const agent = { assistant: "claude", agentSessionId: CLAUDE_SESSION, cwd: CWD };
  const texts = async () => (await readAgentConversation(agent, { handover, agentMap: {} })).messages.map((message) => message.text);
  assert.deepEqual(await texts(), ["Audit the accounts", "Here is the audit"]);
  await fs.appendFile(file, blob(3 * 1024 * 1024) + claudeReply("And the plan"));
  assert.deepEqual(await texts(), ["Audit the accounts", "Here is the audit", "And the plan"]);
});
