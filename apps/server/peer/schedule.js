// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// When copies run: soon after changes, a full pass once a day, slower on battery or when memory is short.
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import platform from "../platform/index.js";
import { MAX_RUNNING } from "./source.js";

export const PASS_MS = 2 * 60_000;
export const SLOW_MS = 10 * 60_000;
const DAY = 86_400_000;
/** Copies to healthy machines at once; on battery, one. */
const SLOTS = 2;
/** A copy that lasts longer no longer holds its slot: a slow machine does not hold back the others. */
export const SLOW_RUN_MS = 60_000;

export async function onBattery({ system = process.platform, powerDir = "/sys/class/power_supply" } = {}) {
  if (system === "darwin") return new Promise((resolve) => execFile("pmset", ["-g", "batt"], { timeout: 5000 }, (error, stdout) => resolve(!error && String(stdout).includes("Battery Power"))));
  for (const name of await fs.readdir(powerDir).catch(() => [])) {
    if ((await fs.readFile(path.join(powerDir, name, "status"), "utf8").catch(() => "")).trim() === "Discharging") return true;
  }
  return false;
}

/** Less than a tenth of the memory free. */
export async function memoryShort(read = () => platform.memoryInfo()) {
  const info = await Promise.resolve(read()).catch(() => null);
  return Boolean(info?.totalKb && info.availableKb / info.totalKb < 0.1);
}

export class PeerSchedule {
  constructor({ source, watch, now = Date.now, battery = onBattery, short = memoryShort, alertMs = PASS_MS, slowMs = SLOW_RUN_MS, log = /** @type {(message: string) => void} */ (() => {}) }) {
    this.source = source;
    this.watch = watch;
    this.now = now;
    this.battery = battery;
    this.short = short;
    this.log = log;
    this.alertMs = alertMs;
    this.interval = PASS_MS;
    /** For each destination, the watch's `seq` when its last good copy started. @type {Map<string, number>} */
    this.copied = new Map();
    this.slowMs = slowMs;
    this.onBatteryNow = false;
    /** Copies the schedule started. @type {Map<string, { suspect: boolean, slow: boolean, ran: boolean, done: Promise<void> }>} */
    this.active = new Map();
    /** Waiting for a slot, in turn. `complete` set: the owner asked. `held`: refused to start, not tried again at once.
     * @type {{ id: string, whole: boolean, suspect: boolean, complete?: boolean, held?: boolean }[]} */
    this.queue = [];
    this.timer = null;
    this.alertTimer = null;
  }

  async tick() {
    void this.source.tellRemoved().catch((error) => this.log(`paired copy: ${error.message}`));
    const active = (await this.source.saved()).destinations.filter((item) => !item.paused && !item.stopped);
    if (!active.length) { this.source.waiting = ""; this.queue = []; this.source.queued = new Set(); return; }
    const [battery, short] = await Promise.all([this.battery(), this.short()]);
    this.interval = battery || short ? SLOW_MS : PASS_MS;
    this.onBatteryNow = battery;
    // Short of memory: nothing heavy starts, and the screen says why.
    this.source.waiting = short ? "memory" : "";
    if (!short) return this.copy(active);
    // What the pass would start is found again later. What the owner asked for is not, and short memory does not stop it.
    this.queue = this.#asked(active);
    this.pump();
  }

