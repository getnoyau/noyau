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
  constructor({ source, watch, now = Date.now, battery = onBattery, short = memoryShort, log = /** @type {(message: string) => void} */ (() => {}) }) {
    this.source = source;
    this.watch = watch;
    this.now = now;
    this.battery = battery;
    this.short = short;
    this.log = log;
    this.interval = PASS_MS;
    this.ran = new Set();
    this.timer = null;
  }

  async tick() {
    await this.source.tellRemoved();
    const active = (await this.source.saved()).destinations.filter((item) => !item.paused && !item.stopped);
    if (active.length) {
      const [battery, short] = await Promise.all([this.battery(), this.short()]);
      this.interval = battery || short ? SLOW_MS : PASS_MS;
      // Short of memory: nothing heavy starts, the age alert still tells.
      if (!short) await this.copy(active);
    }
    await this.source.alerts();
  }

  async copy(active) {
    await this.watch.pass();
    const retry = (item) => item.lastError && item.nextTryAt && Date.parse(item.nextTryAt) <= this.now();
    const waiting = (item) => item.nextTryAt && Date.parse(item.nextTryAt) > this.now();
    // Once after a start, then daily: a full pass that carries nothing over.
    const full = active.filter((item) => !waiting(item) && (!this.ran.has(item.id) || this.now() - Date.parse(item.lastFullAt || "1970-01-01") >= DAY));
    const changed = this.watch.due(this.interval);
    const due = active.filter((item) => !waiting(item) && (full.includes(item) || changed || retry(item)));
    // The disk or NAS backup goes first: what changed stays noted until a copy can start.
    if (!due.length || this.source.busy()) return;
    const unchanged = changed ? this.watch.take() : new Set();
    for (const item of due) {
      const whole = full.includes(item) || !changed;
      await this.source.run(item.id, { unchanged: whole ? new Set() : unchanged });
      this.ran.add(item.id);
      if (whole) await this.source.update(item.id, { lastFullAt: new Date(this.now()).toISOString() });
    }
  }

  start() {
    const next = () => { this.timer = setTimeout(() => { this.tick().catch((error) => this.log(`paired copy: ${error.message}`)).finally(next); }, this.interval); this.timer.unref(); };
    next();
  }
}
