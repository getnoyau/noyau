// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { paneAgentState } from "../agent-status.js";
import { readToken } from "../claude-long-token.js";
import { engineSetupPending } from "../engine-setup.js";
import { parsePanePrompt } from "../pane-prompt.js";

const RECOVERY_COOLDOWN_MS = 10 * 60_000;
const MIN_TOKEN_LIFE_MS = 60_000;
// Claude Code's footer while a command runs in the background: relaunching would kill it.
const BACKGROUND_SHELL = /·\s*\d+ shells?\b/;
const TOKEN_ENV = "CLAUDE_CODE_OAUTH_TOKEN=";

/**
 * Brings Claude agents back after their account's sign-in lapsed or was renewed. Claude Code takes its sign-in when it starts:
 * an agent already running keeps the old one until it is relaunched, on the same conversation.
 * resume(id): asks a relaunched agent to take up the message its old sign-in refused.
 * busy(id): why the agent cannot be relaunched now, or null; liveEnv(id): environment of its running Claude process, or null.
 */
export function createClaudeSignInRecovery({
  autoSwitchEnabled = () => true,
  bestClaudeAccount,
  busy,
  canUseSubscription,
  claudeAccounts,
  liveEnv,
  now = Date.now,
  personalClaude,
  primaryProfileId,
  relaunchAgent,
  resume = () => {},
  store,
  switchAccount,
  tmux,
}) {
  const lastRecovery = new Map();
  const recovering = new Set();
  // Sign-in each agent was last relaunched for: one that never takes it is not relaunched in a loop.
  const reloadedFor = new Map();

  const tokenOf = (accountId) => (accountId ? readToken(claudeAccounts.configFor(accountId)).catch(() => null) : null);

  async function signedIn(accountId = null) {
    if (await tokenOf(accountId)) return true;
    const dir = accountId ? claudeAccounts.configFor(accountId) : path.join(os.homedir(), ".claude");
    try {
      const oauth = JSON.parse(await fs.readFile(path.join(dir, ".credentials.json"), "utf8")).claudeAiOauth || {};
      return Boolean(oauth.refreshToken) || Number(oauth.expiresAt || 0) > now() + MIN_TOKEN_LIFE_MS;
    } catch {
      return false;
    }
  }

  async function otherSignedInAccount(excludeId, profileId) {
    const usable = claudeAccounts.list().filter((account) => account.enabled !== false && account.id !== excludeId && canUseSubscription(profileId, `claude:${account.id}`));
    const ids = new Set([bestClaudeAccount({ exclude: excludeId, profileId }), ...usable.map((account) => account.id)].filter(Boolean));
    for (const id of ids) if (await signedIn(id)) return id;
    return null;
  }

  async function switchExpired(id) {
    const entry = store.get(id);
    const accountId = await otherSignedInAccount(entry?.claudeAccountId || null, entry?.profileId || primaryProfileId);
    if (!accountId) return { switched: false };
    await switchAccount(id, accountId);
    return { switched: true, accountId };
  }

  // Never mid-turn, under an open question, between a message and its delivery, or without a conversation to resume.
  async function blocked(id, { keepShells = false } = {}) {
    if (tmux.submitQueues?.has(id) || !store.get(id)?.agentSessionId) return true;
    const pane = await tmux.captureVisible(id).catch(() => "");
    if (keepShells && BACKGROUND_SHELL.test(pane.trimEnd().split("\n").slice(-3).join("\n"))) return true;
    return paneAgentState(pane) === "working" || Boolean(parsePanePrompt(pane)) || Boolean(await busy(id));
  }

  const refusedOnScreen = async (id) => engineSetupPending(await tmux.captureVisible(id).catch(() => ""), "claude")?.step === "expired";
  const relaunch = (id) => tmux.withSubmitLock(id, () => relaunchAgent(id));

  // Whether the running process holds another sign-in than the account's current one; null when it cannot be told.
  function outdated(env, token) {
    if (!env) return null;
    const held = env.find((line) => line.startsWith(TOKEN_ENV))?.slice(TOKEN_ENV.length) || null;
    return held !== (token?.accessToken || null);
  }

  async function once(id, operation) {
    if (recovering.has(id)) return false;
    recovering.add(id);
    try { return await operation(); }
    catch (error) {
      console.warn(`[claude-auth] auto-recovery failed for ${id}: ${error.message}`);
      return false;
    } finally { recovering.delete(id); }
  }

  /** The account was reconnected while this agent ran: relaunched as soon as it is idle, before its next message is refused. */
  async function reloadOutdated(id, env) {
    const accountId = store.get(id)?.claudeAccountId;
    if (!accountId) return false;
    return once(id, async () => {
      const token = await tokenOf(accountId);
      const signIn = `${accountId}:${token?.expiresAt || "ordinary"}`;
      if (!outdated(env, token) || reloadedFor.get(id) === signIn) return false;
      // A refused message outweighs a background command: the agent could not use its result anyway.
      const isRefused = await refusedOnScreen(id);
      if (!await signedIn(accountId) || await blocked(id, { keepShells: !isRefused })) return false;
      reloadedFor.set(id, signIn);
      console.info(`[claude-auth] relaunching ${id} on its account's new sign-in`);
      await relaunch(id);
      if (isRefused) resume(id);
      return true;
    });
  }

  /** The agent's screen says "Login expired": reload its account's sign-in, or move it to another signed-in account. */
  async function recoverExpired(id) {
    const entry = store.get(id);
    if (!entry || personalClaude(entry.profileId, entry) || now() - (lastRecovery.get(id) ?? -Infinity) < RECOVERY_COOLDOWN_MS) return false;
    return once(id, async () => {
      if (await blocked(id)) return false;
      const accountId = entry.claudeAccountId || null;
      if (await signedIn(accountId)) {
        // Already on the long-lived sign-in: the message on screen is older than this process.
        const token = await tokenOf(accountId);
        if (token && outdated(await liveEnv(id), token) === false) return false;
        lastRecovery.set(id, now());
        console.info(`[claude-auth] relaunching ${id} to reload its sign-in`);
        await relaunch(id);
        resume(id);
        return true;
      }
      const profileId = entry.profileId || primaryProfileId;
      const target = autoSwitchEnabled(profileId) ? await otherSignedInAccount(accountId, profileId) : null;
      if (!target) return false;
      lastRecovery.set(id, now());
      console.info(`[claude-auth] moving ${id} to the signed-in account ${target}`);
      await tmux.withSubmitLock(id, () => switchAccount(id, target));
      resume(id);
      return true;
    });
  }

  return { recoverExpired, reloadOutdated, switchExpired };
}
