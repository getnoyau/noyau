// SPDX-License-Identifier: AGPL-3.0-only
import { resumeWithGoal } from "../agent-goal.js";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { paneAgentState } from "../agent-status.js";
import { ClaudeAccountHandover } from "../claude-account-handover.js";
import { subscriptionKey } from "../../../packages/shared/quota-fallback.js";
import { ClaudeAutoSwitch } from "../claude-auto-switch.js";
import { priorityRank } from "../engine-priority.js";
import { logEvent, swallow } from "../observability.js";
import { parsePanePrompt } from "../pane-prompt.js";
import platform from "../platform/index.js";
import { claudeAccountOfPath } from "./turn-hooks.js";

const SPAWN_VERIFY_DELAY_MS = 1_500;
const SWITCH_COOLDOWN_MS = 90_000;
const MAX_RECONCILE_MOVES_PER_PASS = 2;
const RECONCILE_INTERVAL_MS = 60_000;
const RECONCILE_INITIAL_DELAY_MS = 20_000;
const RESUME_DELAY_MS = 12_000;

const wait = (ms) => new Promise((resolve) => {
  setTimeout(resolve, ms);
});

// A member's agent runs inside wrappers whose arguments name claude too, with another environment.
const isWrapper = (args) => path.basename(args[0] || "") === "bwrap" || args.some((arg) => /(^|[\\/])claude-token-run\.js$/.test(arg));

