// SPDX-License-Identifier: AGPL-3.0-only
import { agentStatus } from "../agent-status.js";
import { missionActive } from "../autonomy.js";
import { MemoryGuard } from "../memory-guard.js";
import { MemoryHistory } from "./memory-history.js";
import { HOURLY, logEvent, swallow } from "../observability.js";
import { parsePanePrompt } from "../pane-prompt.js";
import { terminalOverlay } from "../terminal-overlay.js";
import { backgroundCommands, demoteAgents } from "../process-priority.js";

const HIBERNATE_IDLE_MS = {
  ok: 8 * 3_600_000,
  tight: 45 * 60_000,
  critical: 10 * 60_000,
};
const HIBERNATE_MIN_ACTIVITY_MS = 10 * 60_000;
const HIBERNATE_BATCH_OK = 2;
const HIBERNATE_BATCH_PRESSURE = 4;
const HIBERNATABLE_ASSISTANTS = new Set(["claude", "codex"]);
const MEMORY_GUARD_TICK_MS = 15_000;
const WAKE_CORE_DELAY_MS = 5_000;
const HIBERNATE_IDLE_SWEEP_MS = 10 * 60_000;
const DEMOTE_INITIAL_DELAY_MS = 20_000;
const DEMOTE_INTERVAL_MS = 60_000;

// The founder's default "Noyau" agent stays awake unless explicitly allowed to hibernate.
export function neverHibernate(metadata) {
  return metadata?.noHibernate === true || /^noyau$/i.test(String(metadata?.name || "").trim());
}

