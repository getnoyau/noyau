// SPDX-License-Identifier: AGPL-3.0-only
// Real isolated server: the conversation of a sandboxed member's agents comes from where their engine writes.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { bwrapAvailable } from "./sandbox.js";
import { ATLAS, hasTmux, startServer } from "./test-support/real-server.js";

const THREAD = "01a2a336-df2e-74a3-b507-593b2f7377a7";
const CLAUDE_SESSION = "2cfd71c9-1268-4f7d-b103-8649690e4444";
const ACCOUNT = "claude-0123456789abcdef01234567";

test("a member's Claude and Codex agents show their replies", { skip: (!hasTmux && "tmux missing") || (!bwrapAvailable() && "bwrap unavailable"), timeout: 180_000 }, async (t) => {
  const { sam, alex } = await startServer(t, {
    async prepare({ dir, data }) {
      const claude = path.join(data, "sandbox-accounts", "sam", ACCOUNT, "projects", dir.replace(/[^a-zA-Z0-9]/g, "-"), `${CLAUDE_SESSION}.jsonl`);
      const codex = path.join(data, "sandbox-homes", "sam", ".codex", "sessions", "2026", "12", "23", `rollout-2026-12-23T15-03-32-${THREAD}.jsonl`);
      const at = "2026-12-23T14:10:54.000Z";
      for (const [file, entry] of [
        [claude, { type: "assistant", timestamp: at, message: { role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text: "Claude reply" }] } }],
        [codex, { type: "response_item", timestamp: at, payload: { type: "message", role: "assistant", phase: "final_answer", content: [{ type: "output_text", text: "Codex reply" }] } }],
      ]) {
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, `${JSON.stringify(entry)}\n`);
      }
      await fs.writeFile(path.join(data, "claude-accounts.json"), JSON.stringify({ [ACCOUNT]: { name: "Shared" } }));
      const file = path.join(data, "sessions.json");
      const sessions = JSON.parse(await fs.readFile(file, "utf8"));
      const common = { profileId: "sam", projectId: ATLAS, shared: true, cwd: dir };
      sessions["sam-claude"] = { ...common, name: "Sam Claude", assistant: "claude", claudeAccountId: ACCOUNT, agentSessionId: CLAUDE_SESSION, transcriptPath: claude };
      sessions["sam-codex"] = { ...common, name: "Sam Codex", assistant: "codex", threadId: THREAD };
      await fs.writeFile(file, JSON.stringify(sessions));
    },
  });
  for (const [who, client] of [["member", sam], ["owner", alex]]) for (const [id, text] of [["sam-claude", "Claude reply"], ["sam-codex", "Codex reply"]]) {
    const { status, data } = await client("GET", `/api/sessions/${id}/conversation?limit=20`);
    assert.equal(status, 200, `${who} ${id}: ${JSON.stringify(data)}`);
    assert.deepEqual(data.messages.map((message) => message.text), [text], `${who} ${id}`);
  }
});
