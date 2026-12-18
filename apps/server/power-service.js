// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";
import { readJsonFile, writeJsonAtomic } from "./json-file.js";

const execFileAsync = promisify(execFile);
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
// An agent screen with no work marker goes "available" under heavy load: a single reading proves nothing.
const AGENT_QUIET_MS = 10 * 60_000;
const BUSY_LOAD_RATIO = 0.75;
const defaultLoadRatio = () => os.loadavg()[0] / Math.max(1, os.cpus().length);
// Containers with this label (value "true") are never paused, e.g. the App Review instance.
export const KEEP_AWAKE_LABEL = "noyau.keep-awake";
const sameContainer = (a, b) => (a.id && a.id === b.id) || (a.name && a.name === b.name);
const listFrom = (value) => (Array.isArray(value) ? value : String(value || "").split(",")).map((item) => String(item).trim()).filter(Boolean);

export function isWithinTimeWindow(current, start, end) {
  if (!TIME_PATTERN.test(current) || !TIME_PATTERN.test(start) || !TIME_PATTERN.test(end)) return false;
  if (start === end) return false;
  if (start < end) {
    return current >= start && current < end;
  }
  return current >= start || current < end;
}

function currentLocalTime(date = new Date()) {
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

export class PowerService {
  constructor({
    file = null,
    exec = execFileAsync,
    agentWorkingChecker = null,
    loadRatio = defaultLoadRatio,
    now = () => Date.now(),
    keepAwake = [],
    enabled = true,
  } = {}) {
    this.file = file ? path.resolve(file) : null;
    this.enabled = enabled;
    // Disabled (test servers): no docker, no xset, no gdbus can run, whatever path asks for it.
    this.exec = enabled ? exec : async (command) => { throw new Error(`Power actions are off on this instance (${command})`); };
    this.agentWorkingChecker = agentWorkingChecker;
    this.loadRatio = loadRatio;
    this.now = now;
    this.keepAwake = listFrom(keepAwake);
    this.startedAt = now();
    this.lastBusyAt = this.startedAt;
    this.lastClientAt = 0;
    this.queue = Promise.resolve();
    this.cache = null;
  }

  enqueue(operation) {
    const next = this.queue.then(operation, operation);
    this.queue = next.catch(() => {});
    return next;
  }

  async read() {
    if (this.cache) return this.cache;
    const initial = {
      featureEnabled: true,
      sleeping: false,
      sleepingSince: null,
      autoTriggered: false,
      pausedContainers: [],
      schedule: {
        enabled: true,
        start: "00:00",
        end: "07:30",
        idleMinutes: 120,
      },
      lastActivityAt: this.now(),
    };
    if (!this.file) {
      this.cache = initial;
      return this.cache;
    }
    try {
      const parsed = await readJsonFile(this.file, null);
      if (!parsed) throw new Error("absent");
      const schedule = { ...initial.schedule, ...(parsed.schedule || {}) };
      if (schedule.idleMinutes === 30) {
        schedule.idleMinutes = 120;
      }
      this.cache = {
        ...initial,
        ...parsed,
        schedule,
        // Date frozen at the last record: a restart must not read it as hours of absence.
        lastActivityAt: this.now(),
      };
    } catch {
      this.cache = initial;
    }
    return this.cache;
  }

  async write(state) {
    this.cache = state;
    if (!this.file) return;
    try {
      await writeJsonAtomic(this.file, state, { newline: false, mode: 0o644 });
    } catch (error) {
      console.error(`PowerService write error: ${error.message}`);
    }
  }

  touchActivity() {
    if (this.cache) this.cache.lastActivityAt = this.now();
  }

  touchClient() {
    this.lastClientAt = this.now();
  }

  isSleeping() {
    return Boolean(this.cache?.sleeping);
  }

  canWakeOnActivity() {
    if (!this.cache?.sleeping) return false;
    const since = this.cache?.sleepingSince ? Date.parse(this.cache.sleepingSince) : 0;
    // 15-second grace period after going to sleep: no automatic wake-up
    return this.now() - since > 15_000;
  }

  async getSystemIdleMs() {
    try {
      const { stdout } = await this.exec("gdbus", [
        "call",
        "--session",
        "--dest", "org.gnome.Mutter.IdleMonitor",
        "--object-path", "/org/gnome/Mutter/IdleMonitor/Core",
        "--method", "org.gnome.Mutter.IdleMonitor.GetIdletime",
      ], { timeout: 3000 });
      const match = String(stdout || "").match(/\(uint64 (\d+),\)/);
      if (match) return Number(match[1]);
    } catch {
      // Ignore if headless, not under GNOME or gdbus unavailable
    }
    return null;
  }

  async getEffectiveIdleMinutes(now = new Date(this.now())) {
    const state = await this.read();
    const systemIdleMs = await this.getSystemIdleMs();
    const lastSeen = Math.max(Number(state.lastActivityAt) || 0, this.lastClientAt);
    const webIdleMs = Math.max(0, now.getTime() - (lastSeen || this.startedAt));
    const idleMs = systemIdleMs !== null && Number.isFinite(systemIdleMs) ? Math.min(systemIdleMs, webIdleMs) : webIdleMs;
    return Math.floor(idleMs / 60_000);
  }

  // High load = something is running: it delays sleep, it never triggers it.
  async workInProgress() {
    if (this.agentWorkingChecker) {
      try {
        const active = await this.agentWorkingChecker({ fresh: true });
        if (!Array.isArray(active) || active.length) return true;
      } catch {
        return true;
      }
    }
    return this.loadRatio() >= BUSY_LOAD_RATIO;
  }

  async setDisplayPower(on = true) {
    const display = process.env.DISPLAY || ":0";
    const env = {
      ...process.env,
      DISPLAY: display,
      XAUTHORITY: process.env.XAUTHORITY || `/run/user/${process.getuid?.() || 1000}/gdm/Xauthority`,
    };
    try {
      if (on) {
        await this.exec("xset", ["-display", display, "dpms", "force", "on"], { timeout: 3000, env });
      } else {
        await this.exec("xset", ["-display", display, "+dpms", "dpms", "force", "off"], { timeout: 3000, env });
      }
    } catch {
      // Ignore if headless, remote screen or xset unavailable
    }
  }

  async getRunningContainers() {
    try {
      const { stdout } = await this.exec("docker", ["ps", "--format", `{{.ID}}\t{{.Names}}\t{{.Status}}\t{{.Label "${KEEP_AWAKE_LABEL}"}}`], { timeout: 5000 });
      return stdout
        .trim()
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const [id, name, status = "", keepAwake = ""] = line.split("\t");
          return { id, name, status, isPaused: status.toLowerCase().includes("paused"), keepAwake: keepAwake.trim().toLowerCase() === "true" };
        });
    } catch (error) {
      return [];
    }
  }

  async getStatus() {
    return this.enqueue(async () => {
      const state = await this.read();
      const working = this.agentWorkingChecker ? await this.agentWorkingChecker() : [];
      const containers = await this.getRunningContainers();
      return {
        featureEnabled: this.enabled && state.featureEnabled !== false,
        sleeping: Boolean(state.sleeping),
        sleepingSince: state.sleepingSince,
        autoTriggered: Boolean(state.autoTriggered),
        pausedContainers: state.pausedContainers || [],
        schedule: state.schedule,
        workingAgents: working,
        canSleep: this.enabled && state.featureEnabled !== false && working.length === 0,
        runningContainersCount: containers.filter((c) => !c.isPaused).length,
      };
    });
  }

  async enterSleep({ auto = false, reason = null } = {}) {
    if (!this.enabled) return { ok: false, sleeping: false, disabled: true, pausedContainers: [] };
    return this.enqueue(async () => {
      const state = await this.read();
      // Automatic sleep must fail closed when an agent is busy or status cannot be checked.
      if (auto && this.agentWorkingChecker) {
        const active = await this.agentWorkingChecker({ fresh: true });
        if (!Array.isArray(active) || active.length) return { sleeping: false, blocked: true, workingAgents: Array.isArray(active) ? active : [] };
      }
      const containers = await this.getRunningContainers();
      const keepAwake = new Set([...this.keepAwake, ...listFrom(state.keepAwake)]);
      const toPause = containers.filter((c) => !c.isPaused && !c.keepAwake && !keepAwake.has(c.name));
      // Asleep already: the containers paused the first time stay on the list, or waking up would leave them paused.
      const paused = state.sleeping ? [...(state.pausedContainers || [])] : [];

      for (const container of toPause) {
        try {
          await this.exec("docker", ["pause", container.id], { timeout: 10_000 });
          if (!paused.some((item) => sameContainer(item, container))) paused.push({ id: container.id, name: container.name });
        } catch (error) {
          console.warn(`Unable to pause container ${container.name}: ${error.message}`);
        }
      }

      const next = {
        ...state,
        sleeping: true,
        sleepingSince: state.sleeping && state.sleepingSince ? state.sleepingSince : new Date(this.now()).toISOString(),
        autoTriggered: auto,
        autoReason: auto ? reason : null,
        pausedContainers: paused,
      };
      await this.write(next);
      await this.setDisplayPower(false);
      return { ok: true, sleeping: true, pausedContainers: paused };
    });
  }

  async wakeUp() {
    return this.enqueue(async () => {
      const state = await this.read();
      const unpaused = [];
      const failed = [];
      const recorded = state.pausedContainers || [];
      // Ours and still paused: matched by name too, a container recreated during the night has a new id.
      const stillPaused = (await this.getRunningContainers()).filter((c) => c.isPaused && recorded.some((item) => sameContainer(item, c)));
      const targets = [...stillPaused.map(({ id, name }) => ({ id, name })), ...recorded.filter((item) => !stillPaused.some((c) => sameContainer(item, c)))];

      for (const container of targets) {
        try {
          await this.exec("docker", ["unpause", container.id], { timeout: 10_000 });
          unpaused.push(container);
        } catch (error) {
          // Gone or already running: nothing left to resume. Still paused: kept for the next wake-up.
          if (stillPaused.some((c) => sameContainer(container, c))) failed.push(container);
          console.warn(`Unable to resume container ${container.name || container.id}: ${error.message}`);
        }
      }

      const next = {
        ...state,
        sleeping: false,
        sleepingSince: null,
        autoTriggered: false,
        pausedContainers: failed,
        lastActivityAt: this.now(),
      };
      await this.write(next);
      await this.setDisplayPower(true);
      return { ok: true, sleeping: false, unpausedContainers: unpaused };
    });
  }

  async updateSchedule(changes = {}) {
    let shouldWake = false;
    const schedule = await this.enqueue(async () => {
      const state = await this.read();
      const nextSchedule = { ...state.schedule };
      if (changes.enabled !== undefined) nextSchedule.enabled = Boolean(changes.enabled);
      if (changes.start !== undefined && TIME_PATTERN.test(changes.start)) nextSchedule.start = changes.start;
      if (changes.end !== undefined && TIME_PATTERN.test(changes.end)) nextSchedule.end = changes.end;
      if (changes.idleMinutes !== undefined) {
        const val = Number(changes.idleMinutes);
        if (Number.isFinite(val) && val >= 0 && val <= 1440) nextSchedule.idleMinutes = val;
      }
      const featureEnabled = changes.featureEnabled !== undefined ? Boolean(changes.featureEnabled) : (state.featureEnabled !== false);
      if (!featureEnabled && state.sleeping) shouldWake = true;
      const next = { ...state, featureEnabled, schedule: nextSchedule };
      await this.write(next);
      return { ...next.schedule, featureEnabled };
    });
    if (shouldWake) await this.wakeUp().catch(() => {});
    return schedule;
  }

  async tick(now = new Date(this.now())) {
    if (!this.enabled) return;
    const state = await this.read();
    if (state.featureEnabled === false || !state.schedule?.enabled) return;

    const current = currentLocalTime(now);
    const inNight = isWithinTimeWindow(current, state.schedule.start || "00:00", state.schedule.end || "07:30");
    const wake = (label) => this.wakeUp().catch((error) => console.warn(`Automatic wake-up (${label}) failed: ${error.message}`));

    if (state.sleeping) {
      if (!state.autoTriggered) return;
      if (state.autoReason === "night" && !inNight) return wake("fin de nuit");
      // Sleep inherited from before a restart: containers restarted, banner wrong.
      if (Date.parse(state.sleepingSince || "") < this.startedAt) return wake("restart");
      if (await this.workInProgress()) return wake("agent actif");
      return;
    }

    if (await this.workInProgress()) {
      this.lastBusyAt = now.getTime();
      return;
    }
    if (now.getTime() - this.lastBusyAt < AGENT_QUIET_MS) return;

    const idleMinutes = await this.getEffectiveIdleMinutes(now);
    const threshold = state.schedule.idleMinutes > 0 ? state.schedule.idleMinutes : 120;
    const reason = inNight && idleMinutes >= 15 ? "night" : idleMinutes >= threshold ? "idle" : null;
    if (!reason) return;
    console.log(`Automatic sleep (${reason}): no activity for ${idleMinutes} min, no active agent for ${Math.floor((now.getTime() - this.lastBusyAt) / 60_000)} min.`);
    return this.enterSleep({ auto: true, reason }).catch((error) => console.warn(`Automatic sleep failed: ${error.message}`));
  }
}
