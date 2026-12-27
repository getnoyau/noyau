// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check
// When copies run: soon after changes, a full pass once a day, slower on battery or when memory is short.
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import platform from "../platform/index.js";

export const PASS_MS = 2 * 60_000;
export const SLOW_MS = 10 * 60_000;
const DAY = 86_400_000;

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
  constructor({ source, watch, now = Date.now, battery = onBattery, short = memoryShort, alertMs = PASS_MS, log = /** @type {(message: string) => void} */ (() => {}) }) {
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
    this.timer = null;
    this.alertTimer = null;
  }

  async tick() {
    await this.source.tellRemoved();
    const active = (await this.source.saved()).destinations.filter((item) => !item.paused && !item.stopped);
    if (!active.length) { this.source.waiting = ""; return; }
    const [battery, short] = await Promise.all([this.battery(), this.short()]);
    this.interval = battery || short ? SLOW_MS : PASS_MS;
    // Short of memory: nothing heavy starts, and the screen says why.
    this.source.waiting = short ? "memory" : "";
    if (!short) await this.copy(active);
  }

  async copy(active) {
    await this.watch.pass();
    const retry = (item) => item.lastError && item.nextTryAt && Date.parse(item.nextTryAt) <= this.now();
    const waiting = (item) => item.nextTryAt && Date.parse(item.nextTryAt) > this.now();
    // Once after a start, then daily: a full pass that carries nothing over.
    const full = (item) => !this.copied.has(item.id) || this.now() - Date.parse(item.lastFullAt || "1970-01-01") >= DAY;
    const behind = (item) => this.copied.has(item.id) && this.watch.changedAt > this.copied.get(item.id) && !this.watch.settling(this.interval);
    const due = active.filter((item) => !waiting(item) && (full(item) || behind(item) || retry(item)));
    // The disk or NAS backup goes first: what changed stays noted until a copy can start.
    if (!due.length || this.source.busy()) return;
    this.watch.take();
    for (const item of due) {
      const whole = full(item), since = this.watch.seq;
      const ok = await this.source.run(item.id, { unchanged: whole ? new Set() : this.watch.unchangedSince(this.copied.get(item.id)) });
      if (!ok) continue;
      this.copied.set(item.id, since);
      if (whole) await this.source.update(item.id, { lastFullAt: new Date(this.now()).toISOString() });
    }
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
