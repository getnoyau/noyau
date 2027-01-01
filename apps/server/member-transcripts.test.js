// SPDX-License-Identifier: AGPL-3.0-only
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { HandoverService } from "./handover.js";
import { createMemberRoot } from "./member-transcripts.js";
import { UsageService } from "./usage.js";

const CWD = "/example/project";
const FOLDER = "-example-project";
const THREAD = "01a2a336-df2e-74a3-b507-593b2f7377a7";
const CLAUDE_SESSION = "2cfd71c9-1268-4f7d-b103-8649690e4444";
const ACCOUNT = "claude-0123456789abcdef01234567";
const DAY = "2026/12/23";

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
