// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { saveToken } from "../claude-long-token.js";
import { createClaudeAccountSwitchService } from "./claude-account-switch.js";
import { createClaudeSignInRecovery } from "./claude-sign-in-recovery.js";

const ACCOUNT = "claude-0123456789abcdef01234567";
const OTHER = "claude-89abcdef0123456701234567";
const TOKEN = `sk-ant-oat01-${"x".repeat(64)}`;
const ON_OLD_SIGN_IN = ["HOME=/h"];
const ON_TOKEN = ["HOME=/h", `CLAUDE_CODE_OAUTH_TOKEN=${TOKEN}`];
const READY = "∷ Done.\n❯ \n  ⏵⏵ bypass permissions on (shift+tab to cycle)";
const IDLE = "∷ Login expired · Please run /login\n❯ \n  ⏵⏵ bypass permissions on (shift+tab to cycle)";

async function fixture(t, overrides = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "claude-sign-in-recovery-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const id of [ACCOUNT, OTHER]) await fs.mkdir(path.join(root, id));
  const state = { pane: IDLE, busy: null, env: ON_OLD_SIGN_IN, relaunched: [], resumed: [], switched: [], clock: 0, entries: { agent: { assistant: "claude", profileId: "alex", claudeAccountId: ACCOUNT, agentSessionId: "thread" } } };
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
    tmux: { captureVisible: async () => state.pane, withSubmitLock: (_id, operation) => operation() },
    ...overrides,
  });
  const ordinary = (id, oauth) => fs.writeFile(path.join(root, id, ".credentials.json"), JSON.stringify({ claudeAiOauth: oauth }));
  return { root, state, recovery, ordinary };
}

test("an agent started before its account was reconnected is relaunched once on the new sign-in", async (t) => {
  const { root, state, recovery } = await fixture(t);
  assert.equal(await recovery.reloadOutdated("agent", state.env), false, "the account has no new sign-in");
  await saveToken(path.join(root, ACCOUNT), TOKEN);
  assert.equal(await recovery.reloadOutdated("agent", ON_TOKEN), false, "already on it");
  assert.equal(await recovery.reloadOutdated("agent", null), false, "unknown process");
  assert.equal(await recovery.reloadOutdated("agent", state.env), true);
  assert.equal(await recovery.reloadOutdated("agent", state.env), false, "never in a loop");
  assert.deepEqual(state.relaunched, ["agent"]);
});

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

test("a refused message is taken up again with nobody watching, even while a background command runs", async (t) => {
  const { root, state, recovery } = await fixture(t);
  await saveToken(path.join(root, ACCOUNT), TOKEN);
  state.pane = "∷ Login expired · Please run /login\n──────\n❯ Once fixed, send a message\n──────\n  ⏵⏵ bypass permissions on · 1 shell · ↓ to man…";
  assert.equal(await recovery.reloadOutdated("agent", state.env), true);
  assert.equal(await recovery.reloadOutdated("agent", state.env), false);
  assert.deepEqual([state.relaunched, state.resumed], [["agent"], ["agent"]]);
});

test("\"Login expired\" on screen: the agent is relaunched when its account is signed in again", async (t) => {
  const { state, recovery, ordinary } = await fixture(t);
  await ordinary(ACCOUNT, { accessToken: "", refreshToken: "", expiresAt: 0 });
  assert.equal(await recovery.recoverExpired("agent"), false, "nobody signed in yet");
  await ordinary(ACCOUNT, { accessToken: "a", refreshToken: "r", expiresAt: 1 });
  assert.equal(await recovery.recoverExpired("agent"), true);
  assert.equal(await recovery.recoverExpired("agent"), false, "not again before the cooldown");
  state.clock += 11 * 60_000;
  assert.equal(await recovery.recoverExpired("agent"), true);
  assert.deepEqual(state.relaunched, ["agent", "agent"]);
  assert.deepEqual(state.resumed, ["agent", "agent"]);
});

test("an old \"Login expired\" above a process already on the current sign-in relaunches nothing", async (t) => {
  const { root, state, recovery } = await fixture(t);
  await saveToken(path.join(root, ACCOUNT), TOKEN);
  state.env = ON_TOKEN;
  assert.equal(await recovery.recoverExpired("agent"), false);
  assert.deepEqual(state.relaunched, []);
});

test("an expired account is left for another one its owner may use, unless automatic switching is off", async (t) => {
  const { state, recovery, ordinary } = await fixture(t);
  await ordinary(OTHER, { accessToken: "a", refreshToken: "r" });
  state.entries.shared = { assistant: "claude", profileId: "sam", claudeAccountId: ACCOUNT, agentSessionId: "thread" };
  assert.equal(await recovery.recoverExpired("shared"), false, "never onto an account that is not shared with them");
  assert.deepEqual(await recovery.switchExpired("shared"), { switched: false });
  assert.equal(await recovery.recoverExpired("agent"), true);
  assert.deepEqual(state.switched, [["agent", OTHER]]);

  const off = await fixture(t, { autoSwitchEnabled: () => false });
  await off.ordinary(OTHER, { accessToken: "a", refreshToken: "r" });
  assert.equal(await off.recovery.recoverExpired("agent"), false);
  assert.deepEqual(await off.recovery.switchExpired("agent"), { switched: true, accountId: OTHER }, "the button still works");
});

test("the account check hands each running agent's environment to the sign-in check", { skip: process.platform === "win32" }, async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "claude-live-env-"));
  const child = spawn(process.execPath, ["-e", "console.log('ready');setInterval(() => {}, 1000)", "claude"], { env: { PROBE: "1" }, stdio: ["ignore", "pipe", "ignore"] });
  t.after(async () => { child.kill(); await fs.rm(root, { recursive: true, force: true }); });
  await new Promise((resolve) => { child.stdout.once("data", resolve); });
  const seen = [];
  const entries = { agent: { assistant: "claude", claudeAccountId: null, agentState: "working" } };
  const service = createClaudeAccountSwitchService({
    claudeAccounts: { directory: (id) => path.join(root, id) }, inputGate: { busy: () => false }, migrations: new Map(), primaryProfileId: "alex",
    reloadOutdatedSignIn: async (id, env) => { seen.push([id, env.includes("PROBE=1")]); },
    store: { all: () => entries, get: (id) => entries[id] }, subscriptions: {}, terminalClients: new Map(),
    tmux: { run: async () => ({ stdout: String(child.pid) }) }, usage: { processTree: async () => [child.pid] },
  });
  await service.reconcileClaudeAccounts();
  assert.deepEqual(seen, [["agent", true]]);
});
