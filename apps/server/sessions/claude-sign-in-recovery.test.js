// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { saveToken } from "../claude-long-token.js";
import { createClaudeSignInRecovery } from "./claude-sign-in-recovery.js";

const ACCOUNT = "claude-0123456789abcdef01234567";
const OTHER = "claude-89abcdef0123456701234567";
const TOKEN = `sk-ant-oat01-${"x".repeat(64)}`;
const ON_OLD_SIGN_IN = ["HOME=/h"];
const READY = "∷ Done.\n❯ \n  ⏵⏵ bypass permissions on (shift+tab to cycle)";
const IDLE = "∷ Login expired · Please run /login\n❯ \n  ⏵⏵ bypass permissions on (shift+tab to cycle)";

async function fixture(t, overrides = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "claude-sign-in-recovery-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const id of [ACCOUNT, OTHER]) await fs.mkdir(path.join(root, id));
  const state = { pane: IDLE, busy: null, env: ON_OLD_SIGN_IN, relaunched: [], resumed: [], switched: [], keys: [], clock: 0, entries: { agent: { assistant: "claude", profileId: "alex", claudeAccountId: ACCOUNT, agentSessionId: "thread" } } };
  const recovery = createClaudeSignInRecovery({
    bestClaudeAccount: () => null,
    busy: async () => state.busy,
    canUseSubscription: (profileId, key) => !(profileId === "sam" && key.endsWith(OTHER)),
    claudeAccounts: { configFor: (id) => path.join(root, id), list: () => [{ id: ACCOUNT, enabled: true }, { id: OTHER, enabled: true }] },
    liveEnv: async () => state.env,
    now: () => state.clock,
    // The server's own rule: a member (here sam) without an instance account signs in alone.
    personalClaude: (profileId, metadata) => profileId !== "alex" && !metadata?.claudeAccountId,
    primaryProfileId: "alex",
    relaunchAgent: async (id) => { state.relaunched.push(id); },
    resume: (id) => { state.resumed.push(id); },
    store: { get: (id) => state.entries[id] },
    switchAccount: async (id, target) => { state.switched.push([id, target]); },
    tmux: { captureVisible: async () => state.pane, sendKeys: async (_id, keys) => { state.keys.push(...keys); }, withSubmitLock: (_id, operation) => operation() },
    ...overrides,
  });
  const ordinary = (id, oauth) => fs.writeFile(path.join(root, id, ".credentials.json"), JSON.stringify({ claudeAiOauth: oauth }));
  // The agent's transcript: its last reply, refused by its sign-in or not.
  const transcript = async (at, { isRefused = true, after = [] } = {}) => {
    const file = path.join(root, "thread.jsonl");
    const reply = { type: "assistant", timestamp: new Date(at).toISOString(), ...(isRefused ? { isApiErrorMessage: true, error: "authentication_failed" } : {}), message: { content: [{ type: "text", text: "Login expired · Please run /login" }] } };
    await fs.writeFile(file, [{ type: "user" }, reply, ...after].map((line) => JSON.stringify(line)).join("\n"));
    state.entries.agent.transcriptPath = file;
  };
  return { root, state, recovery, ordinary, transcript };
}

test("a working agent, an open question or a background command is never cut: the relaunch waits", async (t) => {
  const { root, state, recovery } = await fixture(t);
  await saveToken(path.join(root, ACCOUNT), TOKEN);
  state.busy = "The agent is working.";
  assert.equal(await recovery.reloadOutdated("agent", state.env), false);
  Object.assign(state, { busy: null, pane: "* Thinking… (12s · esc to interrupt)\n❯ " });
  assert.equal(await recovery.reloadOutdated("agent", state.env), false);
  state.pane = `${READY} · 1 shell · ↓ to manage`;
  assert.equal(await recovery.reloadOutdated("agent", state.env), false);
  state.pane = READY;
  state.entries.agent.agentSessionId = null;
  assert.equal(await recovery.reloadOutdated("agent", state.env), false, "no conversation to resume: it would be lost");
  assert.deepEqual(state.relaunched, []);
  state.entries.agent.agentSessionId = "thread";
  assert.equal(await recovery.reloadOutdated("agent", state.env), true);
  assert.deepEqual(state.resumed, [], "nothing was refused: the agent is not prompted");
});
