// SPDX-License-Identifier: AGPL-3.0-only
import { MemoryGuard } from "../memory-guard.js";
import { MemoryHistory } from "./memory-history.js";
import { HOURLY, logEvent, swallow } from "../observability.js";
import { demoteAgents } from "../process-priority.js";
import { canSleep, neverHibernate } from "../sessions/agent-awake-reasons.js";
import { lastActivityMs } from "../sessions/agent-auto-archive.js";

const HIBERNATE_IDLE_MS = {
  ok: 45 * 60_000,
  tight: 45 * 60_000,
  critical: 10 * 60_000,
};
// Only agents really put to sleep count: those kept awake must not take the place of the others.
const HIBERNATE_BATCH_OK = 10;
const HIBERNATE_BATCH_PRESSURE = 4;
// What runs in the pane of a live CLI (Claude shows its version number on some systems).
const CLI_COMMAND = /claude|codex|node|agy|^\d+\.\d+/;
const MEMORY_GUARD_TICK_MS = 15_000;
const WAKE_CORE_DELAY_MS = 5_000;
const HIBERNATE_IDLE_SWEEP_MS = 10 * 60_000;
const DEMOTE_INITIAL_DELAY_MS = 20_000;
const DEMOTE_INTERVAL_MS = 60_000;

// Memory guardrail, idle agent hibernation, and CPU/OOM priority demotion for agent processes.
// awakeReason: sessions/agent-awake-reasons.js. isInUse(id): asked at the last moment, without waiting for anything.
export function startAgentMemoryGuard({
  localLlm = null,
  relaunchAgent,
  store,
  tmux,
  awakeReason,
  isInUse = () => false,
  held = () => false,
  now = () => Date.now(),
  idleMs = HIBERNATE_IDLE_MS,
  sweepMs = HIBERNATE_IDLE_SWEEP_MS,
}) {
  let running = null;
  // An end of turn that no hook reported leaves "working" for ever: such an agent is idle since a pass first saw it so.
  const seenIdle = new Map();

  function isIdle(session, metadata, idleFor) {
    if (!metadata || metadata.hibernatedAt || !canSleep(metadata) || session.assistant !== metadata.assistant) return false;
    if (!CLI_COMMAND.test(session.command || "")) return false;
    // Without a date of its own, the date of its terminal alone says nothing about the agent.
    const activeAtMs = lastActivityMs(metadata) && lastActivityMs(metadata, session);
    return activeAtMs !== null && now() - activeAtMs > idleFor;
  }

  function idleLongEnough(id, metadata, idleFor) {
    if (metadata.agentState === "available") return true;
    const stamp = metadata.agentStateUpdatedAt || null;
    if (seenIdle.get(id)?.stamp !== stamp) seenIdle.set(id, { stamp, sinceMs: now() });
    return now() - seenIdle.get(id).sinceMs >= idleFor;
  }

  async function putToSleep(id, state, idleFor) {
    const options = { isUrgent: state.level === "critical" };
    const session = (await tmux.list()).find((item) => item.id === id);
    if (!session || !isIdle(session, store.get(id), idleFor)) return false;
    if (await awakeReason(session, store.get(id), options)) { seenIdle.delete(id); return false; }
    if (!idleLongEnough(id, store.get(id), idleFor)) return false;
    // Under the lock that every message takes: one that arrives now is typed first, or wakes the agent.
    return tmux.withSubmitLock(id, async () => {
      const metadata = store.get(id);
      if (!isIdle(session, metadata, idleFor) || await awakeReason(session, metadata, { ...options, isLocked: true })) return false;
      const isStillIdle = () => isIdle(session, store.get(id), idleFor) && (options.isUrgent || !isInUse(id));
      return tmux.hibernate(id, { isStillIdle });
    });
  }

  async function sweep(state) {
    const idleFor = idleMs[state.level] ?? idleMs.ok;
    const sessions = await tmux.list();
    for (const id of seenIdle.keys()) if (!sessions.some((session) => session.id === id)) seenIdle.delete(id);
    const candidates = sessions
      .filter((session) => isIdle(session, store.get(session.id), idleFor))
      .sort((left, right) => lastActivityMs(store.get(left.id), left) - lastActivityMs(store.get(right.id), right));
    const batchLimit = state.level === "ok" ? HIBERNATE_BATCH_OK : HIBERNATE_BATCH_PRESSURE;
    let done = 0;
    for (const { id } of candidates) {
      if (done >= batchLimit) break;
      const isAsleep = await putToSleep(id, state, idleFor).catch((error) => {
        logEvent("warn", "agent_hibernation_failed", { sessionId: id, message: error.message });
        return false;
      });
      if (!isAsleep) continue;
      done += 1;
      seenIdle.delete(id);
      logEvent("info", "agent_hibernated", { sessionId: id, pressure: state.level, availableMb: state.availableMb ?? null });
    }
    return done;
  }

  async function hibernateIdleAgents(state) {
    if (running) return 0;
    running = sweep(state).finally(() => { running = null; });
    return running;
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

  // Under normal load, agents left idle for 45 minutes also release their RAM.
  const idleSweepTimer = setInterval(() => {
    hibernateIdleAgents({ level: "ok" }).catch(swallow("agents.hibernate-idle", { repeatMs: HOURLY }));
  }, sweepMs);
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
    hibernateIdleAgents,
    stop() {
      clearInterval(tickTimer);
      clearTimeout(wakeCoreTimer);
      clearInterval(idleSweepTimer);
      clearTimeout(demoteInitialTimer);
      clearInterval(demoteIntervalTimer);
    },
  };
}
