// SPDX-License-Identifier: AGPL-3.0-only
import { antigravityShown } from "../../packages/shared/antigravity-family.js";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { HOURLY, swallow } from "./observability.js";

const execFileAsync = promisify(execFile);
// Margin after a renewal before reading again, so agy already reports the new window.
const RENEWAL_MARGIN_MS = 10_000;
// `agy -p "/usage"` prints one line per window: family, label, remaining percentage, renewal (empty while the window is unused).
const USAGE_LINE = /^(.+?)(?:\t|\s{2,})(.+?)(?:\t|\s{2,})(\d{1,3})%(?:\s+(\S+))?\s*$/;

export function parseAntigravityUsage(output) {
  const windows = String(output).split(/\r?\n/).flatMap((line) => {
    const match = line.match(USAGE_LINE);
    if (!match) return [];
    const [, family, label, percent, resetsAt] = match;
    const weekly = /week/i.test(label);
    return [{
      family: family.trim(),
      label: weekly ? "7 j" : "5 h",
      windowMinutes: weekly ? 10_080 : 300,
      remainingPercent: Number(percent),
      resetsAt: !resetsAt || Number.isNaN(new Date(resetsAt).getTime()) ? null : new Date(resetsAt).toISOString(),
    }];
  });
  // agy prints "disabled" for the 5 h window while the weekly limit is used up: paused, not turned off by anyone.
  const disabled = String(output).split(/\r?\n/).flatMap((line) => {
    const match = line.match(/^(.+?)(?:\t|\s{2,})(.+?)(?:\t|\s{2,})disabled(?:\s*)$/i);
    if (!match) return [];
    const weekly = /week/i.test(match[2]);
    return [{ family: match[1].trim(), label: weekly ? "7 j" : "5 h", windowMinutes: weekly ? 10_080 : 300, disabled: true }];
  });
  if (!windows.length && !disabled.length) return null;
  return antigravityShown({ windows, families: windows, disabledFamilies: disabled, unavailableWindows: disabled });
}

export class AntigravityQuotaService {
  constructor({ store, binary, cwd, run = execFileAsync, interval = 5 * 60 * 1000, timeout = 60_000, settingsFile = path.join(os.homedir(), ".gemini", "antigravity-cli", "settings.json") }) {
    this.store = store;
    this.binary = binary;
    this.cwd = cwd;
    this.run = run;
    this.interval = interval;
    this.timeout = timeout;
    this.settingsFile = settingsFile;
    this.timer = null;
    this.renewalTimer = null;
  }

  start() {
    if (this.timer || !this.binary) return;
    const read = () => this.refresh().catch(swallow("antigravity-quota.refresh", { repeatMs: HOURLY }));
    read();
    this.timer = setInterval(read, this.interval);
    this.timer.unref();
  }

  // A window that renews before the next poll is read again right after its renewal.
  scheduleRenewal(windows, now = Date.now()) {
    clearTimeout(this.renewalTimer);
    this.renewalTimer = null;
    const waits = windows.map(({ resetsAt }) => Date.parse(resetsAt || "") - now).filter((wait) => wait > 0 && wait < this.interval);
    if (!this.timer || !waits.length) return;
    this.renewalTimer = setTimeout(() => this.refresh().catch(swallow("antigravity-quota.refresh", { repeatMs: HOURLY })), Math.min(...waits) + RENEWAL_MARGIN_MS);
    this.renewalTimer.unref();
  }

  // The model of the agents started without one: it tells which pool they spend.
  async defaultModel() {
    const settings = await fs.readFile(this.settingsFile, "utf8").then(JSON.parse).catch(() => null);
    return typeof settings?.model === "string" ? settings.model : null;
  }

  async refresh() {
    const { stdout } = await this.run(this.binary, ["-p", "/usage"], { cwd: this.cwd, timeout: this.timeout, maxBuffer: 256 * 1024 });
    const quota = parseAntigravityUsage(stdout);
    if (!quota) throw new Error("Antigravity reading unreadable.");
    await this.store.set("antigravity", { ...quota, defaultModel: await this.defaultModel(), updatedAt: new Date().toISOString() });
    this.scheduleRenewal(quota.families);
    return quota;
  }
}
