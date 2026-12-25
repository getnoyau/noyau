// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHistoryFolders } from "../agent-history-files.js";
import { SessionReset } from "./session-reset.js";

const THREAD = "01a2a336-df2e-74a3-b507-593b2f7377a7";
const CLAUDE_SESSION = "2cfd71c9-1268-4f7d-b103-8649690e4444";
const ACCOUNT = "claude-0123456789abcdef01234567";
const CWD = "/example/project";
const DAY = path.join("2026", "12", "23");
const ROLLOUT = `rollout-2026-12-23T15-03-32-${THREAD}.jsonl`;
const LOGS = path.join(THREAD, ".system_generated", "logs");

async function setup(t) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "noyau-session-reset-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const at = (...parts) => path.join(dir, ...parts);
  const folders = { owner: at("owner"), accounts: at("owner-accounts"), guest: at("guest"), guestAccounts: at("guest-accounts") };
  for (const folder of Object.values(folders)) await fs.mkdir(folder);
  const historyFolders = createHistoryFolders({
    isSandboxed: (id) => id === "guest",
    memberFolders: () => ({ home: folders.guest, accounts: folders.guestAccounts }),
    claudeAccountsRoot: folders.accounts,
    home: folders.owner,
  });
  const nothing = async () => null;
  // What the engine lookups answer on this machine: the owner's thread, whoever asks.
  const usage = {
    antigravityRoot: path.join(folders.owner, ".gemini", "antigravity-cli"), discoverClaudeTranscript: nothing, discoverCodexThread: nothing, discoverAntigravityConversation: nothing,
    codexFile: async () => path.join(folders.owner, ".codex", "sessions", DAY, ROLLOUT),
  };
  const reset = new SessionReset({ historyFolders, usage });
  const write = async (file, text = "conversation") => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, text); return file; };
  return { folders, write, clear: (entry) => reset.truncateTranscripts(entry, { cwd: CWD }), read: (file) => fs.readFile(file, "utf8") };
}

test("clearing empties the agent's own Claude, Codex and Antigravity files", async (t) => {
  const { folders, write, clear, read } = await setup(t);
  for (const [profileId, home, accounts] of [["guest", folders.guest, folders.guestAccounts], ["admin", folders.owner, folders.accounts]]) {
    const claude = await write(path.join(accounts, ACCOUNT, "projects", "-example-project", `${CLAUDE_SESSION}.jsonl`));
    const codex = await write(path.join(home, ".codex", "sessions", DAY, ROLLOUT));
    const antigravity = await write(path.join(home, ".gemini", "antigravity-cli", "brain", LOGS, "transcript_full.jsonl"));
    await clear({ profileId, claudeAccountId: ACCOUNT, transcriptPath: claude, threadId: THREAD, conversationId: THREAD });
    assert.deepEqual([await read(claude), await read(codex), await read(antigravity)], ["", "", ""], profileId);
  }
});

test("clearing never empties a file outside the agent's own folders", async (t) => {
  const { folders, write, clear, read } = await setup(t);
  const kept = await write(path.join(folders.owner, "notes.txt"), "keep me");
  const ownerThread = await write(path.join(folders.owner, ".codex", "sessions", DAY, ROLLOUT), "keep me");
  const projects = path.join(folders.guestAccounts, ACCOUNT, "projects");
  const linked = path.join(projects, "-example-project", `${CLAUDE_SESSION}.jsonl`);
  await fs.mkdir(path.dirname(linked), { recursive: true });
  await fs.symlink(kept, linked);
  await fs.symlink(folders.owner, path.join(projects, "folder"));
  await write(path.join(folders.owner, `${CLAUDE_SESSION}.jsonl`), "keep me");
  await fs.symlink(path.join(folders.owner, ".codex"), path.join(folders.guest, ".codex"));
  const guest = { profileId: "guest", claudeAccountId: ACCOUNT, threadId: THREAD };
  await clear({ ...guest, transcriptPath: linked });
  await clear({ ...guest, transcriptPath: path.join(projects, "folder", `${CLAUDE_SESSION}.jsonl`) });
  await clear({ ...guest, transcriptPath: ownerThread });
  assert.deepEqual([await read(kept), await read(ownerThread), await read(path.join(folders.owner, `${CLAUDE_SESSION}.jsonl`))], ["keep me", "keep me", "keep me"]);
});

test("an isolated agent only clears its own project's conversations", async (t) => {
  const { folders, write, clear, read } = await setup(t);
  const projects = path.join(folders.accounts, ACCOUNT, "projects");
  const own = await write(path.join(projects, "-example-project", `${CLAUDE_SESSION}.jsonl`));
  const other = await write(path.join(projects, "-example-other", `${CLAUDE_SESSION}.jsonl`), "keep me");
  const shared = await write(path.join(folders.owner, ".codex", "sessions", DAY, ROLLOUT), "keep me");
  const isolated = await write(path.join(folders.owner, ".codex", "sessions", "isolated", "agent-1", DAY, ROLLOUT));
  const agent = { profileId: "admin", agentId: "agent-1", isolated: true, cwd: CWD, claudeAccountId: ACCOUNT, threadId: THREAD };
  await clear({ ...agent, transcriptPath: other });
  await clear({ ...agent, transcriptPath: own });
  assert.deepEqual([await read(own), await read(isolated), await read(other), await read(shared)], ["", "", "keep me", "keep me"]);
});