  /** What the owner asked for and still waits, for machines still active, each free to be tried again. */
  #asked(active) {
    const asked = this.queue.filter((entry) => entry.complete !== undefined && active.some((item) => item.id === entry.id));
    for (const entry of asked) entry.held = false;
    return asked;
  }

  async copy(active) {
    await this.watch.pass();
    const retry = (item) => item.lastError && item.nextTryAt && Date.parse(item.nextTryAt) <= this.now();
    const waiting = (item) => item.nextTryAt && Date.parse(item.nextTryAt) > this.now();
    // Once after a start, then daily: a full pass that carries nothing over.
    const full = (item) => !this.copied.has(item.id) || this.now() - Date.parse(item.lastFullAt || "1970-01-01") >= DAY;
    const behind = (item) => this.copied.has(item.id) && this.watch.changedAt > this.copied.get(item.id) && !this.watch.settling(this.interval);
    // What the owner asked for stays in front; then healthy machines, the longest without a copy first.
    const asked = this.#asked(active);
    const due = active.filter((item) => !waiting(item) && !this.active.has(item.id) && !asked.some((entry) => entry.id === item.id) && (full(item) || behind(item) || retry(item)))
      .sort((a, b) => Number(Boolean(a.lastError)) - Number(Boolean(b.lastError)) || String(a.lastGoodAt || "").localeCompare(String(b.lastGoodAt || "")));
    this.queue = [...asked, ...due.map((item) => ({ id: item.id, whole: full(item), suspect: Boolean(item.lastError) }))];
    // The disk or NAS backup goes first: what changed stays noted until a copy can start.
    if (this.queue.length && !this.source.busy()) this.watch.take();
    this.pump();
  }

  /** The owner asked for a copy now: it goes first, as soon as there is room. */
  request(id, { complete = false } = {}) {
    // While it copies, that copy answers. Once over, and only being written down, the request waits for it.
    if (this.active.get(id)?.ran === false) return;
    // A complete check already waiting is not turned into a plain copy by a second request.
    const full = complete || this.queue.some((entry) => entry.id === id && entry.complete);
    this.queue = [{ id, whole: false, suspect: false, complete: full }, ...this.queue.filter((entry) => entry.id !== id)];
    this.pump();
  }

  /**
   * Starts what may start. Two healthy machines at once (one on battery), one that failed last time, and a copy that
   * has lasted long gives up its slot: never more than MAX_RUNNING, whatever hangs.
   */
  pump() {
    if (!this.source.busy()) {
      const slots = this.onBatteryNow ? 1 : SLOTS;
      for (const entry of [...this.queue]) {
        if (this.active.size >= MAX_RUNNING) break;
        // Never two of the same: it starts when the one before is written down.
        if (entry.held || this.active.has(entry.id)) continue;
        const running = [...this.active.values()];
        if (entry.complete === undefined) {
          if (entry.suspect ? running.some((item) => item.suspect) : running.filter((item) => !item.suspect && !item.slow).length >= slots) continue;
        }
        this.queue.splice(this.queue.indexOf(entry), 1);
        this.#start(entry);
      }
    }
    this.source.queued = new Set(this.queue.map((entry) => entry.id));
  }

  /** @param {{ id: string, whole: boolean, suspect: boolean, complete?: boolean }} item */
  #start({ id, whole, suspect, complete }) {
    const since = this.watch.seq;
    // The timer itself gives up the slot: comparing clocks would miss it when the timer fires a millisecond early.
    const entry = { suspect, slow: false, ran: false, done: Promise.resolve() };
    const later = setTimeout(() => { entry.slow = true; this.pump(); }, this.slowMs);
    later.unref?.();
    let refused = false;
    entry.done = (async () => {
      const unchanged = whole || !this.copied.has(id) ? new Set() : this.watch.unchangedSince(this.copied.get(id));
      const ok = await this.source.run(id, { unchanged, ...(complete ? { complete } : {}) });
      entry.ran = true;
      refused = ok === null;
      if (!ok) return;
      this.copied.set(id, since);
      if (whole) await this.source.update(id, { lastFullAt: new Date(this.now()).toISOString() });
    })().catch((error) => this.log(`paired copy: ${error.message}`)).finally(() => {
      clearTimeout(later);
      this.active.delete(id);
      // A run that took place may have freed what another was refused for.
      if (!refused) for (const item of this.queue) item.held = false;
      else if (complete !== undefined && !this.queue.some((item) => item.id === id)) this.queue.unshift({ id, whole, suspect, complete, held: true });
      this.pump();
    });
    this.active.set(id, entry);
  }

  /** When every copy started or waiting is over. */
  async idle() {
    while (this.active.size) await Promise.race([...this.active.values()].map((item) => item.done));
  }

  start() {
    const next = () => { this.timer = setTimeout(() => { this.tick().catch((error) => this.log(`paired copy: ${error.message}`)).finally(next); }, this.interval); this.timer.unref(); };
    next();
    // On its own timer: a copy that hangs or a pass that fails must not silence the age alert.
    this.alertTimer = setInterval(() => { this.source.alerts().catch((error) => this.log(`paired copy alert: ${error.message}`)); }, this.alertMs);
    this.alertTimer.unref();
  }

  stop() {
    clearTimeout(this.timer);
    clearInterval(this.alertTimer);
  }
}
