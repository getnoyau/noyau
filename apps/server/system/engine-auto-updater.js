// SPDX-License-Identifier: AGPL-3.0-only
import { agentStatus } from "../agent-status.js";
import { AgentsMdRefresher } from "../agents-md-refresh.js";
import { missionActive } from "../autonomy.js";
import { engineOf } from "../agent-restrictions.js";
import { logEvent } from "../observability.js";
import { parsePanePrompt } from "../pane-prompt.js";

const ENGINE_INSTALL_RETRY_MS = 60 * 60_000;
const ENGINE_RESTART_COOLDOWN_MS = 10 * 60_000;
const ENGINE_IDLE_BEFORE_RESTART_MS = 2 * 60_000;
const ENGINE_AUTO_UPDATE_POLL_MS = 60_000;
const AGENTS_MD_INITIAL_DELAY_MS = 15 * 60_000;
const AGENTS_MD_REFRESH_INTERVAL_MS = 6 * 60 * 60_000;

// Automatic engine updates: install when no agent on that engine is working,
// then restart one outdated agent at a time once it has been idle for 2 minutes.
export function startEngineMaintenance({
  agentCommunication,
  claudeAccountHandover,
  engineUpdates,
  featureStore,
  outdatedAgents,
  promptWatcher,
  relaunchAgent,
  store,
  tmux,
}) {
  const engineAutoRestarts = new Map();
  const engineIdleSince = new Map();
  const engineInstallFailures = new Map();

  async function liveAgentState(id) {
    const metadata = store.get(id);
    const pane = await tmux.capture(id).catch(() => "");
    if (parsePanePrompt(pane) || promptWatcher.isWaiting(id)) return "waiting";
    return agentStatus(metadata, metadata, false, Date.now(), pane).state;
  }

  function isEngineIdleFor(id, state, now, durationMs) {
    if (state === "working" || state === "waiting") {
      engineIdleSince.delete(id);
      return false;
    }
    if (!engineIdleSince.has(id)) engineIdleSince.set(id, now);
    return now - engineIdleSince.get(id) >= durationMs;
  }

  function pruneStaleSessions(liveIds) {
    for (const id of engineIdleSince.keys()) {
      if (!liveIds.has(id)) engineIdleSince.delete(id);
    }
    for (const id of engineAutoRestarts.keys()) {
      if (!liveIds.has(id)) engineAutoRestarts.delete(id);
    }
  }

  async function runAutoEngineUpdates() {
    if (process.env.NOYAU_AUTO_ENGINE_UPDATE === "0") return;
    const now = Date.now();
    const allSessions = await tmux.list();
    pruneStaleSessions(new Set(allSessions.map((session) => session.id)));

    for (const view of engineUpdates.list()) {
      const engine = view.engine;
      const sessions = allSessions.filter((session) => engineOf(session.assistant) === engine && store.get(session.id));
      if (view.available && !view.updating && now - (engineInstallFailures.get(engine) || 0) > ENGINE_INSTALL_RETRY_MS) {
        const states = await Promise.all(sessions.map((session) => liveAgentState(session.id)));
        if (!states.some((state) => state === "working")) {
          const result = await engineUpdates.install(engine).catch((error) => ({ error: error.message }));
          if (result?.error) {
            engineInstallFailures.set(engine, now);
            console.warn(`[moteurs] ${result.error}`);
            logEvent("warn", "engine_update_failed", { engine, message: result.error });
          } else console.log(`[moteurs] ${engine} mis a jour automatiquement`);
        }
      }
      for (const session of await outdatedAgents(engine)) {
        const metadata = store.get(session.id);
        if (!metadata || metadata.hibernatedAt) continue;
        if (now - (engineAutoRestarts.get(session.id) || 0) < ENGINE_RESTART_COOLDOWN_MS) continue;
        // The stored hook state is missing or stale for engines without completion hooks (Codex): use the live pane state.
        if (!isEngineIdleFor(session.id, await liveAgentState(session.id), now, ENGINE_IDLE_BEFORE_RESTART_MS)) continue;
        if (metadata.autonomy?.enabled && missionActive(metadata.autonomy) && !metadata.autonomy.paused) continue;
        if (tmux.submitQueues?.has(session.id)) continue;
        if (await claudeAccountHandover.blocker(session.id).catch(() => "erreur")) continue;
        // A restart onto a CLI that no longer starts would end the agent.
        if (!await engineUpdates.works(engine)) break;
        engineAutoRestarts.set(session.id, now);
        await relaunchAgent(session.id);
        logEvent("info", "agent_engine_restarted", { sessionId: session.id });
        break;
      }
    }
  }

  const updateTimer = setInterval(() => {
    runAutoEngineUpdates().catch((error) => console.warn(`[moteurs] auto: ${error.message}`));
  }, ENGINE_AUTO_UPDATE_POLL_MS);
  updateTimer.unref();

  const agentsMdRefresher = new AgentsMdRefresher({
    list: () => tmux.list(),
    send: (session, message) => agentCommunication.send(session.id, { message, callerName: "Noyau (entretien AGENTS.md)" }),
    state: {
      get: () => featureStore.get("agentsMdRefresh"),
      set: (value) => featureStore.set("agentsMdRefresh", value),
    },
  });
  const refreshAgentsMd = () => agentsMdRefresher.run().catch((error) => console.warn(`[agents-md] ${error.message}`));
  const agentsMdTimeout = setTimeout(refreshAgentsMd, AGENTS_MD_INITIAL_DELAY_MS);
  agentsMdTimeout.unref();
  const agentsMdInterval = setInterval(refreshAgentsMd, AGENTS_MD_REFRESH_INTERVAL_MS);
  agentsMdInterval.unref();

  return {
    runOnce: runAutoEngineUpdates,
    stop() {
      clearInterval(updateTimer);
      clearTimeout(agentsMdTimeout);
      clearInterval(agentsMdInterval);
    },
  };
}