// Memory guardrail, idle agent hibernation, and CPU/OOM priority demotion for agent processes.
export function startAgentMemoryGuard({
  localLlm = null,
  promptWatcher,
  relaunchAgent,
  store,
  tmux,
  held = () => false,
}) {
  let hibernating = false;

  async function hibernateIdleAgents(state) {
    if (hibernating) return 0;
    hibernating = true;
    try {
      const idleFor = HIBERNATE_IDLE_MS[state.level] ?? HIBERNATE_IDLE_MS.ok;
      const now = Date.now();
      const candidates = (await tmux.list())
        .map((session) => ({ session, metadata: store.get(session.id) }))
        .filter(({ session, metadata }) => (
          metadata
          && !metadata.hibernatedAt
          && HIBERNATABLE_ASSISTANTS.has(metadata.assistant)
          && HIBERNATABLE_ASSISTANTS.has(session.assistant)
          && /claude|codex|node/.test(session.command || "")
          && metadata.agentState === "available"
          && now - Date.parse(metadata.agentStateUpdatedAt || 0) > idleFor
          && now - Date.parse(session.activityAt || 0) > Math.min(idleFor, HIBERNATE_MIN_ACTIVITY_MS)
          && !(metadata.autonomy?.enabled && missionActive(metadata.autonomy) && !metadata.autonomy.paused)
          && !tmux.submitQueues?.has(session.id)
          && !tmux.waking?.has(session.id)
          && !neverHibernate(metadata)
        ))
        .sort((left, right) => Date.parse(left.metadata.agentStateUpdatedAt || 0) - Date.parse(right.metadata.agentStateUpdatedAt || 0));

      let done = 0;
      const batchLimit = state.level === "ok" ? HIBERNATE_BATCH_OK : HIBERNATE_BATCH_PRESSURE;
      for (const { session, metadata } of candidates.slice(0, batchLimit)) {
        // An "available" agent may still have a test runner or background shell running: skip hibernation.
        if ((await backgroundCommands(session.panePid).catch(() => [])).length) continue;
        const pane = await tmux.capture(session.id).catch(() => "");
        if (parsePanePrompt(pane) || terminalOverlay(pane, metadata.assistant) || agentStatus(metadata, metadata, promptWatcher.isWaiting(session.id), Date.now(), pane).state === "working") {
          continue;
        }
        const ok = await tmux.hibernate(session.id).catch((error) => {
          logEvent("warn", "agent_hibernation_failed", { sessionId: session.id, message: error.message });
          return false;
        });
        if (ok) {
          done += 1;
          logEvent("info", "agent_hibernated", {
            sessionId: session.id,
            pressure: state.level,
            availableMb: state.availableMb ?? null,
          });
        }
      }
      return done;
    } finally {
      hibernating = false;
    }
  }

  // NOYAU_MEMORY_GUARD=off is used by isolated e2e servers so host RAM pressure never delays or hibernates test agents.
  const memoryHistory = new MemoryHistory();
  const memoryGuard = new MemoryGuard({
    onReading: (reading) => memoryHistory.record(reading),
    hibernate: (state) => hibernateIdleAgents(state),
    onLevel: (state, previous) => {
      logEvent(state.level === "ok" ? "info" : "warn", "memory_pressure", {
        level: state.level, previous, availableMb: state.availableMb ?? null, swapUsedPercent: Math.round((state.swapUsedRatio || 0) * 100),
      });
      // The model gives back up to 2 GB at once, and reloads by itself when memory is back.
      if (state.level === "critical") localLlm?.stop();
    },
    ...(process.env.NOYAU_MEMORY_GUARD === "off" ? { read: async () => null } : {}),
  });
  if (localLlm) localLlm.isHeld = () => memoryGuard.holdsOptionalWork();
  tmux.memoryGate = (label) => memoryGuard.gate(label);
  tmux.wake = async (id) => {
    await relaunchAgent(id);
    logEvent("info", "agent_woken", { sessionId: id });
  };

  // Agents sit one notch behind Noyau and the desktop (CPU) and are first in line under OOM pressure.
  async function demoteAgentProcesses() {
    const { stdout } = await tmux.run(["list-panes", "-a", "-F", "#{pid} #{pane_pid}"]).catch(() => ({ stdout: "" }));
    const roots = [...new Set(stdout.split(/\s+/).map(Number).filter((pid) => pid > 1))];
    if (roots.length) await demoteAgents(roots);
  }

  const demoteFailed = swallow("agents.demote", { ignore: ["ESRCH", "ENOENT"], repeatMs: HOURLY });
  const tickTimer = setInterval(() => {
    memoryGuard.tick().catch(swallow("memory-guard.tick", { repeatMs: HOURLY }));
  }, MEMORY_GUARD_TICK_MS);
  tickTimer.unref();

  // Wake any non-hibernatable agent (e.g. Noyau) that may have been hibernated before this rule existed.
  const wakeCoreTimer = setTimeout(() => {
    // After a restore every agent stays asleep until a person writes to it.
    if (held()) return;
    for (const [id, metadata] of Object.entries(store.all())) {
      if (metadata?.hibernatedAt && neverHibernate(metadata)) {
        tmux.wakeIfAsleep(id).catch((error) => logEvent("warn", "agent_wake_failed", { sessionId: id, message: error.message }));
      }
    }
  }, WAKE_CORE_DELAY_MS);
  wakeCoreTimer.unref();

  // Under normal load, agents left idle for 8 hours also release their RAM.
  const idleSweepTimer = setInterval(() => {
    hibernateIdleAgents({ level: "ok" }).catch(swallow("agents.hibernate-idle", { repeatMs: HOURLY }));
  }, HIBERNATE_IDLE_SWEEP_MS);
  idleSweepTimer.unref();

  const demoteInitialTimer = setTimeout(() => {
    demoteAgentProcesses().catch(demoteFailed);
  }, DEMOTE_INITIAL_DELAY_MS);
  demoteInitialTimer.unref();

  const demoteIntervalTimer = setInterval(() => {
    demoteAgentProcesses().catch(demoteFailed);
  }, DEMOTE_INTERVAL_MS);
  demoteIntervalTimer.unref();

  return {
    memoryGuard,
    memoryHistory,
    stop() {
      clearInterval(tickTimer);
      clearTimeout(wakeCoreTimer);
      clearInterval(idleSweepTimer);
      clearTimeout(demoteInitialTimer);
      clearInterval(demoteIntervalTimer);
    },
  };
}
