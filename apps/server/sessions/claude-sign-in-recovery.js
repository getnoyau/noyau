// SPDX-License-Identifier: AGPL-3.0-only
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { paneAgentState } from "../agent-status.js";
import { readToken } from "../claude-long-token.js";
import { engineSetupPending } from "../engine-setup.js";
import { parsePanePrompt } from "../pane-prompt.js";
import { readTail } from "../platform/file-range.js";

const RECOVERY_COOLDOWN_MS = 10 * 60_000;
const MIN_TOKEN_LIFE_MS = 60_000;
// Claude Code's footer while a command runs in the background: relaunching would kill it.
const BACKGROUND_SHELL = /·\s*\d+ shells?\b/;
const TRANSCRIPT_TAIL_BYTES = 512 * 1024;
const TOKEN_ENV = "CLAUDE_CODE_OAUTH_TOKEN=";

/**
 * When the agent's last reply is a refusal by its sign-in: its time in ms. null: the last reply is something else;
 * undefined: no transcript to tell. The screen alone may quote the same words.
 * @param {string | undefined} transcriptPath
 */
export async function lastRefusal(transcriptPath) {
  const text = transcriptPath ? await readTail(transcriptPath, TRANSCRIPT_TAIL_BYTES).catch(() => null) : null;
  if (text === null) return undefined;
  for (const line of text.split("\n").reverse()) {
    if (!line.includes('"assistant"')) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (entry.type !== "assistant" || entry.isSidechain) continue;
    return entry.isApiErrorMessage && entry.error === "authentication_failed" ? Date.parse(entry.timestamp) || 0 : null;
  }
  return null;
}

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
  // Refused message each agent was last asked to take up.
  const takenUp = new Map();

  const tokenOf = (accountId) => (accountId ? readToken(claudeAccounts.configFor(accountId)).catch(() => null) : null);

  // Names the account's current sign-in: changes when it is renewed. null when it is signed out.
  async function currentSignIn(accountId = null) {
    const token = await tokenOf(accountId);
    if (token) return `${accountId}:token:${token.expiresAt}`;
    const dir = accountId ? claudeAccounts.configFor(accountId) : path.join(os.homedir(), ".claude");
    try {
      const oauth = JSON.parse(await fs.readFile(path.join(dir, ".credentials.json"), "utf8")).claudeAiOauth || {};
      const isValid = Boolean(oauth.refreshToken) || Number(oauth.expiresAt || 0) > now() + MIN_TOKEN_LIFE_MS;
      return isValid ? `${accountId}:ordinary:${oauth.expiresAt}` : null;
    } catch {
      return null;
    }
  }
  const signedIn = async (accountId = null) => Boolean(await currentSignIn(accountId));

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
  // A sign-in menu over a refused message hides no question and no work.
  async function blocked(id, { keepShells = false, isRefused = false } = {}) {
    if (tmux.submitQueues?.has(id) || !store.get(id)?.agentSessionId) return true;
    const pane = await tmux.captureVisible(id).catch(() => "");
    if (keepShells && BACKGROUND_SHELL.test(pane.trimEnd().split("\n").slice(-3).join("\n"))) return true;
    if (!(isRefused && isMenu(signInScreen(pane))) && (paneAgentState(pane) === "working" || parsePanePrompt(pane))) return true;
    return Boolean(await busy(id));
  }

  const signInScreen = (pane) => engineSetupPending(pane, "claude");
  const isMenu = (setup) => Boolean(setup?.refused) && setup?.step !== "expired";
  const relaunch = (id) => tmux.withSubmitLock(id, () => relaunchAgent(id));

  // The message this agent's sign-in refused and that nothing followed: { at, screen }, or null. `at` is undefined without a transcript.
  async function refusedMessage(id) {
    const pane = await tmux.captureVisible(id).catch(() => "");
    if (!pane.trim()) return null;
    const screen = signInScreen(pane);
    const at = await lastRefusal(store.get(id)?.transcriptPath);
    if (at === null || (at === undefined && !screen?.refused)) return null;
    return { at, screen };
  }

  function takeUp(id, refused) {
    if (refused.at !== undefined) {
      if (takenUp.get(id) === refused.at) return;
      takenUp.set(id, refused.at);
    }
    resume(id);
  }

  // Started again since the refusal: the message was refused by the process before this one.
  function relaunchedSince(id, at) {
    const { claudeAuthRecoveredAt, restoredAt } = store.get(id) || {};
    return at !== undefined && [claudeAuthRecoveredAt, restoredAt].some((time) => Date.parse(time || "") > at);
  }

  // Whether the running process holds another sign-in than the account's current one; null when it cannot be told.
  function outdated(env, token) {
    if (!env) return null;
    const held = env.find((line) => line.startsWith(TOKEN_ENV))?.slice(TOKEN_ENV.length) || null;
    return held !== (token?.accessToken || null);
  }

  // The long-lived sign-in is in the process's environment; an ordinary one is only known to the process itself.
  async function holdsCurrent(id, accountId) {
    const token = await tokenOf(accountId);
    return Boolean(token) && outdated(await liveEnv(id), token) === false;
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
      const signIn = await currentSignIn(accountId);
      if (!signIn || !outdated(env, await tokenOf(accountId)) || reloadedFor.get(id) === signIn) return false;
      // A refused message outweighs a background command: the agent could not use its result anyway.
      const refused = await refusedMessage(id);
      if (await blocked(id, { keepShells: !refused, isRefused: Boolean(refused) })) return false;
      reloadedFor.set(id, signIn);
      console.info(`[claude-auth] relaunching ${id} on its account's new sign-in`);
      await relaunch(id);
      if (refused) takeUp(id, refused);
      return true;
    });
  }

  /**
   * The agent's last message was refused by an expired sign-in: reload its account's sign-in, or move it to another signed-in
   * account, then take the message up. Asks nobody when that is enough; does nothing when the current sign-in itself is refused.
   * @param {string} id @param {{ maxAgeMs?: number }} [options] maxAgeMs: older refusals are left alone
   */
  async function recoverExpired(id, { maxAgeMs = Infinity } = {}) {
    const entry = store.get(id);
    if (!entry || personalClaude(entry.profileId, entry)) return false;
    return once(id, async () => {
      const refused = await refusedMessage(id);
      if (!refused || (refused.at !== undefined && now() - refused.at > maxAgeMs)) return false;
      const accountId = entry.claudeAccountId || null;
      const signIn = await currentSignIn(accountId);
      const isCurrent = signIn ? await holdsCurrent(id, accountId) : false;
      if (isCurrent && (!relaunchedSince(id, refused.at) || takenUp.get(id) === refused.at)) return false;
      if (await blocked(id, { isRefused: true })) return false;
      if (isCurrent) {
        if (isMenu(refused.screen)) await tmux.sendKeys(id, [{ key: "Escape" }]);
        console.info(`[claude-auth] ${id} is on its account's current sign-in: taking up the refused message`);
        takeUp(id, refused);
        return true;
      }
      if (now() - (lastRecovery.get(id) ?? -Infinity) < RECOVERY_COOLDOWN_MS) return false;
      if (signIn) {
        if (reloadedFor.get(id) === signIn) return false;
        reloadedFor.set(id, signIn);
        lastRecovery.set(id, now());
        console.info(`[claude-auth] relaunching ${id} to reload its sign-in`);
        await relaunch(id);
        takeUp(id, refused);
        return true;
      }
      const profileId = entry.profileId || primaryProfileId;
      const target = autoSwitchEnabled(profileId) ? await otherSignedInAccount(accountId, profileId) : null;
      if (!target) return false;
      lastRecovery.set(id, now());
      console.info(`[claude-auth] moving ${id} to the signed-in account ${target}`);
      await tmux.withSubmitLock(id, () => switchAccount(id, target));
      takeUp(id, refused);
      return true;
    });
  }

  /** The account is signed in and this agent has not been started on that sign-in yet: restarting it is enough, no one has to sign in. */
  async function restartHelps(id) {
    const entry = store.get(id);
    if (!entry || personalClaude(entry.profileId, entry)) return false;
    const accountId = entry.claudeAccountId || null;
    const signIn = await currentSignIn(accountId);
    return Boolean(signIn) && reloadedFor.get(id) !== signIn && !await holdsCurrent(id, accountId);
  }

  /** The "Restart" button: relaunches the agent, and takes up the refused message when its account is signed in. */
  async function restart(id) {
    const refused = await refusedMessage(id);
    const entry = store.get(id);
    await relaunch(id);
    if (refused && !personalClaude(entry?.profileId, entry) && await signedIn(entry?.claudeAccountId || null)) takeUp(id, refused);
  }

  return { recoverExpired, reloadOutdated, restart, restartHelps, switchExpired };
}