// Manages in-place Claude account switches, live process reconciliation, and automatic quota failover between Claude accounts.
export function createClaudeAccountSwitchService({
  bestClaudeAccount,
  canUseSubscription = () => true,
  claudeAccountQuotas,
  claudeAccounts,
  claudeAccountsStore,
  inputGate,
  migrations,
  noteQuotaSwitch,
  primaryProfileId,
  relaunchAgent,
  relaunchBlocker,
  recoverRefused = async () => false,
  reloadOutdatedSignIn = async () => false,
  sessionHandover,
  store,
  subagentReader,
  subscriptions,
  terminalClients,
  tmux,
  usage,
}) {
  const claudeAccountSwitching = new Map();

  const claudeAccountHandover = new ClaudeAccountHandover({
    connected: (id) => claudeAccounts.connected(id),
    blocker: async (id) => {
      if (migrations.has(id) || inputGate.busy(id)) return "Une saisie ou une passation est en cours.";
      const metadata = store.get(id);
      if (!metadata) return "Agent not found.";
      if (metadata.transcriptPath && (await subagentReader.list(metadata.transcriptPath)).some((item) => item.running)) {
        return "Un sous-agent travaille encore.";
      }
      return relaunchBlocker(id);
    },
    prepare: ({ session, metadata }) => sessionHandover.prompt({ session, metadata, target: "claude" }),
    spawn: async ({ id, session, metadata, targetAccountId, prompt, extraBlocker }) => {
      if (targetAccountId) {
        await claudeAccounts.assertCompatible(targetAccountId, session.cwd);
        await claudeAccounts.prepare(targetAccountId);
      }
      const blocker = await claudeAccountHandover.blocker(id) || await extraBlocker?.(id);
      if (blocker) throw new Error(blocker);
      const created = await sessionHandover.spawn({
        sessionId: id,
        session,
        metadata,
        target: "claude",
        prompt,
        replace: true,
        claudeAccountId: targetAccountId,
        preSpawn: extraBlocker,
        // The account handover refuses to start without the history.
        carried: "history",
      });
      await wait(SPAWN_VERIFY_DELAY_MS);
      if (!await tmux.exists(id)) {
        await store.set(id, metadata);
        try {
          await tmux.restoreOne(id, metadata);
        } catch {
          throw new Error("The new account did not start and the automatic resume failed; the original history is kept.");
        }
        throw new Error("The new account did not start: the original agent was restarted.");
      }
      return created;
    },
  });

  // In-place account switch: restart on the target account with the same transcript copied over.
  async function switchClaudeAccountInPlace(id, targetAccountId) {
    const entry = store.get(id);
    if (!entry || entry.assistant !== "claude") throw new Error("Only Claude agents can switch accounts.");
    if (targetAccountId) {
      await claudeAccounts.assertCompatible(targetAccountId, entry.cwd);
      await claudeAccounts.prepare(targetAccountId);
    }
    claudeAccountSwitching.set(id, Date.now());
    try {
      await tmux.moveClaudeAccount(id, entry, targetAccountId);
      return await relaunchAgent(id);
    } finally {
      claudeAccountSwitching.set(id, Date.now());
    }
  }

  // Environment of the agent's running Claude process, or null when there is none or it cannot be read. It may hold a sign-in: never log it.
  async function liveClaudeEnv(id) {
    const output = await tmux.run(["display-message", "-p", "-t", `=${id}:0.0`, "#{pane_pid}"]).catch(() => ({ stdout: "" }));
    const panePid = Number(output.stdout.trim());
    if (!panePid) return null;
    for (const pid of await usage.processTree(panePid).catch(() => [])) {
      const args = await platform.processArgs(pid).catch(() => []);
      if (!args.some((arg) => /(^|\/)claude$/.test(arg)) || args.includes("--chrome-native-host") || isWrapper(args)) continue;
      const env = await platform.processEnv(pid).catch(() => null);
      if (env) return env;
    }
    return null;
  }

  // The actual account of that process, from its CLAUDE_CONFIG_DIR; undefined when unknown.
  function accountOfEnv(env) {
    if (!env) return undefined;
    const dir = env.find((line) => line.startsWith("CLAUDE_CONFIG_DIR="))?.slice("CLAUDE_CONFIG_DIR=".length);
    return dir ? claudeAccountOfPath(`${dir}/`) : null;
  }

  const memberSandboxed = (entry) => Boolean(entry?.profileId && tmux.sandbox?.applies?.(entry.profileId));

  // Realigns stored account metadata with the actual running Claude process, relaunches the agents still on an old sign-in, and migrates legacy primary sessions when idle.
  async function reconcileClaudeAccounts() {
    for (const [id, entry] of Object.entries(store.all())) {
      if (entry?.assistant !== "claude" || Date.now() - (claudeAccountSwitching.get(id) || 0) < SWITCH_COOLDOWN_MS) continue;
      const env = await liveClaudeEnv(id);
      const live = accountOfEnv(env);
      // Sandboxed member agents run on a per-member credential mirror: their path never names an account.
      if (memberSandboxed(entry) || live === undefined || live === (entry.claudeAccountId || null)) {
        if (!await reloadOutdatedSignIn(id, env)) await recoverRefused(id);
        continue;
      }
      const root = live ? claudeAccounts.directory(live) : path.join(os.homedir(), ".claude");
      const marker = `${path.sep}projects${path.sep}`;
      const at = String(entry.transcriptPath || "").lastIndexOf(marker);
      const candidate = at >= 0 ? path.join(root, entry.transcriptPath.slice(at + 1)) : null;
      const transcriptPath = candidate && await fs.stat(candidate).then(() => true, () => false)
        ? candidate
        : entry.transcriptPath;
      if (entry.claudeAccountId !== live) {
        console.log(`[claude accounts] ${entry.name || id} runs on ${live || "the primary profile"}: record realigned`);
      }
      await store.set(id, { ...store.get(id), claudeAccountId: live, transcriptPath });
    }

    // Legacy agents still on the hidden default profile: move at most two per pass when completely idle.
    let moved = 0;
    for (const [id, entry] of Object.entries(store.all())) {
      if (moved >= MAX_RECONCILE_MOVES_PER_PASS) break;
      if (entry?.assistant !== "claude" || entry.claudeAccountId || memberSandboxed(entry)) continue;
      if (Date.now() - (claudeAccountSwitching.get(id) || 0) < SWITCH_COOLDOWN_MS) continue;
      if (accountOfEnv(await liveClaudeEnv(id)) !== null) continue;
      if (inputGate.busy(id) || tmux.submitQueues?.has(id) || entry.agentState === "working") continue;
      const pane = await tmux.captureVisible(id);
      if (paneAgentState(pane) === "working" || parsePanePrompt(pane)) continue;
      const accounts = claudeAccountQuotas.snapshot();
      const primary = accounts.find((account) => account.id === "primary");
      const profileId = entry.profileId || primaryProfileId;
      const sameIdentity = primary?.identity
        ? accounts.find((account) => account.id !== "primary" && account.connected && account.identity === primary.identity && canUseSubscription(profileId, `claude:${account.id}`))?.id
        : null;
      const target = sameIdentity || bestClaudeAccount({ profileId });
      if (!target) return;
      moved += 1;
      console.log(`[claude accounts] ${entry.name || id} moves from the primary profile to ${target}`);
      await switchClaudeAccountInPlace(id, target).catch((error) => console.warn(`[comptes Claude] ${entry.name || id}: ${error.message}`));
    }
  }

  const inPlaceClaudeSwitch = {
    switch: async ({ id, targetAccountId, extraBlocker, resume = false }) => {
      const blocked = await extraBlocker?.(id);
      if (blocked) throw new Error(blocked);
      const from = store.get(id)?.claudeAccountId || null;
      const result = await switchClaudeAccountInPlace(id, targetAccountId);
      await noteQuotaSwitch(id, {
        kind: "account",
        engine: "claude",
        from,
        to: targetAccountId,
        fromName: (from && claudeAccountsStore.get(from)?.name) || null,
        toName: claudeAccountsStore.get(targetAccountId)?.name || null,
      });
      // Cut off mid-task by a quota limit: prompt the agent to resume on the new account.
      if (resume) {
        const timer = setTimeout(async () => {
          if (tmux.isHeld?.(id)) return;
          const latest = store.get(id);
          try {
            for (const message of resumeWithGoal(latest?.assistant, "Noyau: the quota limit was reached and you were automatically moved to another Claude account. Resume the interrupted task where you left off.", latest?.goal)) await tmux.submit(id, message);
          } catch (error) { logEvent("warn", "claude_switch_resume_failed", { sessionId: id, message: error.message }); }
        }, RESUME_DELAY_MS);
        timer.unref?.();
      }
      return result;
    },
  };

  const claudeAutoSwitch = new ClaudeAutoSwitch({
    registry: claudeAccountQuotas,
    listSessions: () => tmux.list(),
    metadata: (id) => store.get(id),
    primaryProfileId,
    hasClients: (id) => Boolean(terminalClients.get(id)?.size),
    hasPending: (id, { locked = false } = {}) => Boolean(inputGate.busy(id) || (!locked && tmux.submitQueues?.has(id))),
    paneLimited: async (id) => paneAgentState(await tmux.captureVisible(id)) === "limited",
    blocker: async (id, { limited = false } = {}) => {
      const pane = await tmux.captureVisible(id);
      if (!pane.trim() || paneAgentState(pane) !== (limited ? "limited" : "available")) {
        return "Agent idle state not confirmed.";
      }
      const transcript = store.get(id)?.transcriptPath;
      if (!transcript) return "Subagents cannot be verified.";
      try {
        await fs.access(transcript);
        const directory = path.join(transcript.replace(/\.jsonl$/, ""), "subagents");
        const entries = await fs.readdir(directory).catch((error) => {
          if (error.code === "ENOENT") return [];
          throw error;
        });
        for (const name of entries.filter((item) => item.endsWith(".jsonl"))) {
          await fs.access(path.join(directory, name));
        }
      } catch {
        return "Subagents cannot be verified.";
      }
      return claudeAccountHandover.blocker(id);
    },
    withLock: (id, operation) => {
      let ownTail;
      const result = tmux.withSubmitLock(id, () => operation(() => tmux.submitQueues?.get(id) !== ownTail));
      ownTail = tmux.submitQueues?.get(id);
      return result;
    },
    handover: inPlaceClaudeSwitch,
    enabled: (profileId = primaryProfileId) => subscriptions.mode(profileId) !== "off",
    canUse: canUseSubscription,
    rank: (profileId) => { const rank = priorityRank(subscriptions.priority(profileId)); return rank ? (account) => rank(subscriptionKey("claude", account.id === "primary" ? null : account.id)) : null; },
  });

  let reconcileInterval = null;
  let reconcileTimeout = null;

  function start() {
    reconcileInterval = setInterval(() => {
      reconcileClaudeAccounts().catch((error) => console.warn(`[comptes Claude] recalage: ${error.message}`));
    }, RECONCILE_INTERVAL_MS);
    reconcileInterval.unref();
    reconcileTimeout = setTimeout(() => {
      reconcileClaudeAccounts().catch(swallow("claude-accounts.reconcile"));
    }, RECONCILE_INITIAL_DELAY_MS);
    reconcileTimeout.unref();
    claudeAutoSwitch.start();
  }

  function stop() {
    clearInterval(reconcileInterval);
    clearTimeout(reconcileTimeout);
  }

  return {
    claudeAccountHandover,
    claudeAccountSwitching,
    liveClaudeEnv,
    reconcileClaudeAccounts,
    start,
    stop,
    switchClaudeAccountInPlace,
  };
}
